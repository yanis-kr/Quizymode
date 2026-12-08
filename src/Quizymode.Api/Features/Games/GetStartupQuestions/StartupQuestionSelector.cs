using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Shared.Helpers;

namespace Quizymode.Api.Features.Games.GetStartupQuestions;

/// <summary>
/// Picks startup questions from the startup collection (#1044). Pure, so the rules are testable without a database:
/// no category or keyword quotas, questions the caller has not seen come first, then the ones seen longest ago.
/// </summary>
internal static class StartupQuestionSelector
{
    private const string FlagCategory = "geography";
    private const string FlagKeyword = "flags";
    // The Games short-text limits, as in the web app's gameRoster.ts and GameRosterEligibility.
    private const int MaxQuestionChars = 80;
    private const int MaxAnswerChars = 25;
    private const int MaxGroupLabelChars = 30;

    /// <summary>
    /// <paramref name="count"/> questions in random order: one flag picture question when the pool has one, the rest
    /// text questions with at least one wrong answer. No id or text question repeats.
    /// </summary>
    public static List<GetItems.ItemResponse> SelectQuiz(
        IReadOnlyList<GetItems.ItemResponse> pool, IReadOnlyList<string> seen, int count, Random random)
    {
        List<GetItems.ItemResponse> playable = pool
            .Where(item => QuizPlayability.IsPlayable(item.CorrectAnswer, item.IncorrectAnswers))
            .ToList();
        List<GetItems.ItemResponse> picked = ByPreference(playable.Where(IsFlagPicture), seen, random)
            .Take(1)
            .ToList();
        picked.AddRange(ByPreference(playable.Where(item => item.QuestionImage is null), seen, random)
            .DistinctBy(item => item.Question.Trim(), StringComparer.OrdinalIgnoreCase)
            .Take(count - picked.Count));
        return Shuffle(picked, random);
    }

    /// <summary>Every game-eligible text question (a question game or Sort It), unseen first.</summary>
    public static List<GetItems.ItemResponse> SelectGame(
        IReadOnlyList<GetItems.ItemResponse> pool, IReadOnlyList<string> seen, Random random) =>
        ByPreference(pool.Where(IsGameEligible), seen, random).ToList();

    private static bool IsFlagPicture(GetItems.ItemResponse item) =>
        item.QuestionImage is not null
        && string.Equals(item.Category, FlagCategory, StringComparison.OrdinalIgnoreCase)
        && item.Keywords.Any(keyword => string.Equals(keyword.Name, FlagKeyword, StringComparison.OrdinalIgnoreCase));

    private static bool IsGameEligible(GetItems.ItemResponse item)
    {
        if (item.QuestionImage is not null || !Within(item.CorrectAnswer, MaxAnswerChars))
        {
            return false;
        }

        bool questionGame = Within(item.Question, MaxQuestionChars)
            && QuizPlayability.GetDistractors(item.CorrectAnswer, item.IncorrectAnswers)
                .Any(distractor => Within(distractor, MaxAnswerChars));
        return questionGame || Within(item.GroupLabel, MaxGroupLabelChars);
    }

    /// <summary>Length is counted in code points of the trimmed text, like the web app.</summary>
    private static bool Within(string? text, int max)
    {
        int length = (text ?? string.Empty).Trim().EnumerateRunes().Count();
        return length >= 1 && length <= max;
    }

    /// <summary>Unseen items in random order, then seen items oldest first (<paramref name="seen"/> is newest last).</summary>
    private static IEnumerable<GetItems.ItemResponse> ByPreference(
        IEnumerable<GetItems.ItemResponse> items, IReadOnlyList<string> seen, Random random)
    {
        Dictionary<string, int> rank = new(StringComparer.OrdinalIgnoreCase);
        for (int index = 0; index < seen.Count; index++)
        {
            rank[seen[index]] = index;
        }

        return Shuffle(items.ToList(), random).OrderBy(item => rank.GetValueOrDefault(item.Id, -1));
    }

    private static List<T> Shuffle<T>(List<T> values, Random random)
    {
        for (int index = values.Count - 1; index > 0; index--)
        {
            int other = random.Next(index + 1);
            (values[index], values[other]) = (values[other], values[index]);
        }

        return values;
    }
}
