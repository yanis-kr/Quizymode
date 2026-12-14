namespace Quizymode.Api.Features.Starter;

/// <summary>
/// #1083: picks one question per starter slot. Pure, so the rules are testable without a database: unseen first, then
/// the one seen longest ago, random among equals; slots are filled in order and never repeat an item or a correct answer.
/// </summary>
internal static class StarterSelector
{
    /// <summary>A playable, publicly visible direct member of a slot collection.</summary>
    internal sealed record Candidate(Guid Id, string CorrectAnswer);

    /// <param name="ItemIds">One id per slot in slot order; empty when a slot failed.</param>
    /// <param name="FailedSlot">The 1-based slot that had nothing left to offer, or null.</param>
    internal sealed record Selection(List<Guid> ItemIds, int? FailedSlot);

    /// <summary>The form in which two correct answers are compared.</summary>
    internal static readonly StringComparer AnswerComparer = StringComparer.OrdinalIgnoreCase;

    internal static string NormalizeAnswer(string answer) => answer.Trim();

    /// <param name="slots">The candidates of each slot, in slot order; ids are distinct within a slot.</param>
    /// <param name="seen">Ids the caller has been shown, newest last.</param>
    /// <param name="random">Chooses among equally preferred candidates.</param>
    public static Selection Select(
        IReadOnlyList<IReadOnlyList<Candidate>> slots, IReadOnlyList<Guid> seen, Random random)
    {
        Dictionary<Guid, int> lastSeen = [];
        for (int index = 0; index < seen.Count; index++)
        {
            lastSeen[seen[index]] = index;
        }

        List<Guid> picked = [];
        HashSet<string> usedAnswers = new(AnswerComparer);
        for (int slot = 0; slot < slots.Count; slot++)
        {
            List<Candidate> open = slots[slot]
                .Where(c => !picked.Contains(c.Id) && !usedAnswers.Contains(NormalizeAnswer(c.CorrectAnswer)))
                .ToList();
            if (open.Count == 0)
            {
                return new Selection([], slot + 1);
            }

            // Unseen ranks before every seen position.
            int best = open.Min(c => lastSeen.GetValueOrDefault(c.Id, -1));
            List<Candidate> equals = open.Where(c => lastSeen.GetValueOrDefault(c.Id, -1) == best).ToList();
            Candidate choice = equals[random.Next(equals.Count)];
            picked.Add(choice.Id);
            usedAnswers.Add(NormalizeAnswer(choice.CorrectAnswer));
        }

        return new Selection(picked, null);
    }
}
