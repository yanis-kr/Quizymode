using Quizymode.Api.Services;

namespace Quizymode.Api.Tests.TestFixtures;

/// <summary>
/// Blocks any value containing one of its terms (by default the made-up <see cref="BlockedTerm"/>, so a test can assert that
/// a response never repeats the matched term) and flags <see cref="SuspiciousTerm"/>.
/// </summary>
internal sealed class FakeTextModeration(params string[] blockedTerms) : ITextModerationService
{
    public const string BlockedTerm = "zzblockedzz";

    public const string SuspiciousTerm = "zzsuspectzz";

    public static readonly FakeTextModeration Instance = new();

    private readonly string[] _blockedTerms = blockedTerms.Length == 0 ? [BlockedTerm] : blockedTerms;

    public TextModerationResult Evaluate(params string?[] values)
    {
        string? blocked = _blockedTerms.FirstOrDefault(term => Contains(values, term));
        if (blocked is not null)
        {
            return new TextModerationResult(TextModerationOutcome.Blocked, blocked);
        }

        return Contains(values, SuspiciousTerm)
            ? new TextModerationResult(TextModerationOutcome.Suspicious, SuspiciousTerm)
            : new TextModerationResult(TextModerationOutcome.Clean);
    }

    private static bool Contains(string?[] values, string term) =>
        values.Any(value => value is not null && value.Contains(term, StringComparison.OrdinalIgnoreCase));
}
