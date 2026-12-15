using FluentValidation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Items.Get;
using Quizymode.Api.Shared.Http;

namespace Quizymode.Api.Features.Starter;

/// <summary>
/// GET /daily-questions (#1109): the five-question set of the startup collections, preferring questions the caller has
/// neither seen nor answered. Same slots, eligibility and response as GET /starter/questions; only the history format
/// and the tiers differ. Items only, never a collection id, name or membership.
/// </summary>
public static class GetDailyQuestions
{
    public sealed record Request(string? Seen, string? Answered);

    public sealed class Validator : AbstractValidator<Request>
    {
        public Validator()
        {
            RuleFor(x => x.Seen).MaximumLength(DailyQuestionHistory.MaxChars);
            RuleFor(x => x.Answered).MaximumLength(DailyQuestionHistory.MaxChars);
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("daily-questions", Handler)
                .WithTags("Starter")
                .WithSummary("Get five daily questions, preferring fresh ones")
                .WithDescription(
                    "Five questions, one per startup slot, in slot order; no item id or correct answer repeats. `seen` " +
                    "and `answered` are optional histories, each the unpadded Base64URL of 4-byte big-endian id " +
                    "suffixes (the last 8 hex digits of the id), oldest first, at most 200 ids (1067 characters). Per " +
                    "slot: a question in neither list, else the oldest in `seen`, else the oldest in `answered`; an id " +
                    "in both ranks as answered. A malformed value counts as empty; a longer one returns 400. " +
                    "Anonymous; public items only. Returns 503 `Starter.SlotUnavailable` when a slot has nothing to offer.")
                .AllowAnonymous()
                .Produces<GetStarterQuestions.Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces<ProblemDetails>(StatusCodes.Status503ServiceUnavailable);
        }

        private static async Task<IResult> Handler(
            HttpContext httpContext,
            string? seen,
            string? answered,
            IValidator<Request> validator,
            ApplicationDbContext db,
            IMemoryCache cache,
            ILogger<Endpoint> logger,
            CancellationToken cancellationToken)
        {
            // Every call picks anew, so no browser or proxy may reuse a response.
            httpContext.Response.Headers.CacheControl = "no-store";

            FluentValidation.Results.ValidationResult validation =
                await validator.ValidateAsync(new Request(seen, answered), cancellationToken);
            if (!validation.IsValid)
            {
                return CustomResults.BadRequest(
                    string.Join("; ", validation.Errors.Select(e => e.ErrorMessage)), "Validation failed");
            }

            List<List<StarterSelector.Candidate>> slots =
                await StarterQuizSource.LoadCandidatesAsync(db, cache, cancellationToken);
            StarterSelector.Selection selection = StarterSelector.Select(
                slots, DailyQuestionHistory.Parse(seen), DailyQuestionHistory.Parse(answered), Random.Shared);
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

            return Results.Ok(new GetStarterQuestions.Response(items));
        }

        private static IResult Unavailable(int slot, ILogger logger)
        {
            logger.LogWarning("Starter quiz slot {Slot} has no eligible question", slot);
            return Results.Problem(
                title: GetStarterQuestions.UnavailableTitle,
                detail: "The starter quiz is not available right now.",
                statusCode: StatusCodes.Status503ServiceUnavailable,
                type: "https://tools.ietf.org/html/rfc7231#section-6.6.4");
        }
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<Request>, Validator>();
        }
    }
}
