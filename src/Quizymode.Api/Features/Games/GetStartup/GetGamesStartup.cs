using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;

namespace Quizymode.Api.Features.Games.GetStartup;

/// <summary>
/// GET /games/startup (#1013): the admin-chosen public collection that first-time Games visitors play, or null when none
/// is set or the chosen collection is no longer public. Identical for every caller, so it is cached for 5 minutes.
/// </summary>
public static class GetGamesStartup
{
    internal const string CacheKey = "games:startup";
    internal const int CacheSeconds = 300;
    private static readonly TimeSpan CacheDuration = TimeSpan.FromSeconds(CacheSeconds);

    public sealed record Response(Guid CollectionId, string Name);

    /// <summary>Cache holder so a null setting is cached too.</summary>
    private sealed record CachedStartup(Response? Value);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("games/startup", Handler)
                .WithTags("Games")
                .WithSummary("Get the Games startup collection for first-time visitors")
                .WithDescription(
                    "Returns `{collectionId, name}` for the admin-chosen public collection, or `null` when none is set or the " +
                    "collection is no longer public. Anonymous; identical for every caller and cached for 5 minutes.")
                .AllowAnonymous()
                .Produces<Response>(StatusCodes.Status200OK);
        }

        private static async Task<IResult> Handler(
            HttpContext httpContext,
            ApplicationDbContext db,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            Response? response = await GetAsync(db, cache, cancellationToken);
            httpContext.Response.Headers.CacheControl = $"public, max-age={CacheSeconds}";
            // Results.Ok(null) writes an empty body; write a JSON null so clients always get valid JSON.
            return response is null ? Results.Content("null", "application/json") : Results.Ok(response);
        }
    }

    internal static async Task<Response?> GetAsync(ApplicationDbContext db, IMemoryCache cache, CancellationToken cancellationToken)
    {
        if (cache.TryGetValue(CacheKey, out CachedStartup? cached) && cached is not null)
        {
            return cached.Value;
        }

        Response? response = await db.GamesStartupSettings.AsNoTracking()
            .Where(s => s.Id == Shared.Models.GamesStartupSettings.SingletonId && s.CollectionId != null)
            .Join(db.Collections.AsNoTracking().Where(c => c.IsPublic),
                s => s.CollectionId,
                c => (Guid?)c.Id,
                (s, c) => new Response(c.Id, c.Name))
            .FirstOrDefaultAsync(cancellationToken);

        cache.Set(CacheKey, new CachedStartup(response), CacheDuration);
        return response;
    }

    internal static void Invalidate(IMemoryCache cache) => cache.Remove(CacheKey);

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            // No specific services needed for this feature
        }
    }
}
