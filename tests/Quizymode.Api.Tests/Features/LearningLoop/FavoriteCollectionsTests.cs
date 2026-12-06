using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Features.Personalization;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.LearningLoop;

/// <summary>#1016: favorite collections cap, ordering, and visibility.</summary>
public sealed class FavoriteCollectionsTests : DatabaseTestFixture
{
    private async Task<Collection> AddCollectionAsync(string name, bool isPublic = true, string createdBy = "owner")
    {
        Collection collection = new() { Id = Guid.NewGuid(), Name = name, IsPublic = isPublic, CreatedBy = createdBy };
        DbContext.Collections.Add(collection);
        await DbContext.SaveChangesAsync();
        return collection;
    }

    private Task<Result<FavoriteCollections.FavoriteCollectionsResponse>> ReplaceAsync(string userId, params Guid[] ids) =>
        FavoriteCollections.ReplaceAsync(new FavoriteCollections.UpdateFavoriteCollectionsRequest(ids.ToList()), DbContext, userId, CancellationToken.None);

    private async Task<List<Guid>> GetAsync(string userId) =>
        (await FavoriteCollections.GetAsync(DbContext, userId, CancellationToken.None)).CollectionIds;

    [Fact]
    public void Validator_EnforcesCapOfTenUniqueNonEmptyIds()
    {
        FavoriteCollections.UpdateValidator validator = new();

        FavoriteCollections.MaxFavorites.Should().Be(10);
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest(Enumerable.Range(0, 11).Select(_ => Guid.NewGuid()).ToList())).IsValid.Should().BeFalse();
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest(Enumerable.Range(0, 10).Select(_ => Guid.NewGuid()).ToList())).IsValid.Should().BeTrue();
        Guid duplicate = Guid.NewGuid();
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest([duplicate, duplicate])).IsValid.Should().BeFalse();
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest([Guid.Empty])).IsValid.Should().BeFalse();
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest([])).IsValid.Should().BeTrue();
        validator.Validate(new FavoriteCollections.UpdateFavoriteCollectionsRequest(null!)).IsValid.Should().BeFalse();
    }

    [Fact]
    public async Task Replace_KeepsOrder_ReordersAndRemoves_AndListsArePerUser()
    {
        Collection a = await AddCollectionAsync("A");
        Collection b = await AddCollectionAsync("B");
        Collection c = await AddCollectionAsync("C");

        (await ReplaceAsync("user-a", b.Id, a.Id, c.Id)).IsSuccess.Should().BeTrue();
        (await GetAsync("user-a")).Should().Equal(b.Id, a.Id, c.Id);

        Result<FavoriteCollections.FavoriteCollectionsResponse> reordered = await ReplaceAsync("user-a", c.Id, b.Id);
        reordered.IsSuccess.Should().BeTrue();
        reordered.Value.CollectionIds.Should().Equal(c.Id, b.Id);
        (await GetAsync("user-a")).Should().Equal(c.Id, b.Id);
        (await GetAsync("user-b")).Should().BeEmpty();

        (await ReplaceAsync("user-a")).IsSuccess.Should().BeTrue();
        (await GetAsync("user-a")).Should().BeEmpty();
    }

    [Fact]
    public async Task Replace_RejectsCapDuplicatesUnknownAndPrivateNotOwned_WithoutChangingTheList()
    {
        Collection kept = await AddCollectionAsync("Kept");
        Collection foreignPrivate = await AddCollectionAsync("Secret", isPublic: false, createdBy: "someone-else");
        Collection ownPrivate = await AddCollectionAsync("Mine", isPublic: false, createdBy: "user-a");
        List<Guid> eleven = [];
        for (int i = 0; i < 11; i++) eleven.Add((await AddCollectionAsync($"C{i}")).Id);
        (await ReplaceAsync("user-a", kept.Id)).IsSuccess.Should().BeTrue();

        Result<FavoriteCollections.FavoriteCollectionsResponse>[] failures =
        [
            await ReplaceAsync("user-a", eleven.ToArray()),
            await ReplaceAsync("user-a", kept.Id, kept.Id),
            await ReplaceAsync("user-a", Guid.NewGuid()),
            await ReplaceAsync("user-a", foreignPrivate.Id),
        ];

        failures.Should().OnlyContain(result => result.IsFailure && result.Error.Type == ErrorType.Validation);
        (await GetAsync("user-a")).Should().Equal(kept.Id);
        (await ReplaceAsync("user-a", ownPrivate.Id, kept.Id)).IsSuccess.Should().BeTrue();
        (await ReplaceAsync("user-a", eleven.Take(10).ToArray())).IsSuccess.Should().BeTrue();
        (await GetAsync("user-a")).Should().Equal(eleven.Take(10));
    }

    [Fact]
    public async Task Get_HidesPrivateCollectionUntilVisibleAgain_AndDeletingTheCollectionRemovesTheRow()
    {
        Collection first = await AddCollectionAsync("First");
        Collection second = await AddCollectionAsync("Second");
        Collection third = await AddCollectionAsync("Third");
        (await ReplaceAsync("user-a", first.Id, second.Id, third.Id)).IsSuccess.Should().BeTrue();

        second.IsPublic = false;
        await DbContext.SaveChangesAsync();
        (await GetAsync("user-a")).Should().Equal(first.Id, third.Id);

        second.IsPublic = true;
        await DbContext.SaveChangesAsync();
        (await GetAsync("user-a")).Should().Equal(first.Id, second.Id, third.Id);

        DbContext.Collections.Remove(first);
        await DbContext.SaveChangesAsync();
        DbContext.ChangeTracker.Clear();
        (await GetAsync("user-a")).Should().Equal(second.Id, third.Id);
        (await DbContext.UserFavoriteCollections.CountAsync(f => f.CollectionId == first.Id)).Should().Be(0);
    }

    [Fact]
    public async Task Get_KeepsOwnersPrivateCollection_AndNextReplaceDropsHiddenRows()
    {
        Collection own = await AddCollectionAsync("Own", isPublic: false, createdBy: "user-a");
        Collection shared = await AddCollectionAsync("Shared", createdBy: "someone-else");
        (await ReplaceAsync("user-a", own.Id, shared.Id)).IsSuccess.Should().BeTrue();
        (await GetAsync("user-a")).Should().Equal(own.Id, shared.Id);

        shared.IsPublic = false;
        await DbContext.SaveChangesAsync();
        (await GetAsync("user-a")).Should().Equal(own.Id);
        (await ReplaceAsync("user-a", own.Id)).IsSuccess.Should().BeTrue();

        shared.IsPublic = true;
        await DbContext.SaveChangesAsync();
        (await GetAsync("user-a")).Should().Equal(own.Id);
    }
}
