using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin;

/// <summary>
/// GET admin/starter-quiz and PUT admin/starter-quiz/slots/{slot} (#1083): the five starter slot collections, their
/// readiness and a preview, and the assignment of a slot.
/// </summary>
public static class AdminStarterQuiz
{
    public const string EmptyWarning = "empty";
    public const string NoneEligibleWarning = "noneEligible";
    public const string IneligibleItemsWarning = "ineligibleItems";
    public const string IgnoredMembersWarning = "ignoredMembers";
    public const string OverlapWarning = "overlap";

    public sealed record Warning(string Code, string Message);

    /// <summary>`collectionId` and `collectionName` are null for an unassigned slot.</summary>
    public sealed record SlotResponse(
        int Slot,
        Guid? CollectionId,
        string? CollectionName,
        bool IsOwnedByCaller,
        int ItemCount,
        int EligibleCount,
        List<Warning> Warnings);

    /// <summary>Exactly one of `preview` (five questions) and `failingSlot` is set.</summary>
    public sealed record Response(List<SlotResponse> Slots, List<GetItems.ItemResponse>? Preview, int? FailingSlot);

    public sealed record UpdateRequest(Guid? CollectionId);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("admin/starter-quiz", GetHandler)
                .WithTags("Admin")
                .WithSummary("Get the starter quiz slots (Admin only)")
                .WithDescription(
                    "The five slots with collection, ownership, direct and eligible question counts and warnings " +
                    "(`empty`, `noneEligible`, `ineligibleItems`, `ignoredMembers`, `overlap`), plus a preview from the " +
                    "real selector or the failing slot.")
                .RequireAuthorization("Admin")
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden);

            app.MapPut("admin/starter-quiz/slots/{slot:int}", PutHandler)
                .WithTags("Admin")
                .WithSummary("Assign or clear a starter quiz slot (Admin only)")
                .WithDescription(
                    "`{collectionId}` must be the caller's own private collection that no other slot uses and that is not " +
                    "repo-managed; `{collectionId: null}` clears the slot. Returns 400 otherwise.")
                .RequireAuthorization("Admin")
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden)
                .Produces(StatusCodes.Status409Conflict);
        }

        private static async Task<IResult> GetHandler(
            ApplicationDbContext db,
            IMemoryCache cache,
            IUserContext userContext,
            CancellationToken cancellationToken)
            => Results.Ok(await GetAsync(db, cache, userContext, cancellationToken));

        private static async Task<IResult> PutHandler(
            int slot,
            UpdateRequest request,
            ApplicationDbContext db,
            IMemoryCache cache,
            IUserContext userContext,
            CancellationToken cancellationToken)
        {
            Result<Response> result = await UpdateAsync(slot, request, db, cache, userContext, cancellationToken);
            return result.Match(Results.Ok, _ => CustomResults.Problem(result));
        }
    }

    public static async Task<Response> GetAsync(
        ApplicationDbContext db,
        IMemoryCache cache,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        List<StarterSlot> assigned = await db.StarterSlots.AsNoTracking().ToListAsync(cancellationToken);
        List<Guid> collectionIds = assigned.Select(s => s.CollectionId).ToList();

        Dictionary<Guid, Collection> collections = await db.Collections.AsNoTracking()
            .Where(c => collectionIds.Contains(c.Id))
            .ToDictionaryAsync(c => c.Id, cancellationToken);
        Dictionary<Guid, int> itemCounts = (await db.CollectionItems.AsNoTracking()
                .Where(ci => collectionIds.Contains(ci.CollectionId))
                .Select(ci => new { ci.CollectionId, ci.ItemId })
                .ToListAsync(cancellationToken))
            .GroupBy(ci => ci.CollectionId)
            .ToDictionary(g => g.Key, g => g.Select(ci => ci.ItemId).Distinct().Count());
        HashSet<Guid> withOtherMembers =
        [
            .. await db.CollectionCollectionMembers.AsNoTracking()
                .Where(m => collectionIds.Contains(m.ParentId))
                .Select(m => m.ParentId)
                .ToListAsync(cancellationToken),
            .. await db.CollectionKeywordMembers.AsNoTracking()
                .Where(m => collectionIds.Contains(m.ParentId))
                .Select(m => m.ParentId)
                .ToListAsync(cancellationToken),
        ];

        List<List<StarterSelector.Candidate>> candidates =
            await StarterQuizSource.LoadCandidatesAsync(db, cache, cancellationToken);

        List<SlotResponse> slots = [];
        for (int number = 1; number <= StarterSlot.Count; number++)
        {
            StarterSlot? row = assigned.FirstOrDefault(s => s.Slot == number);
            if (row is null || !collections.TryGetValue(row.CollectionId, out Collection? collection))
            {
                slots.Add(new SlotResponse(number, null, null, false, 0, 0, []));
                continue;
            }

            int itemCount = itemCounts.GetValueOrDefault(collection.Id);
            int eligibleCount = candidates[number - 1].Count;
            slots.Add(new SlotResponse(
                number,
                collection.Id,
                collection.Name,
                string.Equals(collection.CreatedBy, userContext.UserId, StringComparison.Ordinal),
                itemCount,
                eligibleCount,
                BuildWarnings(number, itemCount, eligibleCount, withOtherMembers.Contains(collection.Id), candidates)));
        }

        StarterSelector.Selection selection = StarterSelector.Select(candidates, [], Random.Shared);
        if (selection.FailedSlot is not null)
        {
            return new Response(slots, null, selection.FailedSlot);
        }

        List<GetItems.ItemResponse> preview =
            await StarterQuizSource.LoadItemsAsync(db, selection.ItemIds, cancellationToken);
        return new Response(slots, preview, null);
    }

    public static async Task<Result<Response>> UpdateAsync(
        int slot,
        UpdateRequest request,
        ApplicationDbContext db,
        IMemoryCache cache,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        if (slot is < 1 or > StarterSlot.Count)
        {
            return Invalid("Starter.InvalidSlot", $"slot must be between 1 and {StarterSlot.Count}.");
        }

        StarterSlot? row = await db.StarterSlots.FirstOrDefaultAsync(s => s.Slot == slot, cancellationToken);
        if (request.CollectionId is Guid id)
        {
            Collection? collection = await db.Collections.AsNoTracking()
                .FirstOrDefaultAsync(c => c.Id == id, cancellationToken);
            if (collection is null)
            {
                return Invalid("Starter.CollectionNotFound", "That collection does not exist.");
            }

            if (collection.IsPublic)
            {
                return Invalid("Starter.CollectionPublic", "A starter quiz collection must be private.");
            }

            if (!string.Equals(collection.CreatedBy, userContext.UserId, StringComparison.Ordinal))
            {
                return Invalid("Starter.CollectionNotOwned", "You can only assign your own collections.");
            }

            if (collection.IsRepoManaged)
            {
                return Invalid("Starter.CollectionRepoManaged", "A repo-managed collection cannot be a starter slot.");
            }

            if (await db.StarterSlots.AnyAsync(s => s.CollectionId == id && s.Slot != slot, cancellationToken))
            {
                return Invalid("Starter.CollectionInUse", "That collection already supplies another starter question.");
            }

            if (row is null)
            {
                row = new StarterSlot { Slot = slot };
                db.StarterSlots.Add(row);
            }

            row.CollectionId = id;
            row.UpdatedUtc = DateTime.UtcNow;
        }
        else if (row is not null)
        {
            db.StarterSlots.Remove(row);
        }

        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Another assignment won the race for this slot or this collection.
            return Result.Failure<Response>(Error.Conflict(
                "Starter.AssignmentConflict", "The starter quiz changed while saving. Reload and try again."));
        }

        return Result.Success(await GetAsync(db, cache, userContext, cancellationToken));
    }

    private static Result<Response> Invalid(string code, string message) =>
        Result.Failure<Response>(Error.Validation(code, message));

    private static List<Warning> BuildWarnings(
        int slot,
        int itemCount,
        int eligibleCount,
        bool hasOtherMembers,
        List<List<StarterSelector.Candidate>> candidates)
    {
        List<Warning> warnings = [];
        if (itemCount == 0)
        {
            warnings.Add(new Warning(EmptyWarning, "The collection has no questions."));
        }
        else if (eligibleCount == 0)
        {
            warnings.Add(new Warning(NoneEligibleWarning, "No question in the collection can be shown."));
        }
        else if (eligibleCount < itemCount)
        {
            warnings.Add(new Warning(IneligibleItemsWarning,
                $"{itemCount - eligibleCount} of {itemCount} questions cannot be shown (private, retired, unapproved picture, unplayable or flagged)."));
        }

        if (hasOtherMembers)
        {
            warnings.Add(new Warning(IgnoredMembersWarning, "Nested collections and topics are ignored; only questions added directly count."));
        }

        List<StarterSelector.Candidate> own = candidates[slot - 1];
        HashSet<Guid> ids = own.Select(c => c.Id).ToHashSet();
        HashSet<string> answers = own
            .Select(c => StarterSelector.NormalizeAnswer(c.CorrectAnswer))
            .ToHashSet(StarterSelector.AnswerComparer);
        List<int> overlapping = Enumerable.Range(1, StarterSlot.Count)
            .Where(other => other != slot && candidates[other - 1].Any(c =>
                ids.Contains(c.Id) || answers.Contains(StarterSelector.NormalizeAnswer(c.CorrectAnswer))))
            .ToList();
        if (overlapping.Count > 0)
        {
            warnings.Add(new Warning(OverlapWarning,
                $"Shares questions or correct answers with Starter Question {string.Join(", ", overlapping)}."));
        }

        return warnings;
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddMemoryCache();
        }
    }
}
