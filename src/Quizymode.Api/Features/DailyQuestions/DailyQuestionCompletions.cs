using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.DailyQuestions;

/// <summary>
/// #1111: one daily streak earned by the five-question quiz. The first completion of a UTC day is stored in the
/// existing DailyQuizCompletions table (key UserId + Date), so it shares one row per day with the legacy Daily quiz and
/// both streak reads agree. Unlike POST /daily-quiz/completions there is no check against a stored daily set: the
/// server cannot verify the answers, it only checks the date window and the counts.
/// </summary>
public static class DailyQuestionCompletions
{
    public const int QuestionCount = 5;
    private const int StreakLookbackDays = 400;

    // Skipped: questions skipped because their picture was unavailable (#403); they count in Total, never in Correct.
    public sealed record CompleteRequest(string Date, int Correct, int Total, int Skipped = 0);

    public sealed record CompleteResponse(bool Created, int Streak);

    public sealed record StreakResponse(int Streak, bool CompletedToday);

    public sealed class CompleteValidator : AbstractValidator<CompleteRequest>
    {
        public CompleteValidator()
        {
            RuleFor(x => x.Date).Must(d => DailyStreak.TryParseDate(d, out _)).WithMessage("Date must be yyyy-MM-dd");
            RuleFor(x => x.Total).InclusiveBetween(1, QuestionCount);
            RuleFor(x => x.Skipped).GreaterThanOrEqualTo(0).LessThanOrEqualTo(x => x.Total);
            RuleFor(x => x.Correct).GreaterThanOrEqualTo(0).LessThanOrEqualTo(x => x.Total - x.Skipped);
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapPost("daily-questions/completions", CompleteHandler)
                .WithTags("Starter")
                .WithSummary("Record the current user's five-question completion for a UTC day")
                .WithDescription(
                    "Date must be today or yesterday (UTC) so a run that crosses midnight still counts. Total is 1 to 5, " +
                    "skipped 0 to total, correct at most total minus skipped. The first write of a day wins; later calls " +
                    "return created=false and keep the stored score. Shares the one row per day with POST /daily-quiz/completions. " +
                    "Requires authentication.")
                .RequireAuthorization()
                .Produces<CompleteResponse>(StatusCodes.Status200OK)
                .Produces<CompleteResponse>(StatusCodes.Status201Created)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized);

            app.MapGet("daily-questions/streak", StreakHandler)
                .WithTags("Starter")
                .WithSummary("Get the current user's quiz streak")
                .WithDescription(
                    "The consecutive UTC days with a completion, ending today or yesterday, and whether today (UTC) is already " +
                    "counted. Private to the current user. Requires authentication.")
                .RequireAuthorization()
                .Produces<StreakResponse>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status401Unauthorized);
        }

        private static async Task<IResult> CompleteHandler(
            CompleteRequest request,
            IValidator<CompleteRequest> validator,
            ApplicationDbContext db,
            IUserContext userContext,
            CancellationToken cancellationToken)
        {
            if (!userContext.IsAuthenticated || string.IsNullOrEmpty(userContext.UserId))
            {
                return CustomResults.Unauthorized();
            }

            var validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return CustomResults.BadRequest(string.Join("; ", validation.Errors.Select(e => e.ErrorMessage)), "Validation failed");
            }

            Result<CompleteResponse> result = await CompleteAsync(request, db, userContext.UserId, DateTime.UtcNow, cancellationToken);
            return result.Match(
                value => value.Created ? Results.Created("/api/daily-questions/streak", value) : Results.Ok(value),
                _ => CustomResults.Problem(result));
        }

        private static async Task<IResult> StreakHandler(
            ApplicationDbContext db,
            IUserContext userContext,
            CancellationToken cancellationToken)
        {
            if (!userContext.IsAuthenticated || string.IsNullOrEmpty(userContext.UserId))
            {
                return CustomResults.Unauthorized();
            }

            return Results.Ok(await GetStreakAsync(db, userContext.UserId, DateTime.UtcNow, cancellationToken));
        }
    }

    public static async Task<Result<CompleteResponse>> CompleteAsync(
        CompleteRequest request,
        ApplicationDbContext db,
        string userId,
        DateTime nowUtc,
        CancellationToken cancellationToken)
    {
        DateOnly today = DateOnly.FromDateTime(nowUtc);
        if (!DailyStreak.TryParseDate(request.Date, out DateOnly date) || date > today || date < today.AddDays(-1))
        {
            return Result.Failure<CompleteResponse>(
                Error.Validation("DailyQuestions.InvalidDate", "Only today's or yesterday's (UTC) completion can be recorded."));
        }

        bool created = false;
        bool exists = await db.DailyQuizCompletions.AsNoTracking()
            .AnyAsync(c => c.UserId == userId && c.Date == date, cancellationToken);
        if (!exists)
        {
            db.DailyQuizCompletions.Add(new DailyQuizCompletion
            {
                UserId = userId,
                Date = date,
                Correct = request.Correct,
                Total = request.Total,
                Skipped = request.Skipped,
                CompletedAt = nowUtc,
            });
            try
            {
                await db.SaveChangesAsync(cancellationToken);
                created = true;
            }
            catch (DbUpdateException)
            {
                // A concurrent submit for the same day won; the first stored result stands.
                db.ChangeTracker.Clear();
            }
        }

        StreakResponse streak = await GetStreakAsync(db, userId, nowUtc, cancellationToken);
        return Result.Success(new CompleteResponse(created, streak.Streak));
    }

    public static async Task<StreakResponse> GetStreakAsync(
        ApplicationDbContext db, string userId, DateTime nowUtc, CancellationToken cancellationToken)
    {
        DateOnly today = DateOnly.FromDateTime(nowUtc);
        DateOnly since = today.AddDays(-StreakLookbackDays);
        List<DateOnly> days = await db.DailyQuizCompletions.AsNoTracking()
            .Where(c => c.UserId == userId && c.Date >= since)
            .Select(c => c.Date)
            .ToListAsync(cancellationToken);
        return new StreakResponse(DailyStreak.ComputeStreak(days, today), days.Contains(today));
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<CompleteRequest>, CompleteValidator>();
        }
    }
}
