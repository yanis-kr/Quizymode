using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Services;

/// <summary>
/// #1083: the Development-only starter quiz slots, from <c>starter-slots.json</c> in the seed root. Only unassigned
/// slots are filled, so a developer's own assignment is kept and a second start changes nothing. Production slots are
/// set up through the admin API.
/// </summary>
internal static class StarterSlotBootstrap
{
    internal const string FileName = "starter-slots.json";
    private const string SeederUserId = "seeder";

    internal sealed record Fixture(List<FixtureSlot> Slots);

    internal sealed record FixtureSlot(int Slot, string Name, List<Guid> ItemIds);

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    public static async Task EnsureAsync(
        ApplicationDbContext db, string seedRoot, ILogger logger, CancellationToken cancellationToken)
    {
        string path = Path.Combine(seedRoot, FileName);
        if (!File.Exists(path))
        {
            return;
        }

        Fixture? fixture = JsonSerializer.Deserialize<Fixture>(
            await File.ReadAllTextAsync(path, cancellationToken), JsonOptions);
        if (fixture?.Slots is null)
        {
            logger.LogWarning("Starter slot file {FileName} has no slots.", FileName);
            return;
        }

        List<StarterSlot> assigned = await db.StarterSlots.AsNoTracking().ToListAsync(cancellationToken);
        HashSet<int> taken = assigned.Select(s => s.Slot).ToHashSet();
        HashSet<Guid> used = assigned.Select(s => s.CollectionId).ToHashSet();
        int created = 0;
        foreach (FixtureSlot slot in fixture.Slots.OrderBy(s => s.Slot))
        {
            if (slot.Slot is < 1 or > StarterSlot.Count || !taken.Add(slot.Slot))
            {
                continue;
            }

            // A cleared slot gets its earlier dev collection back, with whatever it holds now.
            Collection? collection = (await db.Collections
                    .Where(c => c.CreatedBy == SeederUserId && !c.IsPublic && !c.IsRepoManaged && c.Name == slot.Name)
                    .ToListAsync(cancellationToken))
                .FirstOrDefault(c => !used.Contains(c.Id));
            if (collection is null)
            {
                collection = new Collection
                {
                    Id = Guid.NewGuid(),
                    Name = slot.Name,
                    CreatedBy = SeederUserId,
                    CreatedAt = DateTime.UtcNow,
                    IsPublic = false,
                    IsDiscoverable = false
                };
                db.Collections.Add(collection);

                List<Guid> itemIds = await db.Items
                    .Where(i => slot.ItemIds.Contains(i.Id))
                    .Select(i => i.Id)
                    .ToListAsync(cancellationToken);
                db.CollectionItems.AddRange(itemIds.Select(itemId => new CollectionItem
                {
                    Id = Guid.NewGuid(),
                    CollectionId = collection.Id,
                    ItemId = itemId,
                    AddedAt = DateTime.UtcNow
                }));
            }

            used.Add(collection.Id);
            db.StarterSlots.Add(new StarterSlot { Slot = slot.Slot, CollectionId = collection.Id, UpdatedUtc = DateTime.UtcNow });
            created++;
        }

        if (created > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
            logger.LogInformation("Assigned {Count} starter quiz slot(s) from {FileName}.", created, FileName);
        }
    }
}
