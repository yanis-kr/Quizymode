using System.Net;
using System.Text.Json;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Games.GetStartupQuestions;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Games;

/// <summary>#1044: anonymous GET games/startup/questions over the startup collection and its nested flag collection.</summary>
public sealed class StartupQuestionsHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services => services.AddMemoryCache(),
            app => new GetStartupQuestions.Endpoint().MapEndpoint(app));
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<(HttpStatusCode Status, string Body, string? CacheControl)> GetAsync(string query = "")
    {
        using HttpResponseMessage response = await _host.Client.GetAsync("/games/startup/questions" + query);
        return (response.StatusCode, await response.Content.ReadAsStringAsync(), response.Headers.CacheControl?.ToString());
    }

    private async Task<List<JsonElement>> ItemsAsync(string query = "")
    {
        (HttpStatusCode status, string body, _) = await GetAsync(query);
        status.Should().Be(HttpStatusCode.OK, body);
        return JsonDocument.Parse(body).RootElement.GetProperty("items").EnumerateArray().ToList();
    }

    private static bool HasPicture(JsonElement item) =>
        item.TryGetProperty("questionImage", out JsonElement image) && image.ValueKind == JsonValueKind.Object;

    private static string Id(JsonElement item) => item.GetProperty("id").GetString()!;

    private static Item NewItem(Category category, string question, string answer = "Yes", string? picture = null, bool isPrivate = false) => new()
    {
        Id = Guid.NewGuid(),
        CategoryId = category.Id,
        Question = question,
        CorrectAnswer = answer,
        IncorrectAnswers = ["No", "Maybe"],
        QuestionImageKey = picture,
        QuestionImageAlt = picture is null ? null : "A flag",
        IsPrivate = isPrivate,
        CreatedBy = "owner",
        CreatedAt = DateTime.UtcNow,
    };

    /// <summary>A startup collection of text questions with a nested public collection of three flag pictures.</summary>
    private async Task<(List<Item> Texts, List<Item> Flags)> SeedAsync(int texts = 12, bool childIsPublic = true, params Item[] extra)
    {
        await using ApplicationDbContext db = CreateDbContext();
        Category geography = new() { Id = Guid.NewGuid(), Name = "geography" };
        Keyword flagsKeyword = new() { Id = Guid.NewGuid(), Name = "flags", CreatedBy = "owner" };
        db.Categories.Add(geography);
        db.Keywords.Add(flagsKeyword);

        Collection root = new() { Id = Guid.NewGuid(), Name = "Starter", IsPublic = true, CreatedBy = "owner" };
        Collection child = new() { Id = Guid.NewGuid(), Name = "Startup Flags", IsPublic = childIsPublic, CreatedBy = "owner" };
        db.Collections.AddRange(root, child);

        List<Item> textItems = Enumerable.Range(1, texts).Select(n => NewItem(geography, $"Question {n}?")).ToList();
        List<Item> flagItems = Enumerable.Range(1, 3)
            .Select(n => NewItem(geography, "Which country's flag is this?", $"Country {n}", $"curated:flags/{n}"))
            .ToList();
        foreach (Item item in textItems.Concat(extra.Select(e => { e.CategoryId = geography.Id; return e; })))
        {
            db.Items.Add(item);
            db.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = root.Id, ItemId = item.Id });
        }

        foreach (Item item in flagItems)
        {
            db.Items.Add(item);
            db.ItemKeywords.Add(new ItemKeyword { Id = Guid.NewGuid(), ItemId = item.Id, KeywordId = flagsKeyword.Id });
            db.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = child.Id, ItemId = item.Id });
        }

        db.CollectionCollectionMembers.Add(new CollectionCollectionMember { Id = Guid.NewGuid(), ParentId = root.Id, ChildId = child.Id });
        db.GamesStartupSettings.Add(new GamesStartupSettings { CollectionId = root.Id, UpdatedUtc = DateTime.UtcNow });
        await db.SaveChangesAsync();
        return (textItems, flagItems);
    }

    [Fact]
    public async Task Quiz_DefaultsToFiveWithExactlyOneFlagPicture_AndIsNotCached()
    {
        await SeedAsync();

        for (int run = 0; run < 10; run++)
        {
            List<JsonElement> items = await ItemsAsync();
            items.Should().HaveCount(5);
            items.Select(Id).Should().OnlyHaveUniqueItems();
            items.Count(HasPicture).Should().Be(1);
        }

        (await GetAsync()).CacheControl.Should().Be("no-store");
    }

    [Fact]
    public async Task Quiz_PutsTheFlagInDifferentPositions_AndVariesTheQuestions()
    {
        await SeedAsync();

        HashSet<int> positions = [];
        HashSet<string> questions = [];
        for (int run = 0; run < 40; run++)
        {
            List<JsonElement> items = await ItemsAsync();
            positions.Add(items.FindIndex(HasPicture));
            questions.UnionWith(items.Select(Id));
        }

        positions.Count.Should().BeGreaterThan(1);
        questions.Count.Should().BeGreaterThan(5);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(10)]
    public async Task Quiz_HonorsCount(int count)
    {
        await SeedAsync();

        List<JsonElement> items = await ItemsAsync($"?mode=quiz&count={count}");

        items.Should().HaveCount(count);
        items.Count(HasPicture).Should().Be(1);
    }

    [Theory]
    [InlineData("?count=0")]
    [InlineData("?count=11")]
    [InlineData("?mode=exam")]
    public async Task InvalidModeOrCount_Returns400(string query) =>
        (await GetAsync(query)).Status.Should().Be(HttpStatusCode.BadRequest);

    [Fact]
    public async Task Quiz_PrefersUnseenQuestionsAndFlags()
    {
        (List<Item> texts, List<Item> flags) = await SeedAsync(texts: 6);
        Item freshFlag = flags[2];
        List<Item> freshTexts = texts.Take(4).ToList();
        string seen = string.Join(",", texts.Except(freshTexts).Concat(flags.Take(2)).Select(i => i.Id));

        List<JsonElement> items = await ItemsAsync($"?seen={seen},not-an-id");

        items.Select(Id).Should().BeEquivalentTo(freshTexts.Append(freshFlag).Select(i => i.Id.ToString()));
    }

    [Fact]
    public async Task Quiz_WithoutAVisibleFlag_ReturnsTextQuestionsOnly()
    {
        await SeedAsync(childIsPublic: false);

        List<JsonElement> items = await ItemsAsync();

        items.Should().HaveCount(5);
        items.Count(HasPicture).Should().Be(0);
    }

    [Fact]
    public async Task Quiz_ReturnsWhatExists_AndNeverPrivateItems()
    {
        Item secret = NewItem(new Category { Id = Guid.NewGuid() }, "Private?", isPrivate: true);
        await SeedAsync(texts: 2, extra: secret);

        List<JsonElement> items = await ItemsAsync("?count=10");

        items.Should().HaveCount(3);
        items.Select(Id).Should().NotContain(secret.Id.ToString());
    }

    [Fact]
    public async Task Game_ReturnsEveryEligibleTextQuestion_WithoutPicturesOrLongText()
    {
        Category unused = new() { Id = Guid.NewGuid() };
        Item longQuestion = NewItem(unused, new string('q', 81));
        Item longAnswer = NewItem(unused, "Long answer?", new string('a', 26));
        Item atLimit = NewItem(unused, new string('q', 80), new string('a', 25));
        (List<Item> texts, _) = await SeedAsync(texts: 12, extra: [longQuestion, longAnswer, atLimit]);

        List<JsonElement> items = await ItemsAsync("?mode=game&count=3");

        items.Select(Id).Should().BeEquivalentTo(texts.Append(atLimit).Select(i => i.Id.ToString()));
        items.Count(HasPicture).Should().Be(0);
    }

    [Fact]
    public async Task NoStartupCollection_ReturnsEmptyItemsAndNullId()
    {
        (HttpStatusCode status, string body, _) = await GetAsync();

        status.Should().Be(HttpStatusCode.OK);
        JsonElement root = JsonDocument.Parse(body).RootElement;
        root.GetProperty("collectionId").ValueKind.Should().Be(JsonValueKind.Null);
        root.GetProperty("items").GetArrayLength().Should().Be(0);
    }
}
