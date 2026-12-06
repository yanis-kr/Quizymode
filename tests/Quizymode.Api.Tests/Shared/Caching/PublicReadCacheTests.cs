using FluentAssertions;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Internal;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Categories;
using Quizymode.Api.Features.Featured;
using Quizymode.Api.Features.Taxonomy;
using Microsoft.Extensions.Options;
using Quizymode.Api.Services;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Shared.Options;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Shared.Caching;

/// <summary>#1005 (AC 8.5.1 to 8.5.5): anonymous public reads are cached for 60 s and dropped by admin writes.</summary>
public sealed class PublicReadCacheTests : DatabaseTestFixture
{
    private readonly SqlCaptureInterceptor _sql;
    private readonly FakeClock _clock = new();
    private readonly MemoryCache _cache;
    private readonly ITaxonomyRegistry _taxonomyRegistry = new TaxonomyRegistry(
        new TestHostEnvironment(), Options.Create(new TaxonomyOptions()), NullLogger<TaxonomyRegistry>.Instance);

    public PublicReadCacheTests() : this(new SqlCaptureInterceptor())
    {
    }

    private PublicReadCacheTests(SqlCaptureInterceptor sql) : base([sql])
    {
        _sql = sql;
#pragma warning disable CS0618 // MemoryCacheOptions.Clock is the documented way to drive expiry in tests.
        _cache = new MemoryCache(new MemoryCacheOptions { Clock = _clock });
#pragma warning restore CS0618
    }

    private sealed class FakeClock : ISystemClock
    {
        public DateTimeOffset UtcNow { get; set; } = new(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);
    }

    private static IUserContext Anonymous()
    {
        Mock<IUserContext> context = new();
        context.Setup(c => c.IsAuthenticated).Returns(false);
        context.Setup(c => c.UserId).Returns((string?)null);
        return context.Object;
    }

    private static IUserContext SignedIn(string userId)
    {
        Mock<IUserContext> context = new();
        context.Setup(c => c.IsAuthenticated).Returns(true);
        context.Setup(c => c.UserId).Returns(userId);
        return context.Object;
    }

    private async Task<GetFeatured.Response> FeaturedAsync()
    {
        Result<GetFeatured.Response> result = await GetFeatured.HandleAsync(DbContext, _cache, CancellationToken.None);
        result.IsSuccess.Should().BeTrue();
        return result.Value;
    }

    private Task<GetTaxonomy.Response> TaxonomyAsync(IUserContext caller) =>
        GetTaxonomy.GetCachedAsync(_taxonomyRegistry, DbContext, caller, _cache, CancellationToken.None);

    private Task<Result<GetCategories.Response>> CategoriesAsync(IUserContext caller, string? search = null) =>
        GetCategories.HandleAsync(
            new GetCategories.QueryRequest(search), DbContext, caller, NullLogger<GetCategories.Endpoint>.Instance, _cache, CancellationToken.None);

    private async Task<Category> AddCategoryAsync(string name)
    {
        Category category = new() { Id = Guid.NewGuid(), Name = name, IsPrivate = false, CreatedBy = "seeder", CreatedAt = DateTime.UtcNow };
        DbContext.Categories.Add(category);
        await DbContext.SaveChangesAsync();
        return category;
    }

    private async Task<FeaturedItem> AddFeaturedSetAsync(string displayName)
    {
        FeaturedItem item = new()
        {
            Id = Guid.NewGuid(), Type = FeaturedItemType.Set, DisplayName = displayName, CategorySlug = "trivia", SortOrder = 1, CreatedBy = "admin"
        };
        DbContext.FeaturedItems.Add(item);
        await DbContext.SaveChangesAsync();
        return item;
    }

    [Fact]
    public async Task AC_8_5_3_SecondFeaturedCall_IssuesNoDatabaseCommand_AndReturnsSameBody()
    {
        await AddFeaturedSetAsync("Trivia");

        GetFeatured.Response first = await FeaturedAsync();
        _sql.Commands.Should().NotBeEmpty();
        int afterFirst = _sql.Commands.Count;

        GetFeatured.Response second = await FeaturedAsync();

        _sql.Commands.Count.Should().Be(afterFirst, "the second call is served from the cache");
        second.Should().BeSameAs(first);
    }

    [Fact]
    public async Task AC_8_5_2_SecondAnonymousTaxonomyCall_IssuesNoDatabaseCommand()
    {
        await AddCategoryAsync("trivia");

        GetTaxonomy.Response first = await TaxonomyAsync(Anonymous());
        int afterFirst = _sql.Commands.Count;
        afterFirst.Should().BeGreaterThan(0);

        GetTaxonomy.Response second = await TaxonomyAsync(Anonymous());

        _sql.Commands.Count.Should().Be(afterFirst);
        second.Should().BeSameAs(first);
    }

    [Fact]
    public async Task AC_8_5_2_SignedInTaxonomyCall_AlwaysQueries_AndNeverTouchesTheAnonymousEntry()
    {
        await AddCategoryAsync("trivia");

        await TaxonomyAsync(SignedIn("reader"));
        _cache.TryGetValue(PublicReadCache.TaxonomyAnon, out _).Should().BeFalse("a signed-in call does not write the anonymous entry");

        GetTaxonomy.Response anonymous = await TaxonomyAsync(Anonymous());
        int beforeSignedIn = _sql.Commands.Count;

        GetTaxonomy.Response signedIn = await TaxonomyAsync(SignedIn("reader"));

        _sql.Commands.Count.Should().BeGreaterThan(beforeSignedIn, "a signed-in call reads the database");
        signedIn.Should().NotBeSameAs(anonymous);
    }

    [Fact]
    public async Task AC_8_5_1_AnonymousCategories_ServedFromCache_WithoutTouchingTheDatabase()
    {
        // SQLite cannot run the PostgreSQL category query, so a success proves the database was not read.
        GetCategories.Response cached = new([new GetCategories.CategoryResponse(Guid.NewGuid(), "trivia", null, null, 3, false, null)]);
        PublicReadCache.Set(_cache, PublicReadCache.CategoriesAnon, cached);

        Result<GetCategories.Response> result = await CategoriesAsync(Anonymous());

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().BeSameAs(cached);
    }

    [Fact]
    public async Task AC_8_5_1_SearchOrSignedInCategories_BypassTheAnonymousEntry()
    {
        GetCategories.Response cached = new([]);
        PublicReadCache.Set(_cache, PublicReadCache.CategoriesAnon, cached);

        Result<GetCategories.Response> search = await CategoriesAsync(Anonymous(), "triv");
        Result<GetCategories.Response> signedIn = await CategoriesAsync(SignedIn("reader"));

        search.IsSuccess.Should().BeFalse("a search reads the database (which SQLite cannot run)");
        signedIn.IsSuccess.Should().BeFalse("a signed-in call reads the database (which SQLite cannot run)");
        _cache.Get(PublicReadCache.CategoriesAnon).Should().BeSameAs(cached, "neither call overwrites the anonymous entry");
    }

    [Fact]
    public async Task AC_8_5_5_FailedCategoriesResult_IsNotCached()
    {
        Result<GetCategories.Response> result = await CategoriesAsync(Anonymous());

        result.IsSuccess.Should().BeFalse();
        _cache.TryGetValue(PublicReadCache.CategoriesAnon, out _).Should().BeFalse();
    }

    [Fact]
    public async Task AC_8_5_5_EntriesExpireSixtySecondsAfterTheyAreWritten()
    {
        await AddFeaturedSetAsync("Trivia");
        GetFeatured.Response first = await FeaturedAsync();

        _clock.UtcNow = _clock.UtcNow.AddSeconds(59);
        (await FeaturedAsync()).Should().BeSameAs(first);

        _clock.UtcNow = _clock.UtcNow.AddSeconds(2);
        (await FeaturedAsync()).Should().NotBeSameAs(first, "the entry expired 60 s after it was written");
    }

    [Fact]
    public async Task AC_8_5_4_AdminFeaturedEdit_ShowsOnTheNextRead()
    {
        FeaturedItem item = await AddFeaturedSetAsync("Old name");
        (await FeaturedAsync()).Sets.Single().DisplayName.Should().Be("Old name");

        Result update = await UpdateFeaturedItem.HandleAsync(item.Id, new UpdateFeaturedItem.Request("New name", null), DbContext, _cache, CancellationToken.None);

        update.IsSuccess.Should().BeTrue();
        (await FeaturedAsync()).Sets.Single().DisplayName.Should().Be("New name");
    }

    [Fact]
    public async Task AC_8_5_4_AdminCategoryEdit_DropsTheAnonymousTaxonomyEntry()
    {
        Category category = await AddCategoryAsync("trivia");
        await TaxonomyAsync(Anonymous());
        await FeaturedAsync();

        Result<UpdateCategory.UpdateCategoryResponse> update = await UpdateCategory.HandleAsync(
            category.Id, new UpdateCategory.UpdateCategoryRequest("trivia", "fresh description"), DbContext, _cache, CancellationToken.None);

        update.IsSuccess.Should().BeTrue();
        _cache.TryGetValue(PublicReadCache.TaxonomyAnon, out _).Should().BeFalse();
        _cache.TryGetValue(PublicReadCache.Featured, out _).Should().BeFalse();
    }

    [Fact]
    public async Task AC_8_5_4_AdminFeaturedDeleteAndGamesStartup_DropTheFeaturedEntry()
    {
        FeaturedItem item = await AddFeaturedSetAsync("Trivia");
        await FeaturedAsync();

        (await DeleteFeaturedItem.HandleAsync(item.Id, DbContext, _cache, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await FeaturedAsync()).Sets.Should().BeEmpty();

        Result<AdminGamesStartup.Response> startup = await AdminGamesStartup.UpdateAsync(
            new AdminGamesStartup.UpdateRequest(null), DbContext, _cache, CancellationToken.None);
        startup.IsSuccess.Should().BeTrue();
        _cache.TryGetValue(PublicReadCache.Featured, out _).Should().BeFalse("the starter collection is part of GET /featured");
    }

    [Fact]
    public async Task AC_8_5_4_AdminAddFeaturedAndCategoryCreateDelete_DropTheEntries()
    {
        await FeaturedAsync();
        Result<AddFeaturedItem.Response> added = await AddFeaturedItem.HandleAsync(
            new AddFeaturedItem.Request("Set", "Trivia", "trivia", "general", null, null), DbContext, Anonymous(), _cache, CancellationToken.None);
        added.IsSuccess.Should().BeTrue();
        (await FeaturedAsync()).Sets.Should().ContainSingle(s => s.DisplayName == "Trivia");

        await TaxonomyAsync(Anonymous());
        Result<CreateCategory.CreateCategoryResponse> created = await CreateCategory.HandleAsync(
            new CreateCategory.CreateCategoryRequest("brand-new"), DbContext, "admin", _cache, CancellationToken.None);
        created.IsSuccess.Should().BeTrue();
        _cache.TryGetValue(PublicReadCache.TaxonomyAnon, out _).Should().BeFalse();

        await TaxonomyAsync(Anonymous());
        Result deleted = await DeleteCategory.HandleAsync(created.Value.Id, DbContext, _cache, CancellationToken.None);
        deleted.IsSuccess.Should().BeTrue();
        _cache.TryGetValue(PublicReadCache.TaxonomyAnon, out _).Should().BeFalse();
    }

    [Fact]
    public async Task AC_8_5_4_RejectedAdminWrite_LeavesTheCacheAlone()
    {
        await AddFeaturedSetAsync("Trivia");
        GetFeatured.Response cached = await FeaturedAsync();

        Result delete = await DeleteFeaturedItem.HandleAsync(Guid.NewGuid(), DbContext, _cache, CancellationToken.None);

        delete.IsSuccess.Should().BeFalse();
        _cache.Get(PublicReadCache.Featured).Should().BeSameAs(cached);
    }
}
