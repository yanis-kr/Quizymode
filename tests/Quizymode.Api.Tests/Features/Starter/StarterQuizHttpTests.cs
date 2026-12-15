using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Features.Featured;
using Quizymode.Api.Features.Home;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Features.StudyPlans;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using Plans = Quizymode.Api.Features.StudyPlans.StudyPlans;

namespace Quizymode.Api.Tests.Features.Starter;

/// <summary>
/// #1083: GET starter/questions, the admin starter quiz endpoints and the guards around slot collections, with real JWT
/// validation and the real "Admin" policy.
/// </summary>
public sealed class StarterQuizHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private static readonly string[] AdminGroups = ["Admins"];

    private readonly CapturingLoggerProvider _logs = new();
    private readonly Guid _ownerId = Guid.NewGuid();
    private readonly Guid _otherAdminId = Guid.NewGuid();
    private readonly Guid _memberId = Guid.NewGuid();
    private JwtHttpTestHost _host = null!;
    private Category _category = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddMemoryCache();
                services.AddSingleton<ILoggerProvider>(_logs);
                services.AddSingleton(TimeProvider.System);
                services.AddSingleton<ITextModerationService>(FakeTextModeration.Instance);
                services.AddScoped<IValidator<GetDailyQuestions.Request>, GetDailyQuestions.Validator>();
                services.AddScoped<IValidator<UpdateCollection.Request>, UpdateCollection.Validator>();
                services.AddScoped<IValidator<AddFeaturedItem.Request>, AddFeaturedItem.Validator>();
                services.AddScoped<IValidator<Plans.UpsertRequest>, Plans.UpsertValidator>();
                services.AddScoped<IValidator<CollectionItems.BulkAddRequest>, CollectionItems.BulkAddRequestValidator>();
                services.AddScoped<IValidator<CollectionItems.AddRequest>, CollectionItems.AddRequestValidator>();
            },
            app =>
            {
                new GetStarterQuestions.Endpoint().MapEndpoint(app);
                new GetDailyQuestions.Endpoint().MapEndpoint(app);
                new AdminStarterQuiz.Endpoint().MapEndpoint(app);
                new UpdateCollection.Endpoint().MapEndpoint(app);
                new DeleteCollection.Endpoint().MapEndpoint(app);
                new CollectionItems.Endpoint().MapEndpoint(app);
                new AddFeaturedItem.Endpoint().MapEndpoint(app);
                new GetFeatured.Endpoint().MapEndpoint(app);
                new GetCollectionById.Endpoint().MapEndpoint(app);
                new GetItems.Endpoint().MapEndpoint(app);
                new BookmarkCollection.Endpoint().MapEndpoint(app);
                new DiscoverCollections.Endpoint().MapEndpoint(app);
                new GetRecentlyAdded.Endpoint().MapEndpoint(app);
                new Plans.Endpoint().MapEndpoint(app);
            });

        DbContext.Users.AddRange(
            new User { Id = _ownerId, Subject = "owner-sub", Email = "owner@example.com", Name = "owner" },
            new User { Id = _otherAdminId, Subject = "admin-sub", Email = "admin@example.com", Name = "admin" },
            new User { Id = _memberId, Subject = "member-sub", Email = "member@example.com", Name = "member" });
        _category = new Category { Id = Guid.NewGuid(), Name = "trivia" };
        DbContext.Categories.Add(_category);
        await DbContext.SaveChangesAsync();
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private string Owner => _host.CreateToken("owner-sub", "owner@example.com", AdminGroups);

    private string OtherAdmin => _host.CreateToken("admin-sub", "admin@example.com", AdminGroups);

    private string Member => _host.CreateToken("member-sub", "member@example.com");

    private async Task<(HttpStatusCode Status, string Body, string? CacheControl)> SendAsync(
        HttpMethod method, string path, string? token = null, object? body = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, path, token);
        if (body is not null) request.Content = JsonContent.Create(body);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync(), response.Headers.CacheControl?.ToString());
    }

    private static JsonElement Json(string body) => JsonDocument.Parse(body).RootElement;

    private static List<string> Ids(JsonElement items) =>
        items.EnumerateArray().Select(i => i.GetProperty("id").GetString()!).ToList();

    private Item NewItem(string answer, bool isPrivate = false) => new()
    {
        Id = Guid.NewGuid(),
        CategoryId = _category.Id,
        Question = "Which one?",
        CorrectAnswer = answer,
        IncorrectAnswers = ["No", "Maybe"],
        FuzzySignature = "0",
        IsPrivate = isPrivate,
        CreatedBy = "seed",
        CreatedAt = DateTime.UtcNow.AddDays(-1),
    };

    private async Task<Collection> AddCollectionAsync(
        string name, IEnumerable<Item> items, Guid? ownerId = null, bool isPublic = false, bool repoManaged = false)
    {
        Collection collection = new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            CreatedBy = (ownerId ?? _ownerId).ToString(),
            IsPublic = isPublic,
            IsRepoManaged = repoManaged,
        };
        DbContext.Collections.Add(collection);
        foreach (Item item in items)
        {
            if (DbContext.Entry(item).State == EntityState.Detached) DbContext.Items.Add(item);
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collection.Id, ItemId = item.Id });
        }

        await DbContext.SaveChangesAsync();
        return collection;
    }

    /// <summary>Five private slot collections of one question each, "Answer n" in slot n.</summary>
    private async Task<(List<Collection> Collections, List<Item> Items)> SeedSlotsAsync(params int[] unassigned)
    {
        List<Collection> collections = [];
        List<Item> items = [];
        for (int slot = 1; slot <= StarterSlot.Count; slot++)
        {
            Item item = NewItem($"Answer {slot}");
            Collection collection = await AddCollectionAsync($"Secret slot {slot}", [item]);
            items.Add(item);
            collections.Add(collection);
            if (!unassigned.Contains(slot))
            {
                DbContext.StarterSlots.Add(new StarterSlot { Slot = slot, CollectionId = collection.Id, UpdatedUtc = DateTime.UtcNow });
            }
        }

        await DbContext.SaveChangesAsync();
        return (collections, items);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Questions_ReturnsOnePerSlotInOrder_WithoutCollectionData_AndNotCached(bool signedIn)
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();

        (HttpStatusCode status, string body, string? cacheControl) =
            await SendAsync(HttpMethod.Get, "/starter/questions", signedIn ? Owner : null);

        status.Should().Be(HttpStatusCode.OK, body);
        cacheControl.Should().Be("no-store");
        JsonElement root = Json(body);
        root.EnumerateObject().Select(p => p.Name).Should().Equal("items");
        Ids(root.GetProperty("items")).Should().Equal(items.Select(i => i.Id.ToString()));
        foreach (JsonElement item in root.GetProperty("items").EnumerateArray())
        {
            item.GetProperty("collections").GetArrayLength().Should().Be(0);
        }

        body.Should().NotContain("Secret slot");
        foreach (Collection collection in collections)
        {
            body.Should().NotContain(collection.Id.ToString());
        }
    }

    /// <summary>AC 18.3.4: the web app builds "Explore next" from each item's first keyword.</summary>
    [Fact]
    public async Task Questions_ListTheNavigationKeywordFirst()
    {
        (_, List<Item> items) = await SeedSlotsAsync();
        Keyword navigation = new() { Id = Guid.NewGuid(), Name = "flags", CreatedBy = "seed", CreatedAt = DateTime.UtcNow };
        Keyword tag = new() { Id = Guid.NewGuid(), Name = "tag", CreatedBy = "seed", CreatedAt = DateTime.UtcNow };
        DbContext.Keywords.AddRange(navigation, tag);
        items[0].NavigationKeywordId1 = navigation.Id;
        DbContext.ItemKeywords.AddRange(
            new ItemKeyword { Id = Guid.NewGuid(), ItemId = items[0].Id, KeywordId = tag.Id, AddedAt = DateTime.UtcNow },
            new ItemKeyword { Id = Guid.NewGuid(), ItemId = items[0].Id, KeywordId = navigation.Id, AddedAt = DateTime.UtcNow });
        await DbContext.SaveChangesAsync();

        (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Get, "/starter/questions");

        status.Should().Be(HttpStatusCode.OK, body);
        Json(body).GetProperty("items")[0].GetProperty("keywords").EnumerateArray()
            .Select(k => k.GetProperty("name").GetString())
            .Should().Equal("flags", "tag");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Questions_ListNoKeywords_WithoutAPublicNavigationKeyword(bool privateNavigation)
    {
        (_, List<Item> items) = await SeedSlotsAsync();
        Keyword tag = new() { Id = Guid.NewGuid(), Name = "tag", CreatedBy = "seed", CreatedAt = DateTime.UtcNow };
        DbContext.Keywords.Add(tag);
        DbContext.ItemKeywords.Add(new ItemKeyword { Id = Guid.NewGuid(), ItemId = items[0].Id, KeywordId = tag.Id, AddedAt = DateTime.UtcNow });
        if (privateNavigation)
        {
            Keyword hidden = new() { Id = Guid.NewGuid(), Name = "hidden-topic", IsPrivate = true, CreatedBy = "seed", CreatedAt = DateTime.UtcNow };
            DbContext.Keywords.Add(hidden);
            items[0].NavigationKeywordId1 = hidden.Id;
        }

        await DbContext.SaveChangesAsync();

        (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Get, "/starter/questions");

        status.Should().Be(HttpStatusCode.OK, body);
        Json(body).GetProperty("items")[0].GetProperty("keywords").GetArrayLength().Should().Be(0);
        body.Should().NotContain("hidden-topic");
    }

    [Fact]
    public async Task Questions_PrefersUnseenItems_FromTheSeenList()
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();
        Item fresh = NewItem("Fresh");
        DbContext.Items.Add(fresh);
        DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collections[0].Id, ItemId = fresh.Id });
        await DbContext.SaveChangesAsync();

        for (int run = 0; run < 8; run++)
        {
            (_, string body, _) = await SendAsync(HttpMethod.Get, $"/starter/questions?seen=junk,{items[0].Id}");

            Ids(Json(body).GetProperty("items"))[0].Should().Be(fresh.Id.ToString());
        }
    }

    private static string Encoded(params Guid[] ids) => DailyQuestionHistory.Encode(ids);

    [Theory]
    [InlineData("")]
    [InlineData("?seen=&answered=")]
    [InlineData("?seen=AAAAAA")]
    [InlineData("?answered=AAAAAA")]
    [InlineData("?seen=AAAAAA&answered=_____w")]
    public async Task DailyQuestions_ReturnFiveQuestionsInSlotOrder_ForAnyCombinationOfHistories(string query)
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();

        (HttpStatusCode status, string body, string? cacheControl) =
            await SendAsync(HttpMethod.Get, "/daily-questions" + query);

        status.Should().Be(HttpStatusCode.OK, body);
        cacheControl.Should().Be("no-store");
        Ids(Json(body).GetProperty("items")).Should().Equal(items.Select(i => i.Id.ToString()));
        foreach (Collection collection in collections)
        {
            body.Should().NotContain(collection.Id.ToString());
        }

        body.Should().NotContain("Secret slot");
    }

    [Fact]
    public async Task DailyQuestions_OverlappingListsAndAnInvalidToken_StillReturnFiveAsAnonymous()
    {
        (_, List<Item> items) = await SeedSlotsAsync();
        string both = Encoded(items[0].Id, items[1].Id);

        (HttpStatusCode status, string body, _) = await SendAsync(
            HttpMethod.Get, $"/daily-questions?seen={both}&answered={both}", "not-a-token");

        status.Should().Be(HttpStatusCode.OK, body);
        Ids(Json(body).GetProperty("items")).Should().HaveCount(5);
    }

    [Fact]
    public async Task DailyQuestions_PreferFreshQuestions_ThenSeenThenAnswered()
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();
        Item fresh = NewItem("Fresh");
        Item seenOnly = NewItem("Seen only");
        DbContext.Items.AddRange(fresh, seenOnly);
        foreach (Item item in new[] { fresh, seenOnly })
        {
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collections[0].Id, ItemId = item.Id });
        }

        await DbContext.SaveChangesAsync();

        for (int run = 0; run < 6; run++)
        {
            // slot 1 holds items[0] (answered), seenOnly (seen) and fresh.
            (_, string all, _) = await SendAsync(HttpMethod.Get,
                $"/daily-questions?seen={Encoded(seenOnly.Id)}&answered={Encoded(items[0].Id)}");
            Ids(Json(all).GetProperty("items"))[0].Should().Be(fresh.Id.ToString());

            (_, string noFresh, _) = await SendAsync(HttpMethod.Get,
                $"/daily-questions?seen={Encoded(seenOnly.Id, fresh.Id)}&answered={Encoded(items[0].Id)}");
            Ids(Json(noFresh).GetProperty("items"))[0].Should().Be(seenOnly.Id.ToString());

            (_, string onlyAnswered, _) = await SendAsync(HttpMethod.Get,
                $"/daily-questions?answered={Encoded(seenOnly.Id, fresh.Id, items[0].Id)}");
            Ids(Json(onlyAnswered).GetProperty("items"))[0].Should().Be(seenOnly.Id.ToString(), "answered oldest first");
        }
    }

    [Fact]
    public async Task DailyQuestions_AcceptTheLongestList_AndRejectALongerOne()
    {
        await SeedSlotsAsync();
        string longest = new('A', DailyQuestionHistory.MaxChars);

        (await SendAsync(HttpMethod.Get, $"/daily-questions?seen={longest}&answered={longest}")).Status
            .Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, $"/daily-questions?seen={longest}A")).Status
            .Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Get, $"/daily-questions?answered={longest}A")).Status
            .Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("AAAAAA==")]
    [InlineData("AAAA%20AA")]
    [InlineData("AA%2BAAA")]
    [InlineData("AA%2FAAA")]
    [InlineData("AAAAAAAA")]
    [InlineData("A")]
    public async Task DailyQuestions_TreatAMalformedValueAsEmpty(string value)
    {
        await SeedSlotsAsync();

        (await SendAsync(HttpMethod.Get, $"/daily-questions?seen={value}&answered={value}")).Status
            .Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task DailyQuestions_UnavailableSlot_Returns503()
    {
        await SeedSlotsAsync(3);

        (HttpStatusCode status, string body, string? cacheControl) = await SendAsync(HttpMethod.Get, "/daily-questions");

        status.Should().Be(HttpStatusCode.ServiceUnavailable);
        cacheControl.Should().Be("no-store");
        Json(body).GetProperty("title").GetString().Should().Be("Starter.SlotUnavailable");
    }

    /// <summary>AC6 (#1109): the old route keeps its comma-separated GUID history and logs one event without values.</summary>
    [Fact]
    public async Task StarterQuestions_With100CommaSeparatedGuids_BehavesAsBefore_AndLogsOneEventWithoutValues()
    {
        (_, List<Item> items) = await SeedSlotsAsync();
        List<Guid> seen = Enumerable.Range(0, 99).Select(_ => Guid.NewGuid()).Append(items[0].Id).ToList();
        int before = _logs.Entries.Count(e => e.Level == LogLevel.Information && e.Category.Contains("GetStarterQuestions"));

        (HttpStatusCode status, string body, _) =
            await SendAsync(HttpMethod.Get, $"/starter/questions?seen={string.Join(',', seen)}");

        status.Should().Be(HttpStatusCode.OK, body);
        Ids(Json(body).GetProperty("items")).Should().HaveCount(5);
        List<string> events = _logs.Entries
            .Where(e => e.Level == LogLevel.Information && e.Category.Contains("GetStarterQuestions"))
            .Select(e => e.Message)
            .ToList();
        events.Should().HaveCount(before + 1);
        events.Should().OnlyContain(message => !message.Contains(items[0].Id.ToString()));
    }

    [Fact]
    public async Task Questions_NeverReturnsPrivateRetiredUnapprovedUnplayableOrFlaggedItems()
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();
        Item secret = NewItem("Private", isPrivate: true);
        Item retired = NewItem("Retired");
        retired.IsRetired = true;
        Item pending = NewItem("Pending");
        pending.ImageReviewState = ItemImageReviewState.PendingReview;
        Item unplayable = NewItem("Unplayable");
        unplayable.IncorrectAnswers = [];
        Item flagged = NewItem("Flagged");
        foreach (Item item in new[] { secret, retired, pending, unplayable, flagged })
        {
            DbContext.Items.Add(item);
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collections[0].Id, ItemId = item.Id });
        }

        for (int i = 0; i < 10; i++)
        {
            DbContext.AnalyticsEvents.Add(new AnalyticsEvent
            {
                Id = Guid.NewGuid(),
                EventName = AnalyticsEventCatalog.QuestionAnswered,
                SessionId = "s" + i,
                UserId = Guid.NewGuid(),
                Path = "/",
                RunId = "r" + i,
                ItemId = flagged.Id,
                Position = 1,
                IsCorrect = false,
                OccurredUtc = DateTime.UtcNow.AddMinutes(-30)
            });
        }

        await DbContext.SaveChangesAsync();

        for (int run = 0; run < 20; run++)
        {
            (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Get, "/starter/questions", Owner);

            status.Should().Be(HttpStatusCode.OK, body);
            Ids(Json(body).GetProperty("items"))[0].Should().Be(items[0].Id.ToString());
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Questions_UnassignedOrEmptySlot_Returns503_AndLogsOnlyTheSlotNumber(bool unassigned)
    {
        (List<Collection> collections, _) = await SeedSlotsAsync(unassigned ? [3] : []);
        if (!unassigned)
        {
            DbContext.CollectionItems.RemoveRange(DbContext.CollectionItems.Where(ci => ci.CollectionId == collections[2].Id));
            await DbContext.SaveChangesAsync();
        }

        (HttpStatusCode status, string body, string? cacheControl) = await SendAsync(HttpMethod.Get, "/starter/questions");

        status.Should().Be(HttpStatusCode.ServiceUnavailable);
        cacheControl.Should().Be("no-store");
        Json(body).GetProperty("title").GetString().Should().Be("Starter.SlotUnavailable");
        Json(body).TryGetProperty("items", out _).Should().BeFalse();
        _logs.Entries.Where(e => e.Level == LogLevel.Warning && e.Category.Contains("GetStarterQuestions"))
            .Select(e => e.Message)
            .Should().Equal("Starter quiz slot 3 has no eligible question");
    }

    [Fact]
    public async Task Questions_FollowMembershipEditsWithoutRestart()
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();
        Item added = NewItem("Added");
        DbContext.Items.Add(added);
        await DbContext.SaveChangesAsync();
        await SendAsync(HttpMethod.Get, "/starter/questions");

        (await SendAsync(HttpMethod.Post, $"/collections/{collections[0].Id}/items", Owner, new { itemId = added.Id }))
            .Status.Should().Be(HttpStatusCode.Created);
        (await SendAsync(HttpMethod.Delete, $"/collections/{collections[0].Id}/items/{items[0].Id}", Owner))
            .Status.Should().Be(HttpStatusCode.NoContent);

        (_, string body, _) = await SendAsync(HttpMethod.Get, "/starter/questions");
        Ids(Json(body).GetProperty("items"))[0].Should().Be(added.Id.ToString());
    }

    [Fact]
    public async Task AdminRoutes_Return401ForAnonymous_And403ForNonAdmin()
    {
        object body = new { collectionId = (Guid?)null };

        (await SendAsync(HttpMethod.Get, "/admin/starter-quiz")).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/1", null, body)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/admin/starter-quiz", Member)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/1", Member, body)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task AdminGet_ReportsSlotsCountsWarningsOwnershipAndPreview()
    {
        (List<Collection> collections, List<Item> items) = await SeedSlotsAsync();
        Item secret = NewItem("Private", isPrivate: true);
        Item duplicate = NewItem(" answer 2 ");
        DbContext.Items.AddRange(secret, duplicate);
        foreach (Item item in new[] { secret, duplicate })
        {
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collections[0].Id, ItemId = item.Id });
        }

        // So the preview succeeds even when slot 1 picks the duplicated answer.
        Item spare = NewItem("Spare");
        DbContext.Items.Add(spare);
        DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collections[1].Id, ItemId = spare.Id });

        Collection child = await AddCollectionAsync("child", []);
        DbContext.CollectionCollectionMembers.Add(new CollectionCollectionMember { Id = Guid.NewGuid(), ParentId = collections[0].Id, ChildId = child.Id });
        await DbContext.SaveChangesAsync();

        (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Get, "/admin/starter-quiz", Owner);

        status.Should().Be(HttpStatusCode.OK, body);
        List<JsonElement> slots = Json(body).GetProperty("slots").EnumerateArray().ToList();
        slots.Select(s => s.GetProperty("slot").GetInt32()).Should().Equal(1, 2, 3, 4, 5);
        slots[0].GetProperty("collectionId").GetGuid().Should().Be(collections[0].Id);
        slots[0].GetProperty("collectionName").GetString().Should().Be("Secret slot 1");
        slots[0].GetProperty("isOwnedByCaller").GetBoolean().Should().BeTrue();
        slots[0].GetProperty("itemCount").GetInt32().Should().Be(3);
        slots[0].GetProperty("eligibleCount").GetInt32().Should().Be(2);
        WarningCodes(slots[0]).Should().Equal("ineligibleItems", "ignoredMembers", "overlap");
        WarningCodes(slots[1]).Should().Equal("overlap");
        WarningCodes(slots[2]).Should().BeEmpty();
        Json(body).GetProperty("preview").GetArrayLength().Should().Be(5);
        Json(body).GetProperty("failingSlot").ValueKind.Should().Be(JsonValueKind.Null);

        (_, string otherBody, _) = await SendAsync(HttpMethod.Get, "/admin/starter-quiz", OtherAdmin);
        Json(otherBody).GetProperty("slots")[0].GetProperty("isOwnedByCaller").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task AdminGet_UnassignedAndEmptySlots_ReportTheFailingSlotInsteadOfAPreview()
    {
        (List<Collection> collections, _) = await SeedSlotsAsync(2);
        DbContext.CollectionItems.RemoveRange(DbContext.CollectionItems.Where(ci => ci.CollectionId == collections[3].Id));
        await DbContext.SaveChangesAsync();

        (_, string body, _) = await SendAsync(HttpMethod.Get, "/admin/starter-quiz", Owner);

        JsonElement root = Json(body);
        root.GetProperty("failingSlot").GetInt32().Should().Be(2);
        root.GetProperty("preview").ValueKind.Should().Be(JsonValueKind.Null);
        root.GetProperty("slots")[1].GetProperty("collectionId").ValueKind.Should().Be(JsonValueKind.Null);
        WarningCodes(root.GetProperty("slots")[1]).Should().BeEmpty();
        WarningCodes(root.GetProperty("slots")[3]).Should().Equal("empty");
    }

    private static List<string> WarningCodes(JsonElement slot) =>
        slot.GetProperty("warnings").EnumerateArray().Select(w => w.GetProperty("code").GetString()!).ToList();

    [Fact]
    public async Task AdminPut_AssignsReassignsAndClears()
    {
        (List<Collection> collections, _) = await SeedSlotsAsync(1);

        (HttpStatusCode status, string body, _) = await SendAsync(
            HttpMethod.Put, "/admin/starter-quiz/slots/1", Owner, new { collectionId = collections[0].Id });
        status.Should().Be(HttpStatusCode.OK, body);
        Json(body).GetProperty("slots")[0].GetProperty("collectionId").GetGuid().Should().Be(collections[0].Id);

        Collection replacement = await AddCollectionAsync("replacement", [NewItem("Other")]);
        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/1", Owner, new { collectionId = replacement.Id }))
            .Status.Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/1", Owner, new { collectionId = replacement.Id }))
            .Status.Should().Be(HttpStatusCode.OK);

        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/1", Owner, new { collectionId = (Guid?)null }))
            .Status.Should().Be(HttpStatusCode.OK);
        await using ApplicationDbContext db = CreateDbContext();
        (await db.StarterSlots.Select(s => s.Slot).ToListAsync()).Should().BeEquivalentTo([2, 3, 4, 5]);
    }

    [Fact]
    public async Task AdminPut_RejectsPublicRepoManagedUnownedUsedMissingCollectionsAndBadSlots()
    {
        (List<Collection> collections, _) = await SeedSlotsAsync(1);
        Collection isPublic = await AddCollectionAsync("public", [], isPublic: true);
        Collection repo = await AddCollectionAsync("repo", [], repoManaged: true);
        Collection unowned = await AddCollectionAsync("unowned", [], ownerId: _memberId);

        foreach ((Guid id, string title) in new[]
        {
            (isPublic.Id, "Starter.CollectionPublic"),
            (repo.Id, "Starter.CollectionRepoManaged"),
            (unowned.Id, "Starter.CollectionNotOwned"),
            (collections[1].Id, "Starter.CollectionInUse"),
            (Guid.NewGuid(), "Starter.CollectionNotFound"),
        })
        {
            (HttpStatusCode status, string body, _) = await SendAsync(
                HttpMethod.Put, "/admin/starter-quiz/slots/1", Owner, new { collectionId = id });

            status.Should().Be(HttpStatusCode.BadRequest, title);
            Json(body).GetProperty("title").GetString().Should().Be(title);
        }

        (await SendAsync(HttpMethod.Put, "/admin/starter-quiz/slots/6", Owner, new { collectionId = collections[0].Id }))
            .Status.Should().Be(HttpStatusCode.BadRequest);
        await using ApplicationDbContext db = CreateDbContext();
        (await db.StarterSlots.CountAsync()).Should().Be(4);
    }

    [Fact]
    public async Task SlotCollection_CannotBeDeletedOrPublished()
    {
        (List<Collection> collections, _) = await SeedSlotsAsync();
        string path = $"/collections/{collections[0].Id}";

        (await SendAsync(HttpMethod.Delete, path, Owner)).Status.Should().Be(HttpStatusCode.Conflict);
        (await SendAsync(HttpMethod.Put, path, Owner, new { isPublic = true })).Status.Should().Be(HttpStatusCode.Conflict);
        (await SendAsync(HttpMethod.Put, path, Owner, new { name = "Renamed", isPublic = false })).Status
            .Should().Be(HttpStatusCode.OK);
        // A non-owner learns nothing about the slot.
        (await SendAsync(HttpMethod.Delete, path, Member)).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Put, path, Member, new { isPublic = true })).Status.Should().Be(HttpStatusCode.NotFound);

        await using ApplicationDbContext db = CreateDbContext();
        (await db.Collections.SingleAsync(c => c.Id == collections[0].Id)).IsPublic.Should().BeFalse();
    }

    [Theory]
    [InlineData("anonymous")]
    [InlineData("member")]
    public async Task SlotCollection_IsInvisibleToOthers(string caller)
    {
        (List<Collection> collections, _) = await SeedSlotsAsync();
        Guid id = collections[0].Id;
        string? token = caller == "member" ? Member : null;

        (await SendAsync(HttpMethod.Get, $"/collections/{id}", token)).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Get, $"/items?collectionId={id}", token)).Status.Should().Be(HttpStatusCode.NotFound);
        if (token is not null)
        {
            (await SendAsync(HttpMethod.Post, $"/collections/{id}/bookmark", token)).Status.Should().Be(HttpStatusCode.NotFound);
            (await SendAsync(HttpMethod.Put, $"/study-plans/{id}", token, new { testDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7)) }))
                .Status.Should().Be(HttpStatusCode.NotFound);
        }

        foreach (string path in new[] { "/collections/discover", "/featured", "/home/recently-added" })
        {
            (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Get, path, token);
            status.Should().Be(HttpStatusCode.OK, $"{path}: {body}");
            body.Should().NotContain("Secret slot");
        }
    }

    [Fact]
    public async Task Featuring_APrivateCollection_Returns400()
    {
        Collection secret = await AddCollectionAsync("private", []);

        (HttpStatusCode status, string body, _) = await SendAsync(HttpMethod.Post, "/admin/featured", Owner,
            new { type = "Collection", displayName = "x", collectionId = secret.Id });

        status.Should().Be(HttpStatusCode.BadRequest);
        body.Should().Contain("Featured.CollectionNotPublic");
        (await DbContext.FeaturedItems.AnyAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task Featured_DropsACollectionThatBecamePrivate_AtOnce()
    {
        Collection shown = await AddCollectionAsync("Was public", [], isPublic: true);
        (await SendAsync(HttpMethod.Post, "/admin/featured", Owner,
            new { type = "Collection", displayName = "Was public", collectionId = shown.Id }))
            .Status.Should().Be(HttpStatusCode.Created);
        (_, string before, _) = await SendAsync(HttpMethod.Get, "/featured");
        before.Should().Contain(shown.Id.ToString());

        (await SendAsync(HttpMethod.Put, $"/collections/{shown.Id}", Owner, new { isPublic = false }))
            .Status.Should().Be(HttpStatusCode.OK);

        (_, string after, _) = await SendAsync(HttpMethod.Get, "/featured");
        after.Should().NotContain(shown.Id.ToString()).And.NotContain("Was public");
    }
}
