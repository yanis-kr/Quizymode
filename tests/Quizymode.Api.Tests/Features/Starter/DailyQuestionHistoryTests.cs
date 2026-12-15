using FluentAssertions;
using Quizymode.Api.Features.Starter;
using Xunit;

namespace Quizymode.Api.Tests.Features.Starter;

/// <summary>#1109: the compact id history of GET /daily-questions.</summary>
public sealed class DailyQuestionHistoryTests
{
    [Theory]
    [InlineData("a3f6d595-fccc-4387-979f-c053eaca7827", "6sp4Jw")]
    [InlineData("57b0b625-841b-4e47-8dd8-f6777cfaab98", "fPqrmA")]
    [InlineData("ffffffff-ffff-ffff-ffff-ffffffffffff", "_____w")]
    [InlineData("00000000-0000-0000-0000-000000000000", "AAAAAA")]
    [InlineData("8F9B8C14-8D30-4D94-9B20-4C7BB7F7F511", "t_f1EQ")]
    public void Encode_MatchesTheSharedVectors(string id, string expected)
    {
        DailyQuestionHistory.Encode([Guid.Parse(id)]).Should().Be(expected);
    }

    [Fact]
    public void Encode_TwoIdsOldestFirst_MatchesTheSharedVector()
    {
        DailyQuestionHistory.Encode(
            [Guid.Parse("a3f6d595-fccc-4387-979f-c053eaca7827"), Guid.Parse("57b0b625-841b-4e47-8dd8-f6777cfaab98")])
            .Should().Be("6sp4J3z6q5g");
    }

    [Fact]
    public void Parse_RoundTripsTheSuffixesOldestFirst()
    {
        Guid[] ids = [Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid()];

        DailyQuestionHistory.Parse(DailyQuestionHistory.Encode(ids))
            .Should().Equal(ids.Select(DailyQuestionHistory.SuffixOf));
    }

    [Fact]
    public void Parse_KeepsOnlyTheNewest200()
    {
        Guid[] ids = Enumerable.Range(0, 250).Select(_ => Guid.NewGuid()).ToArray();

        DailyQuestionHistory.Parse(DailyQuestionHistory.Encode(ids))
            .Should().Equal(ids.Skip(50).Select(DailyQuestionHistory.SuffixOf));
        DailyQuestionHistory.Encode(ids.Take(200)).Length.Should().Be(DailyQuestionHistory.MaxChars);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("AAAAAA==")]
    [InlineData("AAAA AA")]
    [InlineData("AA+AAA")]
    [InlineData("AA/AAA")]
    [InlineData("AAAAAAAA")]
    [InlineData("A")]
    public void Parse_TreatsAMalformedValueAsEmpty(string? value)
    {
        DailyQuestionHistory.Parse(value).Should().BeEmpty();
    }
}
