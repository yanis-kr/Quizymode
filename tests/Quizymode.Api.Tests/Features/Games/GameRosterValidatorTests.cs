using FluentAssertions;
using Quizymode.Api.Features.Games.GetRoster;
using Xunit;

namespace Quizymode.Api.Tests.Features.Games;

/// <summary>#381: GET /games/roster request validation (plain unit tests, no database).</summary>
public sealed class GameRosterValidatorTests
{
    private static bool IsValid(string[]? scope, int? limit = null, string[]? collection = null) =>
        new GetGameRoster.Validator().Validate(new GetGameRoster.Request(scope, limit, collection)).IsValid;

    private static string[] Topics(int count) => Enumerable.Range(0, count).Select(i => $"cat{i}").ToArray();

    private static string[] CollectionIds(int count) =>
        Enumerable.Range(0, count).Select(_ => Guid.NewGuid().ToString()).ToArray();

    [Fact]
    public void NoScopesAndNoLimit_IsValid() => IsValid(null).Should().BeTrue();

    [Fact]
    public void EmptyScopeArray_IsValid() => IsValid([]).Should().BeTrue();

    [Theory]
    [InlineData("science")]
    [InlineData("science/physics")]
    [InlineData("science/physics/optics")]
    [InlineData(" Science / Physics ")]
    public void WellFormedTokens_AreValid(string token) => IsValid([token]).Should().BeTrue();

    [Fact]
    public void TwentyScopes_AreValid() => IsValid(Topics(20)).Should().BeTrue();

    [Fact]
    public void TwentyOneScopes_AreRejected() => IsValid(Topics(21)).Should().BeFalse();

    [Fact]
    public void TenTopicsPlusTenCollections_AreValid() => IsValid(Topics(10), null, CollectionIds(10)).Should().BeTrue();

    [Fact]
    public void TopicsAndCollectionsOverTwentyTogether_AreRejected() =>
        IsValid(Topics(10), null, CollectionIds(11)).Should().BeFalse();

    [Fact]
    public void TwentyOneCollections_AreRejected() => IsValid(null, null, CollectionIds(21)).Should().BeFalse();

    [Fact]
    public void CollectionIdWithSurroundingSpaces_IsValid() =>
        IsValid(null, null, [$" {Guid.NewGuid()} "]).Should().BeTrue();

    [Theory]
    [InlineData("")]
    [InlineData("not-a-guid")]
    [InlineData("12345")]
    public void MalformedCollectionIds_AreRejected(string id) => IsValid(null, null, [id]).Should().BeFalse();

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("/physics")]
    [InlineData("science/")]
    [InlineData("science//optics")]
    [InlineData("science/ /optics")]
    public void EmptySegments_AreRejected(string token) => IsValid([token]).Should().BeFalse();

    [Fact]
    public void FourSegments_AreRejected() => IsValid(["a/b/c/d"]).Should().BeFalse();

    [Fact]
    public void SegmentOf100Chars_IsValid() => IsValid([new string('a', 100)]).Should().BeTrue();

    [Fact]
    public void SegmentOf101Chars_IsRejected() => IsValid([new string('a', 101)]).Should().BeFalse();

    [Theory]
    [InlineData(1)]
    [InlineData(200)]
    public void LimitInRange_IsValid(int limit) => IsValid(null, limit).Should().BeTrue();

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(201)]
    public void LimitOutOfRange_IsRejected(int limit) => IsValid(null, limit).Should().BeFalse();
}
