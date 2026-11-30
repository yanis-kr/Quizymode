using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Shared.Helpers;

/// <summary>One user-written value and the response field key that names it.</summary>
internal sealed record ModeratedText(string Field, string? Value);

/// <summary>A rejected field (#944). Carries no text, so a response can never repeat the matched term.</summary>
internal sealed record BlockedContent(
    [property: JsonPropertyName("field")] string Field,
    [property: JsonPropertyName("itemId"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? ItemId = null,
    [property: JsonPropertyName("candidateId"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? CandidateId = null);

/// <summary>Validation error for blocked text; <c>CustomResults.Problem</c> returns <see cref="Items"/> as <c>blockedContent</c>.</summary>
internal sealed record BlockedContentError : Error
{
    public const string DefaultCode = "Content.Blocked";

    public BlockedContentError(IReadOnlyList<BlockedContent> items, string code = DefaultCode, string? description = null)
        : base(code, description ?? Describe(items), ErrorType.Validation)
    {
        Items = items;
    }

    public IReadOnlyList<BlockedContent> Items { get; }

    /// <summary>Fixed labels and counts only: never values, category or keyword names, terms or question text.</summary>
    private static string Describe(IReadOnlyList<BlockedContent> items)
    {
        List<string> parts = items
            .Where(item => item.ItemId is null && item.CandidateId is null)
            .Select(item => Label(item.Field))
            .Distinct()
            .ToList();
        List<BlockedContent> inQuestions = items.Where(item => item.ItemId is not null || item.CandidateId is not null).ToList();
        if (inQuestions.Count > 0)
        {
            int count = inQuestions.Select(item => item.ItemId ?? item.CandidateId).Distinct().Count();
            string labels = string.Join(", ", inQuestions.Select(item => Label(item.Field)).Distinct());
            parts.Add($"{count} {(count == 1 ? "question" : "questions")} ({labels})");
        }

        return $"Blocked language found. Edit and try again: {string.Join("; ", parts)}.";
    }

    // The words match the web forms, so ItemForm opens "More options" for the fields inside it.
    private static string Label(string field) => PublicTextModeration.FieldGroup(field) switch
    {
        "name" => "Collection name",
        "description" => "Collection description",
        "question" => "Question",
        "correctAnswer" => "Correct answer",
        "incorrectAnswers" => "Incorrect answers",
        "incorrectAnswerRationale" => "Why an answer is wrong",
        "explanation" => "Explanation",
        "source" => "Source",
        "groupLabel" => "Group label",
        "questionSpeech" or "correctAnswerSpeech" or "incorrectAnswerSpeech" => "Pronunciation",
        "questionImage.altText" => "Question picture description",
        "questionImage.attribution" => "Question picture attribution",
        "questionImage.longDescription" => "Question picture long description",
        "explanationImage.altText" => "Explanation picture description",
        "explanationImage.attribution" => "Explanation picture attribution",
        "explanationImage.longDescription" => "Explanation picture long description",
        "category" => "Category",
        "keywords" => "Additional keywords",
        "text" => "Comment",
        _ => "Text"
    };
}

/// <summary>Everything on a question that other users can read.</summary>
internal sealed record ItemText(IReadOnlyList<ModeratedText> Values)
{
    /// <summary>Takes only the keyword names other users can see.</summary>
    public static ItemText From(Item item, string? categoryName, IEnumerable<string> publicKeywordNames)
    {
        List<ModeratedText> values =
        [
            new("question", item.Question),
            new("correctAnswer", item.CorrectAnswer),
            new("explanation", item.Explanation),
            new("source", item.Source),
            new("groupLabel", ItemGroupLabelHelper.Normalize(item.GroupLabel)),
            new("questionSpeech", item.QuestionSpeech?.Pronunciation),
            new("correctAnswerSpeech", item.CorrectAnswerSpeech?.Pronunciation),
            new("questionImage.altText", item.QuestionImageAlt),
            new("questionImage.attribution", item.QuestionImageAttribution),
            new("questionImage.longDescription", item.QuestionImageLongDescription),
            new("explanationImage.altText", item.ExplanationImageAlt),
            new("explanationImage.attribution", item.ExplanationImageAttribution),
            new("explanationImage.longDescription", item.ExplanationImageLongDescription),
            new("category", categoryName)
        ];
        values.AddRange(item.IncorrectAnswers.Select((answer, index) => new ModeratedText($"incorrectAnswers[{index}]", answer)));
        values.AddRange(item.IncorrectAnswerRationale.Select(pair => new ModeratedText($"incorrectAnswerRationale[{pair.Key}]", pair.Value)));
        values.AddRange(item.IncorrectAnswerSpeech.Select(pair => new ModeratedText($"incorrectAnswerSpeech[{pair.Key}]", pair.Value.Pronunciation)));
        values.AddRange(publicKeywordNames.Select(name => new ModeratedText("keywords", name.ToLowerInvariant())));
        return new ItemText(values);
    }

    /// <summary>
    /// The values of this snapshot that <paramref name="before"/> did not hold in the same field group, so a reordered
    /// answer is unchanged.
    /// </summary>
    public IReadOnlyList<ModeratedText> ChangedSince(ItemText before)
    {
        HashSet<(string, string)> old = before.Values.Select(Key).ToHashSet();
        return Values.Where(value => !old.Contains(Key(value))).ToList();

        static (string, string) Key(ModeratedText value) =>
            (PublicTextModeration.FieldGroup(value.Field), value.Value?.Trim() ?? string.Empty);
    }
}

/// <summary>Rejects blocked text before it is, or while it is, shown to other users (#944).</summary>
internal static class PublicTextModeration
{
    public static string FieldGroup(string field)
    {
        int index = field.IndexOf('[', StringComparison.Ordinal);
        return index < 0 ? field : field[..index];
    }

    /// <summary>The blocked fields among <paramref name="values"/>; each value is judged on its own.</summary>
    public static List<BlockedContent> FindBlocked(
        ITextModerationService moderation,
        IReadOnlyList<ModeratedText> values,
        Guid? itemId = null,
        Guid? candidateId = null)
    {
        List<ModeratedText> present = values.Where(value => !string.IsNullOrWhiteSpace(value.Value)).ToList();

        // Fast path: one evaluation of everything; look field by field only when something in it is blocked.
        if (present.Count == 0 || !IsBlocked(moderation, present.Select(value => value.Value).ToArray()))
        {
            return [];
        }

        return present
            .Where(value => IsBlocked(moderation, value.Value))
            .Select(value => new BlockedContent(value.Field, itemId, candidateId))
            .Distinct()
            .ToList();
    }

    public static BlockedContentError? Check(ITextModerationService moderation, params ModeratedText[] values) =>
        ToError(FindBlocked(moderation, values));

    public static BlockedContentError? CheckGroupLabels(ITextModerationService moderation, IEnumerable<string?> labels) =>
        ToError(labels.SelectMany(label => FindBlocked(moderation,
            [new ModeratedText("groupLabel", ItemGroupLabelHelper.Normalize(label))])).Distinct().ToList());

    public static BlockedContentError? ToError(IReadOnlyList<BlockedContent> items) =>
        items.Count == 0 ? null : new BlockedContentError(items);

    /// <summary>True when the question is a direct member of a public collection owned by its creator.</summary>
    public static Task<bool> IsExposedByCreatorAsync(
        ApplicationDbContext db,
        Guid itemId,
        string createdBy,
        CancellationToken cancellationToken) =>
        db.CollectionItems.AnyAsync(
            ci => ci.ItemId == itemId
                && db.Collections.Any(c => c.Id == ci.CollectionId && c.IsPublic && c.CreatedBy == createdBy),
            cancellationToken);

    /// <summary>Checks all stored text of the given questions; every entry carries the failing question's id.</summary>
    public static async Task<List<BlockedContent>> FindBlockedItemsAsync(
        ITextModerationService moderation,
        IQueryable<Item> items,
        CancellationToken cancellationToken)
    {
        List<Item> loaded = await items
            .AsNoTracking()
            .Include(item => item.Category)
            .Include(item => item.NavigationKeyword1)
            .Include(item => item.NavigationKeyword2)
            .Include(item => item.ItemKeywords)
            .ThenInclude(itemKeyword => itemKeyword.Keyword)
            .OrderBy(item => item.CreatedAt)
            .ThenBy(item => item.Id)
            .ToListAsync(cancellationToken);

        return loaded
            .SelectMany(item => FindBlocked(moderation, StoredText(item).Values, item.Id))
            .ToList();
    }

    private static ItemText StoredText(Item item)
    {
        IEnumerable<string> publicKeywordNames = item.ItemKeywords
            .Select(itemKeyword => itemKeyword.Keyword)
            .Append(item.NavigationKeyword1)
            .Append(item.NavigationKeyword2)
            .OfType<Keyword>()
            .Where(keyword => !keyword.IsPrivate)
            .Select(keyword => keyword.Name)
            .Distinct(StringComparer.OrdinalIgnoreCase);
        return ItemText.From(item, item.Category?.Name, publicKeywordNames);
    }

    private static bool IsBlocked(ITextModerationService moderation, params string?[] values) =>
        moderation.Evaluate(values).Outcome == TextModerationOutcome.Blocked;
}
