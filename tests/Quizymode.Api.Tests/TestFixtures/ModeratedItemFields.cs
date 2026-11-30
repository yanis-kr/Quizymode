using Quizymode.Api.Data;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Tests.TestFixtures;

/// <summary>Puts a blocked value into one stored field of a question (#944).</summary>
internal static class ModeratedItemFields
{
    public const string Bad = "some " + FakeTextModeration.BlockedTerm + " text";

    public static void Block(ApplicationDbContext db, Item item, string field)
    {
        switch (field)
        {
            case "question": item.Question = Bad; break;
            case "correctAnswer": item.CorrectAnswer = Bad; break;
            case "incorrectAnswers[0]": item.IncorrectAnswers = [Bad]; break;
            case "incorrectAnswerRationale[0]": item.IncorrectAnswerRationale = new() { [0] = Bad }; break;
            case "explanation": item.Explanation = Bad; break;
            case "source": item.Source = Bad; break;
            case "groupLabel": item.GroupLabel = Bad; break;
            case "questionSpeech": item.QuestionSpeech = new() { Pronunciation = Bad }; break;
            case "correctAnswerSpeech": item.CorrectAnswerSpeech = new() { Pronunciation = Bad }; break;
            case "incorrectAnswerSpeech[0]": item.IncorrectAnswerSpeech = new() { [0] = new() { Pronunciation = Bad } }; break;
            case "questionImage.altText": SetQuestionPicture(item, Bad, null, null); break;
            case "questionImage.attribution": SetQuestionPicture(item, "alt", Bad, null); break;
            case "questionImage.longDescription": SetQuestionPicture(item, "alt", null, Bad); break;
            case "explanationImage.altText": SetExplanationPicture(item, Bad, null, null); break;
            case "explanationImage.attribution": SetExplanationPicture(item, "alt", Bad, null); break;
            case "explanationImage.longDescription": SetExplanationPicture(item, "alt", null, Bad); break;
            case "category":
                Category category = new() { Id = Guid.NewGuid(), Name = Bad, CreatedBy = item.CreatedBy, CreatedAt = DateTime.UtcNow };
                db.Categories.Add(category);
                item.CategoryId = category.Id;
                break;
            case "keywords": Attach(db, item, Bad, isPrivate: false); break;
            default: throw new ArgumentOutOfRangeException(nameof(field), field, null);
        }
    }

    public static void Attach(ApplicationDbContext db, Item item, string name, bool isPrivate)
    {
        Keyword keyword = new() { Id = Guid.NewGuid(), Name = name, IsPrivate = isPrivate, CreatedBy = item.CreatedBy, CreatedAt = DateTime.UtcNow };
        db.Keywords.Add(keyword);
        db.ItemKeywords.Add(new ItemKeyword { Id = Guid.NewGuid(), ItemId = item.Id, KeywordId = keyword.Id, AddedAt = DateTime.UtcNow });
    }

    private static void SetQuestionPicture(Item item, string alt, string? attribution, string? longDescription)
    {
        item.QuestionImageKey = "curated:test/question";
        item.QuestionImageAlt = alt;
        item.QuestionImageAttribution = attribution;
        item.QuestionImageLongDescription = longDescription;
    }

    private static void SetExplanationPicture(Item item, string alt, string? attribution, string? longDescription)
    {
        item.ExplanationImageKey = "curated:test/explanation";
        item.ExplanationImageAlt = alt;
        item.ExplanationImageAttribution = attribution;
        item.ExplanationImageLongDescription = longDescription;
    }
}
