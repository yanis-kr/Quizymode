using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Items.Get;

namespace Quizymode.Api.Features.Starter;

/// <summary>
/// GET /starter/questions (#1083): the five-question starter quiz, one question per admin-managed slot collection, in
/// slot order. The response carries items only, never a collection id, name or membership.
/// </summary>
public static class GetStarterQuestions
{
    public const string UnavailableTitle = "Starter.SlotUnavailable";
    /// <summary>Only the newest seen ids count; the web app keeps at most this many.</summary>
    public const int MaxSeen = 100;

    public sealed record Response(List<GetItems.ItemResponse> Items);

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("starter/questions", Handler)
                .WithTags("Starter")
                .WithSummary("Get the five starter quiz questions")
                .WithDescription(
                    "Five questions, one per starter slot, in slot order; no item id or correct answer repeats. `seen` is " +
                    "an optional comma-separated list of item ids, newest last (only the newest 100 count): unseen " +
                    "questions are preferred, then the ones seen longest ago. Anonymous; public items only. Returns 503 " +
                    "`Starter.SlotUnavailable` when a slot has nothing to offer.")
                .AllowAnonymous()
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces<ProblemDetails>(StatusCodes.Status503ServiceUnavailable);
        }

        private static async Task<IResult> Handler(
            HttpContext httpContext,
            string? seen,
            ApplicationDbContext db,
            IMemoryCache cache,
            ILogger<Endpoint> logger,
            CancellationToken cancellationToken)
        {
            // Every call picks anew, so no browser or proxy may reuse a response.
            httpContext.Response.Headers.CacheControl = "no-store";

            // #1109: usage evidence for the removal of this route (#1114); never a parameter value.
            logger.LogInformation("Starter questions route used");

            List<List<StarterSelector.Candidate>> slots =
                await StarterQuizSource.LoadCandidatesAsync(db, cache, cancellationToken);
            StarterSelector.Selection selection = StarterSelector.Select(slots, ParseSeen(seen), Random.Shared);
            if (selection.FailedSlot is int failed)
            {
                return Unavailable(failed, logger);
            }

            List<GetItems.ItemResponse> items =
                await StarterQuizSource.LoadItemsAsync(db, selection.ItemIds, cancellationToken);
            if (items.Count != selection.ItemIds.Count)
            {
                // A question was edited between the two reads.
                int missing = selection.ItemIds.FindIndex(id => items.All(item => item.Id != id.ToString()));
                return Unavailable(missing + 1, logger);
            }

            return Results.Ok(new Response(items));
        }

        private static IResult Unavailable(int slot, ILogger logger)
        {
            logger.LogWarning("Starter quiz slot {Slot} has no eligible question", slot);
            return Results.Problem(
                title: UnavailableTitle,
                detail: "The starter quiz is not available right now.",
                statusCode: StatusCodes.Status503ServiceUnavailable,
                type: "https://tools.ietf.org/html/rfc7231#section-6.6.4");
        }
    }

    private static List<Guid> ParseSeen(string? seen) =>
        (seen ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .TakeLast(MaxSeen)
            .Select(value => Guid.TryParse(value, out Guid id) ? id : Guid.Empty)
            .Where(id => id != Guid.Empty)
            .ToList();

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddMemoryCache();
        }
    }
}
