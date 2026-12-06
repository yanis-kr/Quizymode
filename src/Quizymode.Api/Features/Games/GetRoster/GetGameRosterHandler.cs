using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Games.GetRoster;

/// <summary>
/// Per scope: every visible, eligible item id (same visibility, category and navigation rules as GET /items), shuffled.
/// Then a round-robin merge across scopes that skips duplicates, and one load of the chosen items.
/// Collection ids (#1018) are extra scopes after the topic scopes; one the caller cannot open is an empty scope, never an error.
/// </summary>
internal static class GetGameRosterHandler
{
    public static async Task<Result<GetGameRoster.Response>> HandleAsync(
        GetGameRoster.Request request,
        ApplicationDbContext db,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        try
        {
            int limit = request.Limit ?? GetGameRoster.DefaultLimit;
            List<Guid> collectionIds = NormalizeCollections(request.Collection);
            List<string> scopes = NormalizeScopes(request.Scope, global: collectionIds.Count == 0);
            Dictionary<Guid, string> visibleNames = await LoadVisibleCollectionNamesAsync(collectionIds, db, userContext, cancellationToken);

            List<List<Guid>> shuffled = [];
            List<int> excludedPictures = [];
            foreach (string scope in scopes)
            {
                (List<Guid> ids, int pictures) = await LoadEligibleIdsAsync(scope, limit, db, userContext, cancellationToken);
                Shuffle(ids);
                shuffled.Add(ids);
                excludedPictures.Add(pictures);
            }

            foreach (Guid collectionId in collectionIds)
            {
                (List<Guid> ids, int pictures) = visibleNames.ContainsKey(collectionId)
                    ? await LoadEligibleCollectionIdsAsync(collectionId, limit, db, userContext, cancellationToken)
                    : ([], 0);
                Shuffle(ids);
                shuffled.Add(ids);
                excludedPictures.Add(pictures);
            }

            (List<Guid> chosen, int[] returned) = MergeRoundRobin(shuffled, limit);
            List<GetItems.ItemResponse> items = await LoadItemsAsync(chosen, db, userContext, cancellationToken);

            List<GetGameRoster.ScopeResult> scopeResults = scopes
                .Select((scope, index) => new GetGameRoster.ScopeResult(
                    scope,
                    shuffled[index].Count,
                    returned[index],
                    returned[index] > 0 ? GetGameRoster.StatusOk : GetGameRoster.StatusEmpty,
                    excludedPictures[index]))
                .ToList();
            for (int c = 0; c < collectionIds.Count; c++)
            {
                int index = scopes.Count + c;
                string id = collectionIds[c].ToString();
                scopeResults.Add(new GetGameRoster.ScopeResult(
                    id,
                    shuffled[index].Count,
                    returned[index],
                    returned[index] > 0 ? GetGameRoster.StatusOk : GetGameRoster.StatusEmpty,
                    excludedPictures[index],
                    id,
                    visibleNames.GetValueOrDefault(collectionIds[c])));
            }

            return Result.Success(new GetGameRoster.Response(items, scopeResults));
        }
        catch (Exception ex)
        {
            return Result.Failure<GetGameRoster.Response>(
                Error.Problem("Games.RosterFailed", "Failed to get the game roster.", ex));
        }
    }

    /// <summary>
    /// Trims tokens and drops case-insensitive duplicates; no tokens means one global scope (empty token) unless
    /// collections were requested (<paramref name="global"/> false).
    /// </summary>
    private static List<string> NormalizeScopes(string[]? scopes, bool global)
    {
        List<string> normalized = (scopes ?? [])
            .Select(token => string.Join('/', token.Split('/').Select(segment => segment.Trim())))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        return normalized.Count == 0 && global ? [string.Empty] : normalized;
    }

    /// <summary>Parses collection ids (already validated) and drops duplicates, keeping request order.</summary>
    private static List<Guid> NormalizeCollections(string[]? collections) =>
        (collections ?? []).Select(id => Guid.Parse(id.Trim())).Distinct().ToList();

    /// <summary>
    /// Names of the requested collections the caller may open (public, or owned when signed in; AC 3.20.28).
    /// A missing, deleted or private-and-not-owned collection is absent, so its scope stays empty.
    /// </summary>
    private static async Task<Dictionary<Guid, string>> LoadVisibleCollectionNamesAsync(
        List<Guid> collectionIds,
        ApplicationDbContext db,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        if (collectionIds.Count == 0)
        {
            return [];
        }

        List<Collection> collections = await db.Collections
            .AsNoTracking()
            .Where(collection => collectionIds.Contains(collection.Id))
            .ToListAsync(cancellationToken);
        return collections
            .Where(collection => GetCollectionById.CanAccess(collection, userContext))
            .ToDictionary(collection => collection.Id, collection => collection.Name);
    }

    /// <summary>
    /// Eligible ids of one collection with the same membership and visibility rules as <c>GET /items?collectionId=</c>
    /// (direct and nested items, topic rows, per-membership private rule). An inaccessible collection yields nothing.
    /// </summary>
    private static async Task<(List<Guid> Ids, int ExcludedPictures)> LoadEligibleCollectionIdsAsync(
        Guid collectionId,
        int limit,
        ApplicationDbContext db,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        GetItems.QueryRequest queryRequest = new(null, null, null, collectionId, true, 1, limit);
        ItemQueryBuilder builder = new(db, userContext, cancellationToken);
        Result<IQueryable<Item>> built = await builder.BuildQueryAsync(queryRequest);
        return built.IsFailure ? ([], 0) : await LoadEligibleAsync(built.Value, db, cancellationToken);
    }

    private static async Task<(List<Guid> Ids, int ExcludedPictures)> LoadEligibleIdsAsync(
        string scope,
        int limit,
        ApplicationDbContext db,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        string[] segments = scope.Length == 0 ? [] : scope.Split('/');
        string? category = segments.Length > 0 ? segments[0] : null;
        List<string>? navigation = segments.Length > 1 ? segments.Skip(1).ToList() : null;

        GetItems.QueryRequest queryRequest = new(category, null, null, null, true, 1, limit, navigation);
        ItemQueryBuilder builder = new(db, userContext, cancellationToken);
        Result<IQueryable<Item>> built = await builder.BuildQueryAsync(queryRequest);
        if (built.IsFailure)
        {
            // An invalid navigation path means nothing is playable there, not a failed request.
            return ([], 0);
        }

        return await LoadEligibleAsync(built.Value, db, cancellationToken);
    }

    private static async Task<(List<Guid> Ids, int ExcludedPictures)> LoadEligibleAsync(
        IQueryable<Item> scoped,
        ApplicationDbContext db,
        CancellationToken cancellationToken)
    {
        IQueryable<Guid> eligibleIds = db.Items.FromSqlRaw(GameRosterEligibility.Sql).Select(item => item.Id);
        List<Guid> ids = await scoped
            .AsNoTracking()
            .Where(item => eligibleIds.Contains(item.Id))
            .Select(item => item.Id)
            .ToListAsync(cancellationToken);

        // Picture questions the caller can see in this scope that no game can use (#403); same visibility and scope filter as above.
        int excludedPictures = await scoped
            .AsNoTracking()
            .Where(item => item.QuestionImageKey != null && !eligibleIds.Contains(item.Id))
            .CountAsync(cancellationToken);

        return (ids, excludedPictures);
    }

    private static void Shuffle(List<Guid> ids)
    {
        for (int i = ids.Count - 1; i > 0; i--)
        {
            int j = Random.Shared.Next(i + 1);
            (ids[i], ids[j]) = (ids[j], ids[i]);
        }
    }

    private static (List<Guid> Chosen, int[] Returned) MergeRoundRobin(List<List<Guid>> shuffled, int limit)
    {
        List<Guid> chosen = [];
        HashSet<Guid> seen = [];
        int[] returned = new int[shuffled.Count];
        int[] next = new int[shuffled.Count];

        bool progressed = true;
        while (chosen.Count < limit && progressed)
        {
            progressed = false;
            for (int s = 0; s < shuffled.Count && chosen.Count < limit; s++)
            {
                while (next[s] < shuffled[s].Count)
                {
                    Guid id = shuffled[s][next[s]++];
                    if (!seen.Add(id))
                    {
                        continue;
                    }

                    chosen.Add(id);
                    returned[s]++;
                    progressed = true;
                    break;
                }
            }
        }

        return (chosen, returned);
    }

    private static async Task<List<GetItems.ItemResponse>> LoadItemsAsync(
        List<Guid> ids,
        ApplicationDbContext db,
        IUserContext userContext,
        CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        List<Item> items = await db.Items
            .AsNoTracking()
            .Where(i => ids.Contains(i.Id))
            .Include(i => i.ItemKeywords)
                .ThenInclude(ik => ik.Keyword)
            .Include(i => i.Category)
            .AsSplitQuery()
            .ToListAsync(cancellationToken);

        Dictionary<Guid, int> order = ids.Select((id, index) => (id, index)).ToDictionary(x => x.id, x => x.index);
        ItemResponseMapper mapper = new(userContext);
        return items
            .OrderBy(i => order[i.Id])
            .Select(i => mapper.MapToResponse(i, []))
            .ToList();
    }
}
