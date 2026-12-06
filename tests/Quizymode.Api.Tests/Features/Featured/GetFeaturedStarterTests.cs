using FluentAssertions;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Features.Featured;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Featured;

/// <summary>#1027: GET /featured always lists the starter collection after the manually featured ones (AC 10.2.4 to 10.2.6).</summary>
public sealed class GetFeaturedStarterTests : ItemTestFixture
{
    private Collection AddCollection(string name, bool isPublic, Guid? id = null)
    {
        Collection collection = new()
        {
            Id = id ?? Guid.NewGuid(),
            Name = name,
            Description = name + " description",
            CreatedBy = "owner",
            CreatedAt = DateTime.UtcNow,
            IsPublic = isPublic
        };
        DbContext.Collections.Add(collection);
        return collection;
    }

    private void Feature(Collection collection, int sortOrder) =>
        DbContext.FeaturedItems.Add(new FeaturedItem
        {
            Id = Guid.NewGuid(),
            Type = FeaturedItemType.Collection,
            DisplayName = collection.Name,
            CollectionId = collection.Id,
            SortOrder = sortOrder,
            CreatedBy = "admin"
        });

    private void SetGamesStartup(Guid collectionId) =>
        DbContext.GamesStartupSettings.Add(new GamesStartupSettings { CollectionId = collectionId, UpdatedUtc = DateTime.UtcNow });

    private async Task<GetFeatured.Response> GetAsync()
    {
        Result<GetFeatured.Response> result = await GetFeatured.HandleAsync(DbContext, new MemoryCache(new MemoryCacheOptions()), CancellationToken.None);
        result.IsSuccess.Should().BeTrue();
        return result.Value;
    }

    [Fact]
    public async Task NoFeaturedCollections_GamesStartupSet_ReturnsItAsStarter()
    {
        Collection startup = AddCollection("Games starter", isPublic: true);
        AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        Item item = await CreateItemWithCategoryAsync("geography", "Q", "A", new List<string>(), "", isPrivate: false, createdBy: "owner");
        DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = startup.Id, ItemId = item.Id, AddedAt = DateTime.UtcNow });
        SetGamesStartup(startup.Id);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        GetFeatured.FeaturedCollectionDto card = response.Collections.Should().ContainSingle().Subject;
        card.IsStarter.Should().BeTrue();
        card.Id.Should().Be(startup.Id);
        card.CollectionId.Should().Be(startup.Id);
        card.DisplayName.Should().Be("Games starter");
        card.Description.Should().Be("Games starter description");
        card.ItemCount.Should().Be(1);
        card.LastModifiedAt.Should().NotBeNull();
        card.SortOrder.Should().Be(0);
    }

    [Fact]
    public async Task NoGamesStartup_FallsBackToPublicHomeSample()
    {
        AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        GetFeatured.FeaturedCollectionDto card = response.Collections.Should().ContainSingle().Subject;
        card.CollectionId.Should().Be(GetFeatured.HomeSampleCollectionId);
        card.IsStarter.Should().BeTrue();
    }

    [Fact]
    public async Task GamesStartupNoLongerPublic_FallsBackToHomeSample()
    {
        Collection startup = AddCollection("Now private", isPublic: false);
        AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        SetGamesStartup(startup.Id);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        response.Collections.Should().ContainSingle().Which.CollectionId.Should().Be(GetFeatured.HomeSampleCollectionId);
    }

    [Fact]
    public async Task CachedGamesStartupThatJustWentPrivate_FallsBackToHomeSample()
    {
        Collection startup = AddCollection("Games starter", isPublic: true);
        AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        SetGamesStartup(startup.Id);
        await DbContext.SaveChangesAsync();
        MemoryCache cache = new(new MemoryCacheOptions());
        (await GetGamesStartup.GetAsync(DbContext, cache, CancellationToken.None))!.CollectionId.Should().Be(startup.Id);

        startup.IsPublic = false;
        await DbContext.SaveChangesAsync();
        Result<GetFeatured.Response> result = await GetFeatured.HandleAsync(DbContext, cache, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        GetFeatured.FeaturedCollectionDto card = result.Value.Collections.Should().ContainSingle().Subject;
        card.CollectionId.Should().Be(GetFeatured.HomeSampleCollectionId);
        card.IsStarter.Should().BeTrue();
    }

    [Fact]
    public async Task NeitherStarterUsable_ReturnsNoCollections()
    {
        AddCollection("Fun Trivia Facts", isPublic: false, GetFeatured.HomeSampleCollectionId);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        response.Collections.Should().BeEmpty();
    }

    [Fact]
    public async Task ManualEntriesComeFirst_StarterFollowsWithNextSortOrder()
    {
        Collection b = AddCollection("Beta", isPublic: true);
        Collection a = AddCollection("Alpha", isPublic: true);
        AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        Feature(b, 2);
        Feature(a, 5);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        response.Collections.Select(c => c.DisplayName).Should().Equal("Beta", "Alpha", "Fun Trivia Facts");
        response.Collections.Take(2).Should().OnlyContain(c => !c.IsStarter);
        GetFeatured.FeaturedCollectionDto starter = response.Collections.Last();
        starter.IsStarter.Should().BeTrue();
        starter.SortOrder.Should().Be(6);
    }

    [Fact]
    public async Task StarterAlreadyFeatured_AppearsOnceAsManualEntry()
    {
        Collection sample = AddCollection("Fun Trivia Facts", isPublic: true, GetFeatured.HomeSampleCollectionId);
        Feature(sample, 3);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        GetFeatured.FeaturedCollectionDto card = response.Collections.Should().ContainSingle().Subject;
        card.IsStarter.Should().BeFalse();
        card.SortOrder.Should().Be(3);
    }
}
