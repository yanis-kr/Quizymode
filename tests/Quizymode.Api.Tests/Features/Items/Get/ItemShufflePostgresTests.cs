using FluentAssertions;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Items.Get;

/// <summary>
/// #996 (AC 3.5.22): the seeded shuffle of GET /items through the Npgsql provider, where the order is
/// <c>md5(seed || "Id"::text) COLLATE "C", "Id"</c> before Skip/Take. Each test seeds its own category so the
/// shared container never cross-contaminates results. Requires Docker (see tests README).
/// </summary>
[Trait("Category", "Postgres")]
public sealed class ItemShufflePostgresTests(PostgresContainerFixture fixture) : IClassFixture<PostgresContainerFixture>
{
    private void RequireDatabase() => Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);

    private async Task<(Category Category, List<Item> Items)> SeedCategoryAsync(int count, string createdBy = "seed")
    {
        await using ApplicationDbContext db = fixture.CreateDbContext();
        Category category = VisibilitySeed.AddCategory(db);
        DateTime start = DateTime.UtcNow.AddHours(-1);
        List<Item> items = [];
        for (int i = 0; i < count; i++)
        {
            Item item = VisibilitySeed.AddItem(db, category, createdBy, false);
            item.CreatedAt = start.AddSeconds(i);
            items.Add(item);
        }

        await db.SaveChangesAsync();
        return (category, items);
    }

    private async Task<Result<GetItems.Response>> GetAsync(
        string category,
        string? seed,
        int page,
        int pageSize,
        bool? isRandom = null,
        List<string>? keywords = null,
        IUserContext? user = null)
    {
        await using ApplicationDbContext db = fixture.CreateDbContext();
        GetItems.QueryRequest request = new(category, null, keywords, null, isRandom, page, pageSize, ShuffleSeed: seed);
        return await GetItemsHandler.HandleAsync(request, db, user ?? FakeUserContext.Anonymous, CancellationToken.None);
    }

    private async Task<List<Guid>> AllPagesAsync(string category, string? seed, int pageSize, List<string>? keywords = null, IUserContext? user = null)
    {
        List<Guid> ids = [];
        for (int page = 1; ; page++)
        {
            Result<GetItems.Response> result = await GetAsync(category, seed, page, pageSize, keywords: keywords, user: user);
            result.IsSuccess.Should().BeTrue(result.Error?.Description);
            ids.AddRange(result.Value.Items.Select(i => Guid.Parse(i.Id)));
            if (page >= result.Value.TotalPages)
            {
                return ids;
            }
        }
    }

    [SkippableFact]
    public async Task AC_3_5_22_SameSeed_SameIdsPerPage_AndEveryItemExactlyOnce()
    {
        RequireDatabase();
        (Category category, List<Item> items) = await SeedCategoryAsync(23);

        List<Guid> first = await AllPagesAsync(category.Name, "abc123XYZ", 5);
        List<Guid> second = await AllPagesAsync(category.Name, "abc123XYZ", 5);

        first.Should().Equal(second);
        first.Should().HaveCount(23).And.OnlyHaveUniqueItems().And.BeEquivalentTo(items.Select(i => i.Id));
        first.Should().NotEqual(items.Select(i => i.Id), "a seed must change the creation order");
    }

    [SkippableFact]
    public async Task AC_3_5_22_SqlOrderMatchesTheInMemoryKey()
    {
        RequireDatabase();
        (Category category, List<Item> items) = await SeedCategoryAsync(12);
        List<Guid> expected = items
            .OrderBy(i => ShuffleSeed.SortKey("Parity42", i.Id), StringComparer.Ordinal)
            .Select(i => i.Id)
            .ToList();

        (await AllPagesAsync(category.Name, "Parity42", 4)).Should().Equal(expected);
    }

    [SkippableFact]
    public async Task AC_3_5_22_DifferentSeeds_GiveDifferentOrders()
    {
        RequireDatabase();
        (Category category, _) = await SeedCategoryAsync(20);

        List<Guid> one = await AllPagesAsync(category.Name, "seedOne1", 20);
        List<Guid> two = await AllPagesAsync(category.Name, "seedTwo2", 20);

        one.Should().BeEquivalentTo(two);
        one.Should().NotEqual(two);
    }

    [SkippableTheory]
    [InlineData(null)]
    [InlineData("")]
    public async Task AC_3_5_22_AbsentOrEmptySeed_KeepsCreatedAtIdOrder(string? seed)
    {
        RequireDatabase();
        (Category category, List<Item> items) = await SeedCategoryAsync(7);

        // The HTTP handler turns an empty seed into null; the handler sees the same value here.
        string? effective = string.IsNullOrEmpty(seed) ? null : seed;
        (await AllPagesAsync(category.Name, effective, 3)).Should().Equal(items.OrderBy(i => i.CreatedAt).Select(i => i.Id));
    }

    [SkippableFact]
    public async Task AC_3_5_22_KeywordAndVisibilityFiltersStillApply()
    {
        RequireDatabase();
        string owner = Guid.NewGuid().ToString();
        string keywordName = $"kw{Guid.NewGuid().ToString("N")[..12]}";
        Category category;
        List<Guid> tagged = [];
        Guid untagged;
        Guid privateTagged;
        await using (ApplicationDbContext db = fixture.CreateDbContext())
        {
            category = VisibilitySeed.AddCategory(db);
            Keyword keyword = new() { Id = Guid.NewGuid(), Name = keywordName, IsPrivate = false, CreatedBy = "seed", CreatedAt = DateTime.UtcNow };
            db.Keywords.Add(keyword);
            for (int i = 0; i < 6; i++)
            {
                Item item = VisibilitySeed.AddItem(db, category, "seed", false);
                db.ItemKeywords.Add(new ItemKeyword { Id = Guid.NewGuid(), ItemId = item.Id, KeywordId = keyword.Id });
                tagged.Add(item.Id);
            }

            untagged = VisibilitySeed.AddItem(db, category, "seed", false).Id;
            Item privateItem = VisibilitySeed.AddItem(db, category, owner, true);
            db.ItemKeywords.Add(new ItemKeyword { Id = Guid.NewGuid(), ItemId = privateItem.Id, KeywordId = keyword.Id });
            privateTagged = privateItem.Id;
            await db.SaveChangesAsync();
        }

        List<Guid> anonymous = await AllPagesAsync(category.Name, "filterSeed", 4, [keywordName]);
        anonymous.Should().BeEquivalentTo(tagged).And.NotContain(untagged).And.NotContain(privateTagged);

        List<Guid> ownerView = await AllPagesAsync(category.Name, "filterSeed", 4, [keywordName], FakeUserContext.User(owner));
        ownerView.Should().BeEquivalentTo(tagged.Append(privateTagged));
    }

    [SkippableFact]
    public async Task AC_3_5_22_CategoryFilterStillApplies()
    {
        RequireDatabase();
        (Category category, List<Item> items) = await SeedCategoryAsync(5);
        (Category other, _) = await SeedCategoryAsync(5);

        List<Guid> ids = await AllPagesAsync(category.Name, "catSeed01", 2);

        ids.Should().BeEquivalentTo(items.Select(i => i.Id));
        other.Id.Should().NotBe(category.Id);
    }

    [SkippableFact]
    public async Task AC_3_5_22_IsRandomTakesPrecedenceOverSeed()
    {
        RequireDatabase();
        (Category category, _) = await SeedCategoryAsync(10);

        // The seeded path pages (page 3 of 5-item pages is empty); the random path ignores paging.
        Result<GetItems.Response> seeded = await GetAsync(category.Name, "abc123", 3, 5);
        Result<GetItems.Response> random = await GetAsync(category.Name, "abc123", 3, 5, isRandom: true);

        seeded.Value.Items.Should().BeEmpty();
        random.Value.Items.Should().HaveCount(5);
    }
}
