using System.Text.Json;
using FluentAssertions;
using Quizymode.Api.Shared.Taxonomy;
using Xunit;

namespace Quizymode.Api.Tests.Features.Collections;

/// <summary>
/// #1079: the Famous Quotes topic, its 25 questions, the public collection over them and their provenance.
/// </summary>
public sealed class FamousQuotesSeedTests
{
    private sealed record Question(
        string ItemId,
        string Category,
        string Topic,
        string Subtopic,
        string Text,
        string CorrectAnswer,
        List<string> IncorrectAnswers,
        string Explanation,
        string Source);

    private static readonly string[] Subtopics = ["philosophers", "scientists", "authors"];

    private static readonly Lazy<string> RepoRoot = new(FindRepoRoot);

    private static readonly Lazy<List<Question>> Questions = new(LoadQuestions);

    private static string FindRepoRoot()
    {
        DirectoryInfo? directory = new(AppContext.BaseDirectory);
        while (directory is not null && !Directory.Exists(Path.Combine(directory.FullName, "data", "seed-source", "items")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new DirectoryNotFoundException("Could not find data/seed-source/items above the test binaries.");
    }

    private static string Text(JsonElement element, string name) => element.GetProperty(name).GetString()!;

    private static List<Question> LoadQuestions()
    {
        List<Question> questions = [];
        foreach (string subtopic in Subtopics)
        {
            string file = Path.Combine(RepoRoot.Value, "data", "seed-source", "items", "humanities", $"humanities.famous-quotes.{subtopic}.json");
            using JsonDocument document = JsonDocument.Parse(File.ReadAllText(file));
            foreach (JsonElement item in document.RootElement.EnumerateArray())
            {
                questions.Add(new Question(
                    Text(item, "itemId"),
                    Text(item, "category"),
                    Text(item, "navigationKeyword1"),
                    Text(item, "navigationKeyword2"),
                    Text(item, "question"),
                    Text(item, "correctAnswer"),
                    item.GetProperty("incorrectAnswers").EnumerateArray().Select(a => a.GetString()!).ToList(),
                    Text(item, "explanation"),
                    Text(item, "source")));
            }
        }

        return questions;
    }

    [Fact]
    public void AC_3_38_1_Taxonomy_HasFamousQuotesWithExactlyThreeSubtopics()
    {
        IReadOnlyDictionary<string, TaxonomyCategoryDefinition> taxonomy =
            TaxonomyYamlParser.LoadFromFile(Path.Combine(RepoRoot.Value, "docs", "quizymode_taxonomy.yaml"));

        TaxonomyL1Group topic = taxonomy.Values.Single(c => c.Slug == "humanities").L1Groups.Single(g => g.Slug == "famous-quotes");

        topic.L2Leaves.Select(l => l.Slug).Should().BeEquivalentTo(Subtopics);
    }

    [Fact]
    public void AC_3_38_2_TwentyFiveQuestions_AreComplete()
    {
        List<Question> questions = Questions.Value;

        questions.Should().HaveCount(25);
        questions.Count(q => q.Subtopic == "philosophers").Should().Be(10);
        questions.Count(q => q.Subtopic == "scientists").Should().Be(7);
        questions.Count(q => q.Subtopic == "authors").Should().Be(8);
        questions.Select(q => q.ItemId).Should().OnlyHaveUniqueItems();
        questions.Select(q => q.Text).Should().OnlyHaveUniqueItems();
        questions.Should().AllSatisfy(q =>
        {
            q.Category.Should().Be("humanities");
            q.Topic.Should().Be("famous-quotes");
            q.Text.Should().MatchRegex("^Who (said|wrote) this\\? \".+\"$");
            q.IncorrectAnswers.Should().HaveCount(3).And.OnlyHaveUniqueItems().And.NotContain(q.CorrectAnswer);
            q.Explanation.Should().NotBeNullOrWhiteSpace();
            q.Source.Should().StartWith("https://");
        });
    }

    [Fact]
    public void AC_3_38_3_Collection_ReferencesExactlyTheTwentyFiveQuestions()
    {
        string file = Path.Combine(RepoRoot.Value, "data", "seed-source", "collections", "public", "quotes-everyone-should-know.json");
        using JsonDocument document = JsonDocument.Parse(File.ReadAllText(file));

        Text(document.RootElement, "collectionId").Should().Be("a3f6d595-fccc-4387-979f-c053eaca7827");
        Text(document.RootElement, "name").Should().Be("Memorable Quotes from Great Minds");
        Text(document.RootElement, "description").Should().StartWith("Guess who said it: 25 memorable lines");
        List<string> ids = document.RootElement.GetProperty("itemIds").EnumerateArray().Select(i => i.GetString()!).ToList();
        ids.Should().OnlyHaveUniqueItems().And.BeEquivalentTo(Questions.Value.Select(q => q.ItemId));
    }

    [Fact]
    public void AC_3_38_4_Provenance_HasOneRowPerQuestion()
    {
        List<string> rows = File.ReadAllLines(Path.Combine(RepoRoot.Value, "docs", "famous-quotes.md"))
            .Where(line => line.Length > 2 && line.StartsWith("| ", StringComparison.Ordinal) && char.IsDigit(line[2]))
            .ToList();

        rows.Should().HaveCount(25);
        foreach (Question question in Questions.Value)
        {
            string quote = question.Text[(question.Text.IndexOf('"') + 1)..^1];
            string row = rows.Should().ContainSingle(r => r.Contains($"| {quote} |", StringComparison.Ordinal)).Subject;
            row.Should().Contain($"| {question.CorrectAnswer} |").And.Contain($"<{question.Source}>");
            row.Should().MatchRegex("\\| [ABC] \\|$");
        }
    }
}
