using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Starter;

/// <summary>#1083: the StarterSlots migration constraints and the slot queries on real PostgreSQL. Requires Docker.</summary>
[Trait("Category", "Postgres")]
public sealed class StarterQuizPostgresTests(PostgresContainerFixture fixture) : IClassFixture<PostgresContainerFixture>
{
    [SkippableFact]
    public async Task MigratedTable_EnforcesItsConstraints_AndTheQueriesRun()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await using ApplicationDbContext db = fixture.CreateDbContext();
        Category category = VisibilitySeed.AddCategory(db);
        Item item = VisibilitySeed.AddItem(db, category, "owner", isPrivate: false);
        Collection collection = VisibilitySeed.AddCollection(db, "owner", isPublic: false);
        db.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collection.Id, ItemId = item.Id });
        db.StarterSlots.Add(new StarterSlot { Slot = 1, CollectionId = collection.Id, UpdatedUtc = DateTime.UtcNow });
        await db.SaveChangesAsync();

        using MemoryCache cache = new(new MemoryCacheOptions());
        List<List<StarterSelector.Candidate>> candidates =
            await StarterQuizSource.LoadCandidatesAsync(db, cache, CancellationToken.None);
        candidates[0].Select(c => c.Id).Should().Equal(item.Id);
        (await StarterQuizSource.LoadItemsAsync(db, [item.Id], CancellationToken.None)).Should().ContainSingle();
        AdminStarterQuiz.Response admin = await AdminStarterQuiz.GetAsync(db, cache, FakeUserContext.Anonymous, CancellationToken.None);
        admin.Slots[0].EligibleCount.Should().Be(1);

        foreach ((int slot, Guid collectionId) in new[] { (2, collection.Id), (6, Guid.NewGuid()), (3, Guid.NewGuid()) })
        {
            await using ApplicationDbContext other = fixture.CreateDbContext();
            other.StarterSlots.Add(new StarterSlot { Slot = slot, CollectionId = collectionId, UpdatedUtc = DateTime.UtcNow });
            await other.Invoking(c => c.SaveChangesAsync()).Should().ThrowAsync<DbUpdateException>();
        }

        await using ApplicationDbContext delete = fixture.CreateDbContext();
        await delete.Invoking(c => c.Collections.Where(x => x.Id == collection.Id).ExecuteDeleteAsync())
            .Should().ThrowAsync<Exception>();
    }
}
