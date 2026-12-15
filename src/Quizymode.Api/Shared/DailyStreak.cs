using System.Globalization;

namespace Quizymode.Api.Shared.Helpers;

/// <summary>
/// #1111: the one UTC-day streak rule and the yyyy-MM-dd date text shared by the daily quiz, the five-question
/// completions, the study plans and /progress, so every surface agrees on the same number.
/// </summary>
internal static class DailyStreak
{
    private const string DateFormat = "yyyy-MM-dd";

    /// <summary>Consecutive days ending today, or ending yesterday when today is not completed yet.</summary>
    internal static int ComputeStreak(IEnumerable<DateOnly> completedDates, DateOnly today)
    {
        HashSet<DateOnly> days = completedDates.ToHashSet();
        DateOnly cursor = days.Contains(today) ? today : today.AddDays(-1);
        int streak = 0;
        while (days.Contains(cursor))
        {
            streak++;
            cursor = cursor.AddDays(-1);
        }
        return streak;
    }

    /// <summary>Longest run of consecutive days in the set.</summary>
    internal static int ComputeLongestStreak(IEnumerable<DateOnly> activeDays)
    {
        List<DateOnly> sorted = activeDays.Distinct().OrderBy(d => d).ToList();
        int longest = 0;
        int run = 0;
        DateOnly? previous = null;
        foreach (DateOnly day in sorted)
        {
            run = previous is not null && previous.Value.AddDays(1) == day ? run + 1 : 1;
            longest = Math.Max(longest, run);
            previous = day;
        }
        return longest;
    }

    internal static bool TryParseDate(string? value, out DateOnly date) =>
        DateOnly.TryParseExact(value, DateFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    internal static string FormatDate(DateOnly date) => date.ToString(DateFormat, CultureInfo.InvariantCulture);
}
