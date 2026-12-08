using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Games.GetStartupQuestions;

/// <summary>
/// GET /games/startup/questions (#1044): questions picked at random from the startup collection, including its nested
/// collections. The collection's public items are cached for 5 minutes and every request picks its own questions.
/// </summary>
public static class GetStartupQuestions
{
    public const string QuizMode = "quiz";
    public const string GameMode = "game";
    public const int DefaultCount = 5;
    public const int MaxCount = 10;
    /// <summary>Only the newest seen ids count; the web app keeps at most this many.</summary>
    public const int MaxSeen = 100;

    private const string CacheKeyPrefix = "games:startup:questions:";
    private static readonly TimeSpan CacheDuration = TimeSpan.FromSeconds(GetGamesStartup.CacheSeconds);

    /// <summary>`collectionId` and `name` are null, and `items` empty, when no usable startup collection is set.</summary>
    public sealed record Response(Guid? CollectionId, string? Name, List<GetItems.ItemResponse> Items);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("games/startup/questions", Handler)
                .WithTags("Games")
                .WithSummary("Get questions from the startup collection")
                .WithDescription(
                    "`mode=quiz` (default) returns `count` questions (1-10, default 5) in random order: one flag picture " +
                    "question when the collection has one, the rest text questions. `mode=game` returns every game-eligible " +
                    "text question and ignores `count`. `seen` is an optional comma-separated list of item ids, newest last " +
                    "(only the newest 100 count): unseen questions are preferred. Anonymous; public items only.")
                .AllowAnonymous()
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces<ProblemDetails>(StatusCodes.Status400BadRequest);
        }

        private static async Task<IResult> Handler(
            HttpContext httpContext,
            string? mode,
            int? count,
            string? seen,
            ApplicationDbContext db,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            string selected = string.IsNullOrWhiteSpace(mode) ? QuizMode : mode.Trim().ToLowerInvariant();
            if (selected is not (QuizMode or GameMode))
            {
                return Invalid($"mode must be '{QuizMode}' or '{GameMode}'.");
            }

            if (count is < 1 or > MaxCount)
            {
                return Invalid($"count must be between 1 and {MaxCount}.");
            }

            // Every call picks anew, so no browser or proxy may reuse a response.
            httpContext.Response.Headers.CacheControl = "no-store";

            GetGamesStartup.Response? startup = await GetGamesStartup.GetAsync(db, cache, cancellationToken);
            if (startup is null)
            {
                return Results.Ok(new Response(null, null, []));
            }

            List<GetItems.ItemResponse> pool = await GetPoolAsync(db, cache, startup.CollectionId, cancellationToken);
            List<string> seenIds = ParseSeen(seen);
            List<GetItems.ItemResponse> items = selected == GameMode
                ? StartupQuestionSelector.SelectGame(pool, seenIds, Random.Shared)
                : StartupQuestionSelector.SelectQuiz(pool, seenIds, count ?? DefaultCount, Random.Shared);
            return Results.Ok(new Response(startup.CollectionId, startup.Name, items));
        }

        private static IResult Invalid(string message) =>
            CustomResults.Problem(Result.Failure(Error.Validation("Games.InvalidStartupQuestions", message)));
    }

    private static List<string> ParseSeen(string? seen) =>
        (seen ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .TakeLast(MaxSeen)
            .ToList();

    private static async Task<List<GetItems.ItemResponse>> GetPoolAsync(
        ApplicationDbContext db, IMemoryCache cache, Guid collectionId, CancellationToken cancellationToken)
    {
        string cacheKey = CacheKeyPrefix + collectionId;
        if (cache.TryGetValue(cacheKey, out List<GetItems.ItemResponse>? cached) && cached is not null)
        {
            return cached;
        }

        // Always resolved as an anonymous caller: the pool is shared, so it holds only what everyone may see.
        bool hasStructure = await CollectionScope.HasStructureAsync(db, collectionId, cancellationToken);
        IQueryable<Guid> memberIds = CollectionScope.RosterItemIds(db, collectionId, null, hasStructure);
        List<Item> entities = await db.Items.AsNoTracking()
            .Include(i => i.Category)
            .Include(i => i.ItemKeywords).ThenInclude(ik => ik.Keyword)
            .Where(ItemVisibility.ActiveInCatalog)
            .Where(ItemVisibility.PublicEligible)
            .Where(i => memberIds.Contains(i.Id))
            .AsSplitQuery()
            .ToListAsync(cancellationToken);

        ItemResponseMapper mapper = new(AnonymousUserContext.Instance);
        List<GetItems.ItemResponse> pool = entities
            .Select(i => mapper.MapToResponse(i, new List<GetItems.CollectionResponse>()))
            .ToList();
        cache.Set(cacheKey, pool, CacheDuration);
        return pool;
    }

    private sealed class AnonymousUserContext : IUserContext
    {
        public static readonly AnonymousUserContext Instance = new();

        public bool IsAuthenticated => false;

        public string? UserId => null;

        public bool IsAdmin => false;
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddMemoryCache();
        }
    }
}
