using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Options;
using Xunit;

namespace Quizymode.Api.Tests.Services;

public sealed class TextModerationServiceTests
{
    // A path that does not exist, so the built-in term lists apply.
    private static TextModerationService Create() => new(
        Mock.Of<IWebHostEnvironment>(environment => environment.ContentRootPath == AppContext.BaseDirectory),
        Options.Create(new TextModerationOptions { ModerationTermsPath = "missing-terms.json" }),
        NullLogger<TextModerationService>.Instance);

    [Fact]
    public void WordBoundaryRegex_IsBuiltOncePerTerm()
    {
        TextModerationService.WordBoundaryRegex("shit").Should().BeSameAs(TextModerationService.WordBoundaryRegex("shit"));
        TextModerationService.WordBoundaryRegex("slut").Should().NotBeSameAs(TextModerationService.WordBoundaryRegex("shit"));
    }

    [Theory]
    [InlineData("Oh, SHIT!", TextModerationOutcome.Blocked)]
    [InlineData("A shiitake mushroom", TextModerationOutcome.Clean)]
    [InlineData("Shitake", TextModerationOutcome.Clean)]
    [InlineData("Message me on Telegram", TextModerationOutcome.Suspicious)]
    public void Evaluate_MatchesWholeWords_OnRepeatedCalls(string text, TextModerationOutcome expected)
    {
        TextModerationService service = Create();

        service.Evaluate(text).Outcome.Should().Be(expected);
        service.Evaluate(text).Outcome.Should().Be(expected);
    }
}
