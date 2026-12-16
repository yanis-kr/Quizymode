using FluentAssertions;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Features.Featured;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Featured;

/// <summary>#1119: GET /featured lists only admin-featured collections. The #1027 Games starter fallback is removed (AC 10.2.4 to 10.2.6).</summary>
public sealed class GetFeaturedNoFallbackTests : ItemTestFixture
{
    private static readonly Guid HomeSampleCollectionId = new("8f9b8c14-8d30-4d94-9b20-4c7bb7f7f511");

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
    public async Task NoFeaturedCollections_ReturnsNoCollections_EvenWithGamesStartupAndHomeSample()
    {
        Collection startup = AddCollection("Games starter", isPublic: true);
        AddCollection("Fun Trivia Facts", isPublic: true, HomeSampleCollectionId);
        SetGamesStartup(startup.Id);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        response.Collections.Should().BeEmpty();
    }

    [Fact]
    public async Task ManualCollections_AreListedAloneInSortOrder()
    {
        Collection b = AddCollection("Beta", isPublic: true);
        Collection a = AddCollection("Alpha", isPublic: true);
        AddCollection("Fun Trivia Facts", isPublic: true, HomeSampleCollectionId);
        Feature(b, 2);
        Feature(a, 5);
        await DbContext.SaveChangesAsync();

        GetFeatured.Response response = await GetAsync();

        response.Collections.Select(c => c.DisplayName).Should().Equal("Beta", "Alpha");
    }
}
