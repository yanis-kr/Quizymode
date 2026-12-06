using System.Text.Json;
using FluentAssertions;
using Quizymode.Api.Shared.Taxonomy;
using Xunit;

namespace Quizymode.Api.Tests.Features.Collections;

/// <summary>
/// #1028: every topic path a public seed collection lists exists in the taxonomy and has seed items,
/// and the GenAI Exams collection lists the ten Gen AI exam and course topics.
/// </summary>
public sealed class GenAiExamsCollectionSeedTests
{
    private sealed record KeywordPath(string File, string Category, string? Keyword1, string? Keyword2)
    {
        public override string ToString() => $"{File}: {Category}/{Keyword1}/{Keyword2}";
    }

    private static readonly Lazy<string> RepoRoot = new(FindRepoRoot);

    private static readonly Lazy<HashSet<string>> ItemPaths = new(LoadItemPaths);

    private static string FindRepoRoot()
    {
        DirectoryInfo? directory = new(AppContext.BaseDirectory);
        while (directory is not null && !Directory.Exists(Path.Combine(directory.FullName, "data", "seed-source", "items")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new DirectoryNotFoundException("Could not find data/seed-source/items above the test binaries.");
    }

    private static string Key(string category, string? keyword1, string? keyword2) =>
        $"{category}/{keyword1}/{keyword2}".ToLowerInvariant();

    private static HashSet<string> LoadItemPaths()
    {
        string itemsRoot = Path.Combine(RepoRoot.Value, "data", "seed-source", "items");
        HashSet<string> paths = new(StringComparer.Ordinal);
        foreach (string file in Directory.GetFiles(itemsRoot, "*.json", SearchOption.AllDirectories))
        {
            using JsonDocument document = JsonDocument.Parse(File.ReadAllText(file));
            if (document.RootElement.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            foreach (JsonElement item in document.RootElement.EnumerateArray())
            {
                string? category = Text(item, "category");
                string? keyword1 = Text(item, "navigationKeyword1");
                string? keyword2 = Text(item, "navigationKeyword2");
                if (category is null)
                {
                    continue;
                }

                // An item counts for its category, its level-1 path and its full path.
                paths.Add(Key(category, null, null));
                paths.Add(Key(category, keyword1, null));
                paths.Add(Key(category, keyword1, keyword2));
            }
        }

        return paths;
    }

    private static string? Text(JsonElement element, string name) =>
        element.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static List<KeywordPath> LoadCollectionPaths()
    {
        string collectionsRoot = Path.Combine(RepoRoot.Value, "data", "seed-source", "collections", "public");
        List<KeywordPath> paths = [];
        foreach (string file in Directory.GetFiles(collectionsRoot, "*.json").Order(StringComparer.Ordinal))
        {
            using JsonDocument document = JsonDocument.Parse(File.ReadAllText(file));
            if (!document.RootElement.TryGetProperty("keywordPaths", out JsonElement keywordPaths))
            {
                continue;
            }

            foreach (JsonElement path in keywordPaths.EnumerateArray())
            {
                paths.Add(new KeywordPath(
                    Path.GetFileName(file),
                    Text(path, "category") ?? string.Empty,
                    Text(path, "keyword1"),
                    Text(path, "keyword2")));
            }
        }

        return paths;
    }

    private static bool ExistsInTaxonomy(IReadOnlyDictionary<string, TaxonomyCategoryDefinition> taxonomy, KeywordPath path)
    {
        TaxonomyCategoryDefinition? category = taxonomy.Values.FirstOrDefault(c => string.Equals(c.Slug, path.Category, StringComparison.OrdinalIgnoreCase));
        if (category is null)
        {
            return false;
        }

        if (path.Keyword1 is null)
        {
            return path.Keyword2 is null;
        }

        TaxonomyL1Group? group = category.L1Groups.FirstOrDefault(g => string.Equals(g.Slug, path.Keyword1, StringComparison.OrdinalIgnoreCase));
        if (group is null)
        {
            return false;
        }

        return path.Keyword2 is null
            || group.L2Leaves.Any(l => string.Equals(l.Slug, path.Keyword2, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void EveryPublicCollectionKeywordPath_ExistsInTaxonomy_AndHasSeedItems()
    {
        IReadOnlyDictionary<string, TaxonomyCategoryDefinition> taxonomy =
            TaxonomyYamlParser.LoadFromFile(Path.Combine(RepoRoot.Value, "docs", "quizymode_taxonomy.yaml"));
        List<KeywordPath> paths = LoadCollectionPaths();

        paths.Should().NotBeEmpty();
        paths.Where(p => !ExistsInTaxonomy(taxonomy, p)).Should().BeEmpty("every keyword path must be a taxonomy relation (AC 1.17.10)");
        paths.Where(p => !ItemPaths.Value.Contains(Key(p.Category, p.Keyword1, p.Keyword2)))
            .Should().BeEmpty("every keyword path needs at least one seed item under data/seed-source/items");
    }

    [Fact]
    public void GenAiExams_ListsTheTenGenAiExamTopics_AndNamesEachInItsDescription()
    {
        string file = Path.Combine(RepoRoot.Value, "data", "seed-source", "collections", "public", "genai-exams.json");
        using JsonDocument document = JsonDocument.Parse(File.ReadAllText(file));
        List<string> paths = document.RootElement.GetProperty("keywordPaths").EnumerateArray()
            .Select(p => $"{Text(p, "category")}/{Text(p, "keyword1")}/{Text(p, "keyword2")}")
            .ToList();

        paths.Should().BeEquivalentTo(
        [
            "exams/aws/aif-c01",
            "exams/azure/ai-103",
            "exams/azure/ai-900",
            "exams/gcp/genai-leader",
            "exams/gcp/pcai",
            "exams/gcp/genai-fundamentals",
            "exams/openai/ai-foundations",
            "exams/ibm/ai-fundamentals",
            "exams/anthropic/ccar-f",
            "exams/anthropic/ai-fluency",
        ]);
        paths.Should().OnlyHaveUniqueItems();

        string description = document.RootElement.GetProperty("description").GetString()!;
        foreach (string name in new[]
                 {
                     "AIF-C01", "AI-900", "AI-103", "Gen AI Leader", "Gen AI Fundamentals", "Professional Cloud AI Engineer",
                     "OpenAI AI Foundations", "IBM AI Fundamentals", "CCAR-F", "AI Fluency",
                 })
        {
            description.Should().Contain(name);
        }
    }
}
