using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Home;

/// <summary>#1078: the newest topics and public collections for the Home "Recently Added" lane.</summary>
public static class GetRecentlyAdded
{
    public const string TopicType = "topic";
    public const string CollectionType = "collection";

    internal const int PerType = 3;
    internal const int MinTopicQuestions = 10;
    internal static readonly TimeSpan SameReleaseWindow = TimeSpan.FromDays(7);

    /// <summary>How many of the newest public collections with contents are counted to find ones with visible questions.</summary>
    private const int CollectionCandidates = 30;

    public sealed record EntryDto(
        string Type,
        DateTime CreatedAt,
        int ItemCount,
        string? CategorySlug,
        string? NavKeyword1,
        string? NavKeyword2,
        Guid? CollectionId,
        string? Name,
        string? Description);

    public sealed record Response(List<EntryDto> Entries);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("home/recently-added", Handler)
                .WithTags("Home")
                .WithSummary("Get the newest topics and public collections")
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
        // The response never depends on the caller, so one cached copy serves everyone (#1005).
        if (PublicReadCache.TryGet(cache, PublicReadCache.RecentlyAdded, out Response cachedResponse))
        {
            return Result.Success(cachedResponse);
        }

        try
        {
            List<EntryDto> topics = await NewestTopicsAsync(db, cancellationToken);
            List<EntryDto> collections = await NewestCollectionsAsync(db, cancellationToken);

            Response response = new(Order(topics.Concat(collections)).ToList());
            PublicReadCache.Set(cache, PublicReadCache.RecentlyAdded, response);
            return Result.Success(response);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            return Result.Failure<Response>(
                RequestFailureError.FromException("Home.RecentlyAddedFailed", "Failed to retrieve recently added content.", ex, "home.recently_added.read"));
        }
    }

    /// <summary>Newest first; equal dates by question count, then path or name, so every call gives the same order.</summary>
    private static IOrderedEnumerable<EntryDto> Order(IEnumerable<EntryDto> entries) =>
        entries
            .OrderByDescending(e => e.CreatedAt)
            .ThenByDescending(e => e.ItemCount)
            .ThenBy(e => e.Type == TopicType ? $"{e.CategorySlug}/{e.NavKeyword1}/{e.NavKeyword2}" : e.Name, StringComparer.Ordinal)
            .ThenBy(e => e.CollectionId);

    private static async Task<List<EntryDto>> NewestTopicsAsync(ApplicationDbContext db, CancellationToken cancellationToken)
    {
        // One row per category / keyword 1 / keyword 2. The date includes retired questions, so replacing the questions of an
        // old topic does not make it new; the count holds only what the public catalog shows.
        var rows = await db.Items
            .AsNoTracking()
            .Where(i => i.IsRepoManaged && !i.IsPrivate && i.CategoryId != null && i.NavigationKeywordId1 != null)
            .GroupBy(i => new { i.CategoryId, i.NavigationKeywordId1, i.NavigationKeywordId2 })
            .Select(g => new
            {
                g.Key.CategoryId,
                g.Key.NavigationKeywordId1,
                g.Key.NavigationKeywordId2,
                FirstAdded = g.Min(i => i.CreatedAt),
                Count = g.Count(i => !i.IsRetired
                    && (i.ImageReviewState == null || i.ImageReviewState == ItemImageReviewState.Approved))
            })
            .ToListAsync(cancellationToken);

        if (rows.Count == 0)
        {
            return [];
        }

        List<Guid> categoryIds = rows.Select(r => r.CategoryId!.Value).Distinct().ToList();
        Dictionary<Guid, string> categorySlugs = await db.Categories
            .AsNoTracking()
            .Where(c => !c.IsPrivate && categoryIds.Contains(c.Id))
            .ToDictionaryAsync(c => c.Id, c => CategoryHelper.NameToSlug(c.Name), cancellationToken);

        List<Guid> keywordIds = rows
            .SelectMany(r => new[] { r.NavigationKeywordId1, r.NavigationKeywordId2 })
            .Where(id => id is not null)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        Dictionary<Guid, string> keywordNames = await db.Keywords
            .AsNoTracking()
            .Where(k => !k.IsPrivate && keywordIds.Contains(k.Id))
            .ToDictionaryAsync(k => k.Id, k => k.Name.ToLower(), cancellationToken);

        var named = rows
            .Where(r => categorySlugs.ContainsKey(r.CategoryId!.Value) && keywordNames.ContainsKey(r.NavigationKeywordId1!.Value))
            .Select(r => new
            {
                Category = categorySlugs[r.CategoryId!.Value],
                Keyword1 = keywordNames[r.NavigationKeywordId1!.Value],
                Keyword2 = r.NavigationKeywordId2 is Guid id ? keywordNames.GetValueOrDefault(id) : null,
                r.FirstAdded,
                r.Count
            })
            .ToList();

        List<EntryDto> candidates = [];
        foreach (var topic in named.GroupBy(r => (r.Category, r.Keyword1)))
        {
            DateTime topicAdded = topic.Min(r => r.FirstAdded);
            candidates.Add(Topic(topic.Key.Category, topic.Key.Keyword1, null, topicAdded, topic.Sum(r => r.Count)));

            // A subtopic added after its topic is new in its own right.
            candidates.AddRange(topic
                .Where(r => r.Keyword2 is not null && r.FirstAdded > topicAdded)
                .Select(r => Topic(topic.Key.Category, topic.Key.Keyword1, r.Keyword2, r.FirstAdded, r.Count)));
        }

        return PickTopics(candidates);
    }

    /// <summary>
    /// The newest topics of at least <see cref="MinTopicQuestions"/> questions, never a subtopic beside its own topic.
    /// The topic stands for a subtopic added within <see cref="SameReleaseWindow"/> of it; a later subtopic is the news,
    /// so the older topic gives up its place. Both rules apply to every candidate, before the newest are picked.
    /// </summary>
    private static List<EntryDto> PickTopics(List<EntryDto> candidates)
    {
        List<EntryDto> qualified = candidates.Where(c => c.ItemCount >= MinTopicQuestions).ToList();
        Dictionary<(string?, string?), DateTime> topicDates = qualified
            .Where(c => c.NavKeyword2 is null)
            .ToDictionary(c => (c.CategorySlug, c.NavKeyword1), c => c.CreatedAt);

        List<EntryDto> laterSubtopics = qualified
            .Where(c => c.NavKeyword2 is not null
                && (!topicDates.TryGetValue((c.CategorySlug, c.NavKeyword1), out DateTime topicAdded)
                    || c.CreatedAt - topicAdded > SameReleaseWindow))
            .ToList();
        HashSet<(string?, string?)> replacedTopics = laterSubtopics.Select(c => (c.CategorySlug, c.NavKeyword1)).ToHashSet();

        IEnumerable<EntryDto> topics = qualified
            .Where(c => c.NavKeyword2 is null && !replacedTopics.Contains((c.CategorySlug, c.NavKeyword1)));

        return Order(topics.Concat(laterSubtopics)).Take(PerType).ToList();
    }

    private static EntryDto Topic(string category, string keyword1, string? keyword2, DateTime createdAt, int itemCount) =>
        new(TopicType, createdAt, itemCount, category, keyword1, keyword2, null, null, null);

    private static async Task<List<EntryDto>> NewestCollectionsAsync(ApplicationDbContext db, CancellationToken cancellationToken)
    {
        // The same visibility as GET /collections/discover (AC 1.9).
        var collections = await db.Collections
            .AsNoTracking()
            .Where(c => c.IsPublic && c.IsDiscoverable)
            // Empty collections (anyone can create them) must not fill the candidates and push the real ones out.
            .Where(c => db.CollectionItems.Any(ci => ci.CollectionId == c.Id
                    && db.Items.Any(i => i.Id == ci.ItemId && !i.IsPrivate && !i.IsRetired))
                || db.CollectionKeywordMembers.Any(m => m.ParentId == c.Id)
                || db.CollectionCollectionMembers.Any(m => m.ParentId == c.Id))
            .OrderByDescending(c => c.CreatedAt)
            .ThenBy(c => c.Name)
            .Take(CollectionCandidates)
            .Select(c => new { c.Id, c.Name, c.Description, c.CreatedAt })
            .ToListAsync(cancellationToken);

        if (collections.Count == 0)
        {
            return [];
        }

        Dictionary<Guid, CollectionCardCounts.Counts> counts = await CollectionCardCounts.ForCollectionsAsync(
            db, collections.Select(c => c.Id).ToList(), null, cancellationToken);

        List<EntryDto> entries = collections
            .Select(c => new EntryDto(
                CollectionType,
                c.CreatedAt,
                counts.TryGetValue(c.Id, out CollectionCardCounts.Counts? card) ? card.ItemCount : 0,
                null,
                null,
                null,
                c.Id,
                c.Name,
                c.Description))
            .Where(e => e.ItemCount > 0)
            .ToList();

        return Order(entries).Take(PerType).ToList();
    }
}
