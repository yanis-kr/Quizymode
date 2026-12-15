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

    private static uint Suffix(StarterSelector.Candidate c) => DailyQuestionHistory.SuffixOf(c.Id);

    private static StarterSelector.Selection Tiered(
        IReadOnlyList<IReadOnlyList<StarterSelector.Candidate>> slots,
        uint[] seen, uint[] answered, int seed = 1) =>
        StarterSelector.Select(slots, seen, answered, new Random(seed));

    [Fact]
    public void Tiered_PrefersNeither_ThenSeenOldestFirst_ThenAnsweredOldestFirst()
    {
        StarterSelector.Candidate fresh = Question("F"), seenOld = Question("S1"), seenNew = Question("S2");
        StarterSelector.Candidate answeredOld = Question("A1"), answeredNew = Question("A2");

        for (int seed = 0; seed < 20; seed++)
        {
            Tiered(Slots([answeredNew, seenNew, fresh, seenOld, answeredOld]),
                [Suffix(seenOld), Suffix(seenNew)], [Suffix(answeredOld), Suffix(answeredNew)], seed)
                .ItemIds.Should().Equal(fresh.Id);
            Tiered(Slots([answeredNew, seenNew, seenOld, answeredOld]),
                [Suffix(seenOld), Suffix(seenNew)], [Suffix(answeredOld), Suffix(answeredNew)], seed)
                .ItemIds.Should().Equal(seenOld.Id);
            Tiered(Slots([answeredNew, answeredOld]), [], [Suffix(answeredOld), Suffix(answeredNew)], seed)
                .ItemIds.Should().Equal(answeredOld.Id);
        }
    }

    [Fact]
    public void Tiered_AnIdInBothLists_RanksAsAnswered()
    {
        StarterSelector.Candidate both = Question("B"), seenOnly = Question("S");

        for (int seed = 0; seed < 20; seed++)
        {
            Tiered(Slots([both, seenOnly]), [Suffix(both)], [Suffix(both)], seed).ItemIds.Should().Equal(seenOnly.Id);
        }
    }

    [Fact]
    public void Tiered_PicksAtRandomAmongEquals()
    {
        StarterSelector.Candidate[] candidates = [Question("A"), Question("B"), Question("C")];
        Random random = new(7);

        HashSet<Guid> picked = Enumerable.Range(0, 100)
            .Select(_ => StarterSelector.Select(Slots(candidates), Array.Empty<uint>(), Array.Empty<uint>(), random).ItemIds[0])
            .ToHashSet();

        picked.Should().BeEquivalentTo(candidates.Select(c => c.Id));
    }

    [Fact]
    public void Tiered_ASlotOfOnlyKnownQuestions_StillReturnsOne_AndSlotsAreIndependent()
    {
        StarterSelector.Candidate onlyOne = Question("A");
        StarterSelector.Candidate[] big = [Question("B"), Question("C"), Question("D")];

        StarterSelector.Selection selection = Tiered(
            Slots([onlyOne], big), [Suffix(onlyOne), Suffix(big[0])], [Suffix(big[1])]);

        selection.FailedSlot.Should().BeNull();
        selection.ItemIds.Should().Equal(onlyOne.Id, big[2].Id);
    }

    [Fact]
    public void Tiered_AQuestionAddedSinceTheHistoryWasWritten_RanksFirst_AndUnknownSuffixesAreIgnored()
    {
        StarterSelector.Candidate known = Question("A"), added = Question("B");

        for (int seed = 0; seed < 20; seed++)
        {
            Tiered(Slots([known, added]), [0xDEADBEEF, Suffix(known)], [], seed).ItemIds.Should().Equal(added.Id);
        }
    }

    [Fact]
    public void Tiered_NeverRepeatsAnItemOrAnAnswer()
    {
        StarterSelector.Candidate japan = Question("Japan"), japanAgain = Question(" jAPAN "), peru = Question("Peru");

        Tiered(Slots([japan], [japanAgain, peru]), [], []).ItemIds.Should().Equal(japan.Id, peru.Id);
        Tiered(Slots([japan], [japanAgain]), [], []).FailedSlot.Should().Be(2);
    }

    [Fact]
    public void Tiered_TwoCandidatesSharingASuffix_AreBothStillSelectable()
    {
        Guid first = Guid.Parse("11111111-1111-1111-1111-aaaaaaaaaaaa");
        Guid second = Guid.Parse("22222222-2222-2222-2222-aaaaaaaaaaaa");
        StarterSelector.Candidate[] pair = [new(first, "A"), new(second, "B")];
        Random random = new(3);

        HashSet<Guid> picked = Enumerable.Range(0, 100)
            .Select(_ => StarterSelector.Select(Slots(pair), Array.Empty<uint>(), Array.Empty<uint>(), random).ItemIds[0])
            .ToHashSet();

        picked.Should().BeEquivalentTo([first, second]);
        // Both rank alike once their shared suffix is in a list.
        StarterSelector.Select(Slots(pair), [DailyQuestionHistory.SuffixOf(first)], [], new Random(1))
            .FailedSlot.Should().BeNull();
    }
}
