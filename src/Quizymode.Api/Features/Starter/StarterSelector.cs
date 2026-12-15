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

        // Unseen ranks before every seen position.
        return SelectByRank(slots, c => lastSeen.GetValueOrDefault(c.Id, -1), random);
    }

    /// <summary>
    /// #1109: the tiered pick of GET /daily-questions. Per slot: a question in neither list (random), else one in
    /// <paramref name="seen"/> only (the oldest first), else one in <paramref name="answered"/> (the oldest first). A
    /// question in both lists ranks as answered. Questions are matched by id suffix, so two candidates sharing a
    /// suffix rank alike and both stay selectable.
    /// </summary>
    /// <param name="seen">Id suffixes, oldest first.</param>
    /// <param name="answered">Id suffixes, oldest first.</param>
    public static Selection Select(
        IReadOnlyList<IReadOnlyList<Candidate>> slots,
        IReadOnlyList<uint> seen,
        IReadOnlyList<uint> answered,
        Random random)
    {
        Dictionary<uint, int> seenAt = LastPositions(seen);
        Dictionary<uint, int> answeredAt = LastPositions(answered);

        const int tierSpan = 1_000_000;
        return SelectByRank(slots, c =>
        {
            uint suffix = DailyQuestionHistory.SuffixOf(c.Id);
            if (answeredAt.TryGetValue(suffix, out int answeredIndex))
            {
                return 2 * tierSpan + answeredIndex;
            }

            return seenAt.TryGetValue(suffix, out int seenIndex) ? tierSpan + seenIndex : 0;
        }, random);
    }

    private static Dictionary<uint, int> LastPositions(IReadOnlyList<uint> values)
    {
        Dictionary<uint, int> positions = [];
        for (int index = 0; index < values.Count; index++)
        {
            positions[values[index]] = index;
        }

        return positions;
    }

    /// <summary>Fills the slots in order with the lowest-ranked open candidate, at random among equals.</summary>
    private static Selection SelectByRank(
        IReadOnlyList<IReadOnlyList<Candidate>> slots, Func<Candidate, int> rank, Random random)
    {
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

            int best = open.Min(rank);
            List<Candidate> equals = open.Where(c => rank(c) == best).ToList();
            Candidate choice = equals[random.Next(equals.Count)];
            picked.Add(choice.Id);
            usedAnswers.Add(NormalizeAnswer(choice.CorrectAnswer));
        }

        return new Selection(picked, null);
    }
}
