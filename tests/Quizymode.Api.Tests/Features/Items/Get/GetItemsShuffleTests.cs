using System.Net;
using FluentAssertions;
using Moq;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using GetItemsHandler = Quizymode.Api.Features.Items.Get.GetItemsHandler;

namespace Quizymode.Api.Tests.Features.Items.Get;

/// <summary>
/// #996 (AC 3.5.22): the seeded shuffle of GET /items on SQLite, which runs the in-memory fallback with the same
/// md5 key the PostgreSQL query uses (see ItemShufflePostgresTests for the SQL path), and the seed validation over HTTP.
/// </summary>
public sealed class GetItemsShuffleTests : ItemTestFixture
{
    private readonly Mock<IUserContext> _userContextMock;

    public GetItemsShuffleTests()
    {
        _userContextMock = CreateUserContextMock("test");
    }

    private async Task<List<Item>> SeedItemsAsync(int count, string category = "geography")
    {
        List<Item> items = [];
        for (int i = 1; i <= count; i++)
        {
            items.Add(await CreateItemWithCategoryAsync(category, $"Q{i}", $"A{i}", new List<string>(), "", isPrivate: false, createdBy: "test"));
        }

        return items;
    }

    private async Task<GetItems.Response> GetAsync(string? seed, int page = 1, int pageSize = 5, bool? isRandom = null, string? category = null)
    {
        GetItems.QueryRequest request = new(category, null, null, null, isRandom, page, pageSize, ShuffleSeed: seed);
        Result<GetItems.Response> result = await GetItemsHandler.HandleAsync(request, DbContext, _userContextMock.Object, CancellationToken.None);
        result.IsSuccess.Should().BeTrue();
        return result.Value;
    }

    private async Task<List<string>> AllPagesAsync(string? seed, int pageSize, string? category = null)
    {
        List<string> ids = [];
        for (int page = 1; ; page++)
        {
            GetItems.Response response = await GetAsync(seed, page, pageSize, category: category);
            ids.AddRange(response.Items.Select(i => i.Id));
            if (page >= response.TotalPages)
            {
                return ids;
            }
        }
    }

    [Fact]
    public async Task AC_3_5_22_SameSeed_ReturnsSameOrder_AndWalksEveryItemExactlyOnce()
    {
        List<Item> items = await SeedItemsAsync(12);

        List<string> first = await AllPagesAsync("abc123", 5);
        List<string> second = await AllPagesAsync("abc123", 5);

        first.Should().Equal(second);
        first.Should().OnlyHaveUniqueItems().And.BeEquivalentTo(items.Select(i => i.Id.ToString()));
    }

    [Fact]
    public async Task AC_3_5_22_OrderIsTheMd5KeyOfSeedAndId()
    {
        List<Item> items = await SeedItemsAsync(8);

        List<string> expected = items
            .OrderBy(i => ShuffleSeed.SortKey("Seed42xy", i.Id), StringComparer.Ordinal)
            .Select(i => i.Id.ToString())
            .ToList();

        (await AllPagesAsync("Seed42xy", 3)).Should().Equal(expected);
    }

    [Fact]
    public async Task AC_3_5_22_DifferentSeeds_GiveDifferentOrders()
    {
        await SeedItemsAsync(15);

        List<string> one = await AllPagesAsync("seedone1", 15);
        List<string> two = await AllPagesAsync("seedtwo2", 15);

        one.Should().BeEquivalentTo(two);
        one.Should().NotEqual(two);
    }

    [Fact]
    public async Task AC_3_5_22_NoSeed_KeepsCreationOrder()
    {
        List<Item> items = await SeedItemsAsync(6);
        List<string> expected = items.OrderBy(i => i.CreatedAt).ThenBy(i => i.Id).Select(i => i.Id.ToString()).ToList();

        (await AllPagesAsync(null, 6)).Should().Equal(expected);
    }

    [Fact]
    public async Task AC_3_5_22_CategoryFilterStillApplies()
    {
        List<Item> geography = await SeedItemsAsync(4, "geography");
        await SeedItemsAsync(3, "history");

        List<string> ids = await AllPagesAsync("catseed1", 2, category: "geography");

        ids.Should().BeEquivalentTo(geography.Select(i => i.Id.ToString()));
    }

    [Fact]
    public async Task AC_3_5_22_PrivateItemsOfOthersStayHidden()
    {
        List<Item> visible = await SeedItemsAsync(3);
        Item hidden = await CreateItemWithCategoryAsync("geography", "Secret", "S", new List<string>(), "", isPrivate: true, createdBy: "someone-else");

        List<string> ids = await AllPagesAsync("privseed", 10);

        ids.Should().BeEquivalentTo(visible.Select(i => i.Id.ToString())).And.NotContain(hidden.Id.ToString());
    }

    [Fact]
    public async Task AC_3_5_22_IsRandomWinsOverSeed()
    {
        await SeedItemsAsync(10);

        // The seeded path pages (page 3 of 5-item pages is empty); the random path ignores paging.
        (await GetAsync("abc123", page: 3, pageSize: 5)).Items.Should().BeEmpty();
        (await GetAsync("abc123", page: 3, pageSize: 5, isRandom: true)).Items.Should().HaveCount(5);
    }

    [Theory]
    [InlineData("abc123", true)]
    [InlineData("ABCdef", true)]
    [InlineData("a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6", true)]
    [InlineData("abc12", false)]
    [InlineData("a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q", false)]
    [InlineData("abc-123", false)]
    [InlineData("abc 123", false)]
    [InlineData("abcdéf", false)]
    public void AC_3_5_22_SeedPattern(string seed, bool valid)
    {
        ShuffleSeed.IsValid(seed).Should().Be(valid);
    }

    [Theory]
    [InlineData("/items?shuffleSeed=abc", HttpStatusCode.BadRequest)]
    [InlineData("/items?shuffleSeed=abc-1234", HttpStatusCode.BadRequest)]
    [InlineData("/items?shuffleSeed=a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q", HttpStatusCode.BadRequest)]
    [InlineData("/items?shuffleSeed=", HttpStatusCode.OK)]
    [InlineData("/items?shuffleSeed=abc123", HttpStatusCode.OK)]
    [InlineData("/items?shuffleSeed=abc&isRandom=true", HttpStatusCode.BadRequest)]
    public async Task AC_3_5_22_MalformedSeedReturns400OverHttp(string path, HttpStatusCode expected)
    {
        await SeedItemsAsync(2);
        await using JwtHttpTestHost host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            _ => { },
            app => new GetItems.Endpoint().MapEndpoint(app));

        using HttpResponseMessage response = await host.Client.GetAsync(path);

        response.StatusCode.Should().Be(expected);
    }
}
