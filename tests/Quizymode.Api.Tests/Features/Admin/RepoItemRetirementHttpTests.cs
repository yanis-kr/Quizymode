using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.DailyQuiz;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Features.Items.GetById;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Services.Taxonomy.Suggestions;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Admin;

public sealed class RepoItemRetirementHttpTests : DatabaseTestFixture
{
    private const string PreviewPath = "/admin/seed-retirement/preview";
    private const string ApplyPath = "/admin/seed-retirement/apply";
    private static readonly string[] AdminGroups = ["Admins"];

    [Theory]
    [InlineData(PreviewPath)]
    [InlineData(ApplyPath)]
    public async Task RequiresAdminAndRejectsDuplicateOrMissingFields(string path)
    {
        using MemoryCache cache = new(new MemoryCacheOptions());
        await using JwtHttpTestHost host = await StartAsync(cache);
        Guid id = Guid.NewGuid();
        RepoItemRetirement.Request request = new("languages", "english", "idioms", [id, id], true);

        using HttpResponseMessage anonymous = await PostAsync(host, path, request, null);
        anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        using HttpResponseMessage member = await PostAsync(host, path, request, host.CreateToken("member", "member@example.test"));
        member.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        string admin = host.CreateToken("admin", "admin@example.test", AdminGroups);
        using HttpResponseMessage duplicate = await PostAsync(host, path, request, admin);
        duplicate.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        using HttpResponseMessage incomplete = await PostAsync(host, path, request with { ItemIds = [id], IsRetired = null }, admin);
        incomplete.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        DbContext.Audits.Should().BeEmpty();
    }

    [Fact]
    public async Task PreviewApplyAndReactivate_ChangeOnlyDiscoveryAndAuditOncePerTransition()
    {
        using MemoryCache cache = new(new MemoryCacheOptions());
        await using JwtHttpTestHost host = await StartAsync(cache);
        string admin = host.CreateToken("admin", "admin@example.test", AdminGroups);
        string member = host.CreateToken("member", "member@example.test");
        (Item item, Item active) = SeedTopic();

        Collection explicitCollection = VisibilitySeed.AddCollection(DbContext, "owner", true);
        VisibilitySeed.Link(DbContext, explicitCollection, item);
        Collection topicCollection = VisibilitySeed.AddCollection(DbContext, "owner", true);
        DbContext.CollectionKeywordMembers.Add(new()
        {
            Id = Guid.NewGuid(), ParentId = topicCollection.Id, CategoryId = item.CategoryId!.Value,
            Keyword1Id = item.NavigationKeywordId1!.Value, Keyword2Id = item.NavigationKeywordId2
        });
        DbContext.CollectionBookmarks.Add(new() { Id = Guid.NewGuid(), UserId = "learner", CollectionId = explicitCollection.Id });
        VisibilitySeed.AddComment(DbContext, item);
        DbContext.Ratings.Add(new() { Id = Guid.NewGuid(), ItemId = item.Id, CreatedBy = "learner", Stars = 4 });
        DbContext.ReviewQueueEntries.Add(new() { UserId = "learner", ItemId = item.Id, DueAt = DateTime.UtcNow });
        DbContext.StudySessions.Add(new()
        {
            Id = Guid.NewGuid(), UserId = "learner", RunId = "saved-run", Total = 1,
            CompletedAt = DateTime.UtcNow, MissedItems = [new() { ItemId = item.Id }]
        });
        await DbContext.SaveChangesAsync();

        (await StarterPool.GetAsync(DbContext, cache, default)).Items.Select(row => row.Item.Id).Should().Contain(item.Id.ToString());
        cache.Set(TaxonomySearchCounts.CacheKey, true);
        Guid missing = Guid.NewGuid();
        RepoItemRetirement.Request request = new("languages", "english", "idioms", [item.Id, missing], true);

        RepoItemRetirement.Response preview = await SuccessAsync(host, PreviewPath, request, admin);
        preview.Items.Select(row => row.Outcome).Should().Equal("WouldChange", "Missing");
        cache.TryGetValue(StarterPool.CacheKey, out _).Should().BeTrue();
        DbContext.Audits.Should().BeEmpty();
        (await DbContext.Items.AsNoTracking().SingleAsync(row => row.Id == item.Id)).IsRetired.Should().BeFalse();

        (await SuccessAsync(host, ApplyPath, request, admin)).Items.Select(row => row.Outcome).Should().Equal("Changed", "Missing");
        cache.TryGetValue(StarterPool.CacheKey, out _).Should().BeFalse();
        cache.TryGetValue(TaxonomySearchCounts.CacheKey, out _).Should().BeFalse();
        (await SuccessAsync(host, ApplyPath, request, admin)).Items.Select(row => row.Outcome).Should().Equal("Unchanged", "Missing");

        foreach (string? token in new[] { null, member })
        {
            (await ItemIdsAsync(host, "/items?category=languages&keywords=funny", token)).Should().Equal(active.Id.ToString());
            (await ItemIdsAsync(host, $"/items?collectionId={explicitCollection.Id}", token)).Should().Equal(item.Id.ToString());
            using HttpRequestMessage direct = JwtHttpTestHost.Request(HttpMethod.Get, $"/items/{item.Id}", token);
            using HttpResponseMessage response = await host.Client.SendAsync(direct);
            response.StatusCode.Should().Be(HttpStatusCode.OK);
        }
        (await CollectionScope.AccessibleMemberItemIds(DbContext, topicCollection.Id, null).ToListAsync()).Should().Equal(active.Id);
        Dictionary<Guid, CollectionCardCounts.Counts> counts = await CollectionCardCounts.ForCollectionsAsync(
            DbContext, [explicitCollection.Id, topicCollection.Id], null, default);
        counts[explicitCollection.Id].ItemCount.Should().Be(1);
        counts[topicCollection.Id].ItemCount.Should().Be(1);
        (await StarterPool.GetAsync(DbContext, cache, default)).Items.Select(row => row.Item.Id).Should().Equal(active.Id.ToString());
        (await DailyQuiz.RankCandidatesAsync(DbContext, DateOnly.FromDateTime(DateTime.UtcNow), [], default))
            .Should().Contain(active.Id).And.NotContain(item.Id);

        DbContext.ChangeTracker.Clear();
        (await DbContext.Items.SingleAsync(row => row.Id == item.Id)).IsRetired.Should().BeTrue();
        (await DbContext.Items.AnyAsync(row => row.Id == missing)).Should().BeFalse();
        (await DbContext.CollectionItems.SingleAsync()).ItemId.Should().Be(item.Id);
        (await DbContext.CollectionBookmarks.SingleAsync()).CollectionId.Should().Be(explicitCollection.Id);
        (await DbContext.Comments.SingleAsync()).ItemId.Should().Be(item.Id);
        (await DbContext.Ratings.SingleAsync()).ItemId.Should().Be(item.Id);
        (await DbContext.ReviewQueueEntries.SingleAsync()).ItemId.Should().Be(item.Id);
        (await DbContext.StudySessions.Include(row => row.MissedItems).SingleAsync()).MissedItems.Single().ItemId.Should().Be(item.Id);
        Audit audit = await DbContext.Audits.SingleAsync(row => row.Action == AuditAction.ItemUpdated);
        audit.EntityId.Should().Be(item.Id);
        audit.UserId.Should().NotBeNull();
        audit.Metadata["operation"].Should().Be("seed-retirement");
        audit.Metadata["isRetired"].Should().Be("true");

        (await SuccessAsync(host, ApplyPath, request with { IsRetired = false }, admin)).Items[0].Outcome.Should().Be("Changed");
        (await ItemIdsAsync(host, "/items?category=languages&keywords=funny", null))
            .Should().BeEquivalentTo(new[] { item.Id.ToString(), active.Id.ToString() });
        (await DbContext.Audits.CountAsync(row => row.Action == AuditAction.ItemUpdated)).Should().Be(2);
    }

    [Theory]
    [InlineData("private")]
    [InlineData("user-managed")]
    [InlineData("different-topic")]
    public async Task ApplyRejectsWholeBatchWhenAnExistingIdIsOutsideScope(string conflict)
    {
        using MemoryCache cache = new(new MemoryCacheOptions());
        await using JwtHttpTestHost host = await StartAsync(cache);
        string admin = host.CreateToken("admin", "admin@example.test", AdminGroups);
        (Item item, Item invalid) = SeedTopic();
        invalid.IsPrivate = conflict == "private";
        invalid.IsRepoManaged = conflict != "user-managed";
        if (conflict == "different-topic") invalid.NavigationKeywordId2 = null;
        await DbContext.SaveChangesAsync();

        RepoItemRetirement.Request request = new("languages", "english", "idioms", [item.Id, invalid.Id], true);
        using HttpResponseMessage failure = await PostAsync(host, ApplyPath, request, admin);
        failure.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await failure.Content.ReadAsStringAsync()).Should().Contain("Admin.SeedRetirementItemOutsideScope");
        (await DbContext.Items.AnyAsync(row => row.IsRetired)).Should().BeFalse();
        DbContext.Audits.Should().BeEmpty();
    }

    private Task<JwtHttpTestHost> StartAsync(MemoryCache cache) => JwtHttpTestHost.StartAsync(CreateDbContext, services =>
    {
        services.AddSingleton<IMemoryCache>(cache);
        services.AddScoped<IValidator<RepoItemRetirement.Request>, RepoItemRetirement.Validator>();
        services.AddSingleton<ITopicSuggestionInvalidator, NoOpTopicSuggestionInvalidator>();
    }, app =>
    {
        new RepoItemRetirement.Endpoint().MapEndpoint(app);
        new GetItems.Endpoint().MapEndpoint(app);
        new GetItemById.Endpoint().MapEndpoint(app);
    });

    private (Item, Item) SeedTopic()
    {
        Category category = VisibilitySeed.AddCategory(DbContext);
        category.Name = "languages";
        Keyword english = new() { Id = Guid.NewGuid(), Name = "English", Slug = "english", CreatedBy = "seed" };
        Keyword idioms = new() { Id = Guid.NewGuid(), Name = "Idiomatic expressions", Slug = "idioms", CreatedBy = "seed" };
        Keyword funny = new() { Id = Guid.NewGuid(), Name = "funny", CreatedBy = "seed" };
        DbContext.Keywords.AddRange(english, idioms, funny);
        DbContext.KeywordRelations.AddRange(
            new KeywordRelation { Id = Guid.NewGuid(), CategoryId = category.Id, ChildKeywordId = english.Id },
            new KeywordRelation { Id = Guid.NewGuid(), CategoryId = category.Id, ParentKeywordId = english.Id, ChildKeywordId = idioms.Id });
        Item item = VisibilitySeed.AddItem(DbContext, category, "seed", false);
        Item active = VisibilitySeed.AddItem(DbContext, category, "seed", false);
        foreach (Item row in new[] { item, active })
        {
            row.IsRepoManaged = true;
            row.NavigationKeywordId1 = english.Id;
            row.NavigationKeywordId2 = idioms.Id;
            row.StarterWorld = "animals";
            row.WowLine = "An unexpected animal fact.";
            row.ItemKeywords.Add(new ItemKeyword { ItemId = row.Id, KeywordId = funny.Id });
        }
        return (item, active);
    }

    private static async Task<RepoItemRetirement.Response> SuccessAsync(
        JwtHttpTestHost host, string path, RepoItemRetirement.Request request, string token)
    {
        using HttpResponseMessage response = await PostAsync(host, path, request, token);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await response.Content.ReadFromJsonAsync<RepoItemRetirement.Response>())!;
    }

    private static async Task<HttpResponseMessage> PostAsync(
        JwtHttpTestHost host, string path, RepoItemRetirement.Request body, string? token)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Post, path, token);
        request.Content = JsonContent.Create(body);
        return await host.Client.SendAsync(request);
    }

    private static async Task<string[]> ItemIdsAsync(JwtHttpTestHost host, string path, string? token)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Get, path, token);
        using HttpResponseMessage response = await host.Client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await response.Content.ReadFromJsonAsync<GetItems.Response>())!.Items.Select(item => item.Id).ToArray();
    }
}
