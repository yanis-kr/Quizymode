using FluentAssertions;
using Quizymode.Api.Features.Starter;
using Xunit;

namespace Quizymode.Api.Tests.Features.Starter;

/// <summary>#1083: the pure starter question selector.</summary>
public sealed class StarterSelectorTests
{
    private static StarterSelector.Candidate Question(string answer) => new(Guid.NewGuid(), answer);

    private static IReadOnlyList<IReadOnlyList<StarterSelector.Candidate>> Slots(
        params StarterSelector.Candidate[][] slots) => slots;

    private static StarterSelector.Selection Select(
        IReadOnlyList<IReadOnlyList<StarterSelector.Candidate>> slots, params Guid[] seen) =>
        StarterSelector.Select(slots, seen, new Random(1));

    [Fact]
    public void Select_ReturnsOnePerSlotInSlotOrder()
    {
        StarterSelector.Candidate[] candidates = Enumerable.Range(1, 5).Select(n => Question($"A{n}")).ToArray();

        StarterSelector.Selection selection = Select(candidates.Select(c => new[] { c }).ToArray<IReadOnlyList<StarterSelector.Candidate>>());

        selection.FailedSlot.Should().BeNull();
        selection.ItemIds.Should().Equal(candidates.Select(c => c.Id));
    }

    [Fact]
    public void Select_PrefersAnUnseenQuestion()
    {
        StarterSelector.Candidate seenOne = Question("A"), seenTwo = Question("B"), unseen = Question("C");

        for (int seed = 0; seed < 20; seed++)
        {
            StarterSelector.Select(Slots([seenOne, unseen, seenTwo]), [seenOne.Id, seenTwo.Id], new Random(seed))
                .ItemIds.Should().Equal(unseen.Id);
        }
    }

    [Fact]
    public void Select_WhenEveryQuestionWasSeen_TakesTheLeastRecentlySeen()
    {
        StarterSelector.Candidate first = Question("A"), second = Question("B"), third = Question("C");

        Select(Slots([first, second, third]), second.Id, third.Id, first.Id).ItemIds.Should().Equal(second.Id);
        // A repeated id counts at its newest position.
        Select(Slots([first, second, third]), second.Id, third.Id, first.Id, second.Id)
            .ItemIds.Should().Equal(third.Id);
    }

    [Fact]
    public void Select_PicksAtRandomAmongEquals()
    {
        StarterSelector.Candidate[] candidates = [Question("A"), Question("B"), Question("C")];
        Random random = new(7);

        HashSet<Guid> picked = Enumerable.Range(0, 100)
            .Select(_ => StarterSelector.Select(Slots(candidates), [], random).ItemIds[0])
            .ToHashSet();

        picked.Should().BeEquivalentTo(candidates.Select(c => c.Id));
    }

    [Fact]
    public void Select_NeverRepeatsAnItemIdOrAnAnswer_IgnoringCaseAndSpaces()
    {
        StarterSelector.Candidate japan = Question("Japan");
        StarterSelector.Candidate japanAgain = Question("  jAPAN ");
        StarterSelector.Candidate peru = Question("Peru");
        StarterSelector.Candidate chile = Question("Chile");

        for (int seed = 0; seed < 20; seed++)
        {
            StarterSelector.Selection selection = StarterSelector.Select(
                Slots([japan], [japanAgain, peru], [japan, peru, chile]), [], new Random(seed));

            selection.ItemIds.Should().Equal(japan.Id, peru.Id, chile.Id);
        }
    }

    [Fact]
    public void Select_WhenAllCandidatesWereUsedByEarlierSlots_FailsThatSlot()
    {
        StarterSelector.Candidate shared = Question("A"), sameAnswer = Question("a");

        StarterSelector.Selection selection = Select(Slots([shared], [shared, sameAnswer], [Question("C")]));

        selection.FailedSlot.Should().Be(2);
        selection.ItemIds.Should().BeEmpty();
    }

    [Fact]
    public void Select_AnEmptySlot_FailsWithItsNumber()
    {
        Select(Slots([Question("A")], [Question("B")], [], [Question("D")])).FailedSlot.Should().Be(3);
    }
}
