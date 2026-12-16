using Quizymode.Api.Shared.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Featured;

public static class GetFeatured
{
    public sealed record FeaturedSetDto(
        Guid Id,
        string DisplayName,
        string CategorySlug,
        string? NavKeyword1,
        string? NavKeyword2,
        int ItemCount,
        DateTime? LastModifiedAt,
        int SortOrder);

    public sealed record FeaturedCollectionDto(
        Guid Id,
        Guid? CollectionId,
        string DisplayName,
        string? Description,
        int ItemCount,
        DateTime? LastModifiedAt,
        int SortOrder,
        bool IsStarter = false);

    /// <summary>
    /// The seeded Home sample collection "Fun Trivia Facts" (#1027), the starter fallback when no Games startup collection
    /// is set. Keep in step with HOME_SAMPLE_COLLECTION_ID in src/Quizymode.Web/src/features/home/homePageData.ts.
    /// </summary>
    internal static readonly Guid HomeSampleCollectionId = new("8f9b8c14-8d30-4d94-9b20-4c7bb7f7f511");

    public sealed record Response(
        List<FeaturedSetDto> Sets,
        List<FeaturedCollectionDto> Collections);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("featured", Handler)
                .WithTags("Featured")
                .WithSummary("Get featured sets and collections")
                .Produces<Response>(StatusCodes.Status200OK)
                .ProducesProblem(StatusCodes.Status500InternalServerError)
                .ProducesProblem(StatusCodes.Status503ServiceUnavailable);
        }

        private static async Task<IResult> Handler(
            ApplicationDbContext db,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            Result<Response> result = await HandleAsync(db, cache, cancellationToken);
            return result.Match(
                value => Results.Ok(value),
                _ => CustomResults.Problem(result));
        }
    }

    public static async Task<Result<Response>> HandleAsync(
        ApplicationDbContext db,
        IMemoryCache cache,
        CancellationToken cancellationToken)
    {
        // #1005: the response never depends on the caller, so one cached copy serves everyone.
        if (PublicReadCache.TryGet(cache, PublicReadCache.Featured, out Response cachedResponse))
        {
            return Result.Success(cachedResponse);
        }

        try
        {
            List<FeaturedItem> items = await db.FeaturedItems
                .AsNoTracking()
                .Include(f => f.Collection)
                .OrderBy(f => f.SortOrder)
                .ThenBy(f => f.DisplayName)
                .ToListAsync(cancellationToken);

            List<FeaturedItem> setItems = items.Where(f => f.Type == FeaturedItemType.Set).ToList();
            // An entry whose collection is no longer public is not listed (#1083).
            List<FeaturedItem> collectionItems = items
                .Where(f => f.Type == FeaturedItemType.Collection && f.Collection is not { IsPublic: false })
                .ToList();

            // Resolve category IDs by slug (case-insensitive name match) for sets
            List<string> categorySlugs = setItems
                .Where(f => f.CategorySlug is not null)
                .Select(f => f.CategorySlug!.ToLower())
                .Distinct()
                .ToList();

            Dictionary<string, Guid> categoryIdBySlug = await db.Categories
                .AsNoTracking()
                .Where(c => !c.IsPrivate && categorySlugs.Contains(c.Name.ToLower()))
                .ToDictionaryAsync(c => c.Name.ToLower(), c => c.Id, cancellationToken);

            // Resolve keyword IDs for set nav keywords
            List<string> allKeywordNames = setItems
                .SelectMany(f => new[] { f.NavKeyword1, f.NavKeyword2 })
                .Where(n => n is not null)
                .Select(n => n!.ToLower())
                .Distinct()
                .ToList();

            List<Keyword> matchedKeywords = await db.Keywords
                .AsNoTracking()
                .Where(k => !k.IsPrivate && allKeywordNames.Contains(k.Name.ToLower()))
                .ToListAsync(cancellationToken);

            Dictionary<string, Guid> keywordIdByName = matchedKeywords
                .GroupBy(k => k.Name.ToLower())
                .ToDictionary(g => g.Key, g => g.First().Id);

            // Build set DTOs with lastModifiedAt
            List<FeaturedSetDto> sets = [];
            foreach (FeaturedItem fi in setItems)
            {
                if (fi.CategorySlug is null) continue;

                string catKey = fi.CategorySlug.ToLower();
                if (!categoryIdBySlug.TryGetValue(catKey, out Guid categoryId))
                {
                    sets.Add(new FeaturedSetDto(fi.Id, fi.DisplayName, fi.CategorySlug, fi.NavKeyword1, fi.NavKeyword2, 0, null, fi.SortOrder));
                    continue;
                }

                IQueryable<Item> query = db.Items
                    .AsNoTracking()
                    .Where(ItemVisibility.ActiveInCatalog)
                    .Where(ItemVisibility.PublicEligible)
                    .Where(i => i.CategoryId == categoryId);

                if (fi.NavKeyword1 is not null && keywordIdByName.TryGetValue(fi.NavKeyword1.ToLower(), out Guid kw1Id))
                {
                    query = query.Where(i => i.NavigationKeywordId1 == kw1Id);
                }

                if (fi.NavKeyword2 is not null && keywordIdByName.TryGetValue(fi.NavKeyword2.ToLower(), out Guid kw2Id))
                {
                    query = query.Where(i => i.NavigationKeywordId2 == kw2Id);
                }

                var stats = await query
                    .GroupBy(_ => 1)
                    .Select(g => new { Count = g.Count(), LastMod = g.Max(i => (DateTime?)(i.UpdatedAt ?? i.CreatedAt)) })
                    .SingleOrDefaultAsync(cancellationToken); // one group (GroupBy constant), so Single is safe (#490)

                sets.Add(new FeaturedSetDto(fi.Id, fi.DisplayName, fi.CategorySlug, fi.NavKeyword1, fi.NavKeyword2, stats?.Count ?? 0, stats?.LastMod, fi.SortOrder));
            }

            // Build collection DTOs with lastModifiedAt. Counts are the lead total for an anonymous viewer, as in GET /collections/{id} (#555).
            List<Guid> featuredCollectionIds = collectionItems
                .Where(fi => fi.CollectionId is not null)
                .Select(fi => fi.CollectionId!.Value)
                .Distinct()
                .ToList();

            // #1027: the starter collection is always listed after the manual entries, unless it is already featured.
            Collection? starter = await ResolveStarterAsync(db, cache, cancellationToken);
            if (starter is not null && featuredCollectionIds.Contains(starter.Id))
            {
                starter = null;
            }

            List<Guid> countedCollectionIds = starter is null ? featuredCollectionIds : [.. featuredCollectionIds, starter.Id];
            Dictionary<Guid, CollectionCardCounts.Counts> leadCounts = countedCollectionIds.Count == 0
                ? []
                : await CollectionCardCounts.ForCollectionsAsync(db, countedCollectionIds, null, cancellationToken);

            List<FeaturedCollectionDto> collections = [];
            foreach (FeaturedItem fi in collectionItems)
            {
                if (fi.CollectionId is null)
                {
                    collections.Add(new FeaturedCollectionDto(fi.Id, null, fi.DisplayName, null, 0, null, fi.SortOrder));
                    continue;
                }

                DateTime? lastMod = await LastModifiedAsync(db, fi.CollectionId.Value, cancellationToken);

                int itemCount = leadCounts.TryGetValue(fi.CollectionId.Value, out CollectionCardCounts.Counts? counts) ? counts.ItemCount : 0;

                string displayName = fi.DisplayName.Length > 0 ? fi.DisplayName : (fi.Collection?.Name ?? string.Empty);
                string? description = fi.Collection?.Description;

                collections.Add(new FeaturedCollectionDto(fi.Id, fi.CollectionId, displayName, description, itemCount, lastMod, fi.SortOrder));
            }

            if (starter is not null)
            {
                int starterSortOrder = collectionItems.Count == 0 ? 0 : collectionItems.Max(fi => fi.SortOrder) + 1;
                int starterCount = leadCounts.TryGetValue(starter.Id, out CollectionCardCounts.Counts? starterCounts) ? starterCounts.ItemCount : 0;
                DateTime? starterLastMod = await LastModifiedAsync(db, starter.Id, cancellationToken);
                collections.Add(new FeaturedCollectionDto(
                    starter.Id, starter.Id, starter.Name, starter.Description, starterCount, starterLastMod, starterSortOrder, IsStarter: true));
            }

            Response response = new(sets, collections);
            PublicReadCache.Set(cache, PublicReadCache.Featured, response);
            return Result.Success(response);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return Result.Failure<Response>(
                RequestFailureError.FromException("Featured.GetFailed", "Failed to retrieve featured items.", ex, "featured.read"));
        }
    }

    /// <summary>
    /// The Games startup collection (#1013) when set and public, else the Home sample collection when it exists and is
    /// public, else null (#1027). The startup id may come from a cache entry written before the collection went private,
    /// so one query reads both candidates and prefers the startup collection only while it is still public.
    /// </summary>
    private static async Task<Collection?> ResolveStarterAsync(ApplicationDbContext db, IMemoryCache cache, CancellationToken cancellationToken)
    {
        GetGamesStartup.Response? gamesStartup = await GetGamesStartup.GetAsync(db, cache, cancellationToken);
        Guid startupId = gamesStartup?.CollectionId ?? HomeSampleCollectionId;
        List<Collection> candidates = await db.Collections
            .AsNoTracking()
            .Where(c => c.IsPublic && (c.Id == startupId || c.Id == HomeSampleCollectionId))
            .ToListAsync(cancellationToken);
        return candidates.FirstOrDefault(c => c.Id == startupId) ?? candidates.FirstOrDefault(c => c.Id == HomeSampleCollectionId);
    }

    /// <summary>Direct, nested and live-topic content, as the collection's roster reads it for an anonymous viewer (AC 1.16c.3).</summary>
    private static async Task<DateTime?> LastModifiedAsync(ApplicationDbContext db, Guid collectionId, CancellationToken cancellationToken)
    {
        // A collection with no child links or topics has only its own rows, so the roster reads them flat, as the roster readers do.
        bool hasStructure = await CollectionScope.HasStructureAsync(db, collectionId, cancellationToken);
        IQueryable<Guid> memberIds = CollectionScope.RosterItemIds(db, collectionId, null, hasStructure);
        return await db.Items
            .AsNoTracking()
            .Where(ItemVisibility.MediaEligible)
            // memberIds already applies the per-row private rule (#589), so no root-owner check is repeated here.
            .Where(i => memberIds.Contains(i.Id))
            .Select(i => (DateTime?)(i.UpdatedAt ?? i.CreatedAt))
            .MaxAsync(cancellationToken);
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
        }
    }
}
