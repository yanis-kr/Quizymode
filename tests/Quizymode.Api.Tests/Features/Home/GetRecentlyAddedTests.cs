using FluentAssertions;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Features.Home;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Home;

/// <summary>#1078: the Home "Recently Added" read.</summary>
public sealed class GetRecentlyAddedTests : DatabaseTestFixture
{
    private static readonly DateTime Start = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private readonly Dictionary<string, Category> _categories = [];
    private readonly Dictionary<string, Keyword> _keywords = [];
    private readonly MemoryCache _cache = new(new MemoryCacheOptions());

    private static DateTime Day(int day) => Start.AddDays(day);

    private Category CategoryFor(string name)
    {
        if (!_categories.TryGetValue(name, out Category? category))
        {
            category = new() { Id = Guid.NewGuid(), Name = name, IsPrivate = false, CreatedBy = "seeder", CreatedAt = Start };
            _categories[name] = category;
            DbContext.Categories.Add(category);
        }

        return category;
    }

    private Keyword KeywordFor(string name)
    {
        if (!_keywords.TryGetValue(name, out Keyword? keyword))
        {
            keyword = new() { Id = Guid.NewGuid(), Name = name, Slug = name, IsPrivate = false, CreatedBy = "seeder", CreatedAt = Start };
            _keywords[name] = keyword;
            DbContext.Keywords.Add(keyword);
        }

        return keyword;
    }

    /// <summary>Adds questions under "category/keyword1/keyword2", all added on the given day.</summary>
    private List<Item> AddQuestions(string path, int count, int day, Action<Item>? change = null)
    {
        string[] parts = path.Split('/');
        List<Item> items = [];
        for (int i = 0; i < count; i++)
        {
            Item item = new()
            {
                Id = Guid.NewGuid(),
                Question = $"{path} {day} {i}",
                CorrectAnswer = "A",
                IncorrectAnswers = ["B"],
                CategoryId = CategoryFor(parts[0]).Id,
                NavigationKeywordId1 = KeywordFor(parts[1]).Id,
                NavigationKeywordId2 = KeywordFor(parts[2]).Id,
                IsRepoManaged = true,
                IsPrivate = false,
                CreatedBy = "seeder",
                CreatedAt = Day(day)
            };
            change?.Invoke(item);
            items.Add(item);
        }

        DbContext.Items.AddRange(items);
        return items;
    }

    private Collection AddCollection(string name, int day, int questions = 1, bool isPublic = true, bool discoverable = true)
    {
        Collection collection = new()
        {
            Id = Guid.NewGuid(), Name = name, CreatedBy = "seeder", CreatedAt = Day(day), IsPublic = isPublic, IsDiscoverable = discoverable
        };
        DbContext.Collections.Add(collection);
        foreach (Item item in AddQuestions($"trivia/{name.ToLowerInvariant()}/members", questions, 0, i => i.IsRepoManaged = false))
        {
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collection.Id, ItemId = item.Id, AddedAt = Start });
        }

        return collection;
    }

    private async Task<List<GetRecentlyAdded.EntryDto>> ReadAsync()
    {
        await DbContext.SaveChangesAsync();
        Result<GetRecentlyAdded.Response> result = await GetRecentlyAdded.HandleAsync(DbContext, _cache, CancellationToken.None);
        result.IsSuccess.Should().BeTrue();
        return result.Value.Entries;
    }

    private static IEnumerable<string> Names(IEnumerable<GetRecentlyAdded.EntryDto> entries) =>
        entries.Select(e => e.Type == GetRecentlyAdded.CollectionType
            ? e.Name!
            : string.Join('/', new[] { e.CategorySlug, e.NavKeyword1, e.NavKeyword2 }.Where(part => part is not null)));

    [Fact]
    public async Task AC_3_0_65_ReturnsThreeOfEachType_NewestFirst_InOneList()
    {
        for (int day = 1; day <= 4; day++)
        {
            AddQuestions($"languages/topic{day}/core", 10, day * 2);
            AddCollection($"C{day}", day * 2 + 1);
        }

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("C4", "languages/topic4", "C3", "languages/topic3", "C2", "languages/topic2");
    }

    [Fact]
    public async Task AC_3_0_63_TopicDate_IsItsFirstQuestion_RetiredIncluded()
    {
        AddQuestions("exams/old/core", 1, 1, i => i.IsRetired = true);
        AddQuestions("exams/old/core", 10, 30);
        AddQuestions("exams/newer/core", 10, 10);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("exams/newer", "exams/old");
        entries.Single(e => e.NavKeyword1 == "old").ItemCount.Should().Be(10, "a retired question is not counted");
    }

    [Fact]
    public async Task AC_3_0_64_NewSubtopicOfAnOlderTopic_IsItsOwnEntry()
    {
        AddQuestions("exams/gcp/leader", 12, 1);
        AddQuestions("exams/gcp/fundamentals", 11, 20);
        AddQuestions("languages/hindi/core", 10, 10);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("exams/gcp/fundamentals", "languages/hindi");
    }

    [Fact]
    public async Task AC_3_0_64_Subtopic_IsNotListedBesideItsOwnTopic()
    {
        AddQuestions("exams/gcp/leader", 10, 20);
        AddQuestions("exams/gcp/fundamentals", 10, 27);
        AddQuestions("languages/hindi/core", 10, 10);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("exams/gcp", "languages/hindi");
    }

    [Fact]
    public async Task AC_3_0_64_SubtopicsAddedTogether_GiveOneTopicEntry()
    {
        AddQuestions("geography/country-maps/africa", 10, 5);
        AddQuestions("geography/country-maps/asia", 10, 5);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("geography/country-maps");
        entries[0].ItemCount.Should().Be(20);
    }

    [Fact]
    public async Task AC_3_0_64_TopicBelowThirdPlace_StillStandsForItsNewSubtopic()
    {
        AddQuestions("exams/gcp/leader", 10, 1);
        AddQuestions("exams/gcp/fundamentals", 10, 4);
        AddQuestions("languages/xhosa/core", 10, 3);
        AddQuestions("languages/yoruba/core", 10, 2);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("languages/xhosa", "languages/yoruba", "exams/gcp");
    }

    [Fact]
    public async Task AC_3_0_64_LaterSubtopic_ReplacesTopic_AndEarlySubtopicStaysAbsorbed()
    {
        AddQuestions("exams/gcp/leader", 10, 1);
        AddQuestions("exams/gcp/fundamentals", 10, 4);
        AddQuestions("exams/gcp/engineer", 10, 30);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("exams/gcp/engineer");
    }

    [Fact]
    public async Task AC_3_0_65_ManyNewerEmptyCollections_DoNotHideOlderOnes()
    {
        AddCollection("Shown", 1);
        for (int day = 2; day <= 40; day++)
        {
            AddCollection($"Empty{day}", day, questions: 0);
        }

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("Shown");
    }

    [Fact]
    public async Task AC_3_0_63_LeavesOutPrivateUserMadeSmallAndUnapprovedQuestions()
    {
        AddQuestions("trivia/private/core", 10, 5, i => i.IsPrivate = true);
        AddQuestions("trivia/user-made/core", 10, 5, i => i.IsRepoManaged = false);
        AddQuestions("trivia/small/core", 9, 5);
        AddQuestions("trivia/held/core", 10, 5, i => i.ImageReviewState = ItemImageReviewState.PendingReview);
        AddQuestions("trivia/kept/core", 10, 5);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("trivia/kept");
    }

    [Fact]
    public async Task AC_3_0_65_ListsOnlyPublicDiscoverableCollectionsWithQuestions()
    {
        AddCollection("Empty", 9, questions: 0);
        AddCollection("Private", 8, isPublic: false);
        AddCollection("Unlisted", 7, discoverable: false);
        AddCollection("Shown", 1, questions: 2);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("Shown");
        entries[0].ItemCount.Should().Be(2);
    }

    [Fact]
    public async Task AC_3_0_65_EqualDates_OrderByCountThenPathOrName()
    {
        AddQuestions("exams/bravo/core", 10, 3);
        AddQuestions("exams/alpha/core", 10, 3);
        AddQuestions("exams/large/core", 11, 3);
        AddCollection("Zulu", 2);
        AddCollection("Yankee", 2);

        List<GetRecentlyAdded.EntryDto> entries = await ReadAsync();

        Names(entries).Should().Equal("exams/large", "exams/alpha", "exams/bravo", "Yankee", "Zulu");
    }

    [Fact]
    public async Task AC_8_5_7_SecondCall_IsServedFromTheCache_UntilPublicReadsAreInvalidated()
    {
        AddQuestions("exams/first/core", 10, 1);
        List<GetRecentlyAdded.EntryDto> first = await ReadAsync();

        AddQuestions("exams/second/core", 10, 2);
        List<GetRecentlyAdded.EntryDto> cached = await ReadAsync();
        cached.Should().BeSameAs(first);

        PublicReadCache.InvalidateAll(_cache);
        Names(await ReadAsync()).Should().Equal("exams/second", "exams/first");
    }
}
