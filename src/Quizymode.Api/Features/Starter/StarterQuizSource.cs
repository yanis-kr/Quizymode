using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Starter;

/// <summary>
/// #1083: what the starter slots can serve. Membership is read on every call, so an admin edit applies to the next
/// request; only the quality-flagged ids are cached.
/// </summary>
internal static class StarterQuizSource
{
    internal const string FlaggedCacheKey = "starter:flagged";
    private static readonly TimeSpan FlaggedCacheDuration = TimeSpan.FromMinutes(5);

    /// <summary>
    /// The eligible candidates of every slot, in slot order: direct members that are active, public, playable and not
    /// flagged by the question quality report. An unassigned slot has none.
    /// </summary>
    public static async Task<List<List<StarterSelector.Candidate>>> LoadCandidatesAsync(
        ApplicationDbContext db, IMemoryCache cache, CancellationToken cancellationToken)
    {
        var rows = await (
                from slot in db.StarterSlots
                join member in db.CollectionItems on slot.CollectionId equals member.CollectionId
                join item in EligibleItems(db) on member.ItemId equals item.Id
                select new { slot.Slot, item.Id, item.CorrectAnswer, item.IncorrectAnswers })
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        HashSet<Guid> flagged = rows.Count == 0 ? [] : await LoadFlaggedAsync(db, cache, cancellationToken);

        return Enumerable.Range(1, StarterSlot.Count)
            .Select(number => rows
                .Where(row => row.Slot == number
                    && !flagged.Contains(row.Id)
                    && QuizPlayability.IsPlayable(row.CorrectAnswer, row.IncorrectAnswers))
                .DistinctBy(row => row.Id)
                .Select(row => new StarterSelector.Candidate(row.Id, row.CorrectAnswer))
                .ToList())
            .ToList();
    }

    /// <summary>
    /// The chosen items in the given order, mapped as an anonymous caller. An id that stopped being eligible since it
    /// was chosen is missing from the result. The first keyword of each item is its first navigation keyword (the
    /// web app builds its "Explore next" topic links from it). An item without a public navigation keyword is
    /// returned with no keywords, so another tag is never taken for its topic.
    /// </summary>
    public static async Task<List<GetItems.ItemResponse>> LoadItemsAsync(
        ApplicationDbContext db, IReadOnlyList<Guid> itemIds, CancellationToken cancellationToken)
    {
        List<Item> entities = await EligibleItems(db).AsNoTracking()
            .Include(i => i.Category)
            .Include(i => i.ItemKeywords).ThenInclude(ik => ik.Keyword)
            .Include(i => i.NavigationKeyword1)
            .Where(i => itemIds.Contains(i.Id))
            .AsSplitQuery()
            .ToListAsync(cancellationToken);
        Dictionary<Guid, Item> byId = entities.ToDictionary(i => i.Id);

        // Never the request's user: every caller gets the public view, without private keywords or collections.
        ItemResponseMapper mapper = new(AnonymousUserContext.Instance);
        return itemIds
            .Where(byId.ContainsKey)
            .Select(id => NavigationKeywordFirst(
                byId[id], mapper.MapToResponse(byId[id], new List<GetItems.CollectionResponse>())))
            .ToList();
    }

    private static GetItems.ItemResponse NavigationKeywordFirst(Item item, GetItems.ItemResponse response)
    {
        Keyword? navigation = item.NavigationKeyword1;
        if (navigation is null || navigation.IsPrivate)
        {
            return response with { Keywords = [] };
        }

        string navigationId = navigation.Id.ToString();
        return response with
        {
            Keywords =
            [
                new GetItems.KeywordResponse(navigationId, navigation.Name, false),
                .. response.Keywords.Where(keyword => keyword.Id != navigationId)
            ]
        };
    }

    private static IQueryable<Item> EligibleItems(ApplicationDbContext db) =>
        db.Items.Where(ItemVisibility.ActiveInCatalog).Where(ItemVisibility.PublicEligible);

    private static async Task<HashSet<Guid>> LoadFlaggedAsync(
        ApplicationDbContext db, IMemoryCache cache, CancellationToken cancellationToken)
    {
        if (cache.TryGetValue(FlaggedCacheKey, out HashSet<Guid>? cached) && cached is not null)
        {
            return cached;
        }

        Result<GetQuestionQualityReport.Response> report = await GetQuestionQualityReport.HandleAsync(
            new GetQuestionQualityReport.QueryRequest(SignedInOnly: true), db, cancellationToken);
        if (report.IsFailure)
        {
            // Not cached, so the next request tries again.
            return [];
        }

        HashSet<Guid> flagged = report.Value!.Items.Where(i => i.CheckAnswerKey).Select(i => i.ItemId).ToHashSet();
        cache.Set(FlaggedCacheKey, flagged, FlaggedCacheDuration);
        return flagged;
    }

    private sealed class AnonymousUserContext : IUserContext
    {
        public static readonly AnonymousUserContext Instance = new();

        public bool IsAuthenticated => false;

        public string? UserId => null;

        public bool IsAdmin => false;
    }
}
