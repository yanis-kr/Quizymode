using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin;

/// <summary>
/// GET/PUT admin/games-startup (#1013): choose the public collection first-time Games visitors play, or clear it.
/// </summary>
public static class AdminGamesStartup
{
    public const string NotPublicMessage = "That collection is no longer public.";

    /// <summary>
    /// The current selection. All fields are null/zero/false when nothing is set (or the collection was deleted).
    /// <paramref name="ItemCount"/> is the total item count, not the Games-playable count.
    /// </summary>
    public sealed record Response(Guid? CollectionId, string? Name, int ItemCount, bool IsPublic);

    public sealed record UpdateRequest(Guid? CollectionId);

    public sealed class UpdateValidator : AbstractValidator<UpdateRequest>
    {
        public UpdateValidator()
        {
            RuleFor(x => x.CollectionId)
                .Must(id => id is null || id.Value != Guid.Empty)
                .WithMessage("collectionId must be a collection id or null.");
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("admin/games-startup", GetHandler)
                .WithTags("Admin")
                .WithSummary("Get the Games startup collection (Admin only)")
                .WithDescription("The collection first-time Games visitors play, with its name, total item count and whether it is still public. All fields are empty when none is set.")
                .RequireAuthorization("Admin")
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden);

            app.MapPut("admin/games-startup", PutHandler)
                .WithTags("Admin")
                .WithSummary("Set or clear the Games startup collection (Admin only)")
                .WithDescription("`{collectionId}` must be an existing public collection; `{collectionId: null}` clears the setting. Returns 400 for a private, missing or non-public collection.")
                .RequireAuthorization("Admin")
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden);
        }

        private static async Task<IResult> GetHandler(ApplicationDbContext db, CancellationToken cancellationToken)
            => Results.Ok(await GetAsync(db, cancellationToken));

        private static async Task<IResult> PutHandler(
            UpdateRequest request,
            IValidator<UpdateRequest> validator,
            ApplicationDbContext db,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            FluentValidation.Results.ValidationResult validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return CustomResults.BadRequest(string.Join("; ", validation.Errors.Select(e => e.ErrorMessage)), "Validation failed");
            }

            Result<Response> result = await UpdateAsync(request, db, cache, cancellationToken);
            return result.Match(Results.Ok, _ => CustomResults.Problem(result));
        }
    }

    public static async Task<Response> GetAsync(ApplicationDbContext db, CancellationToken cancellationToken)
    {
        Guid? collectionId = await db.GamesStartupSettings.AsNoTracking()
            .Where(s => s.Id == GamesStartupSettings.SingletonId)
            .Select(s => s.CollectionId)
            .FirstOrDefaultAsync(cancellationToken);
        if (collectionId is null)
        {
            return new Response(null, null, 0, false);
        }

        Response? response = await db.Collections.AsNoTracking()
            .Where(c => c.Id == collectionId.Value)
            .Select(c => new Response(c.Id, c.Name, db.CollectionItems.Count(ci => ci.CollectionId == c.Id), c.IsPublic))
            .FirstOrDefaultAsync(cancellationToken);
        return response ?? new Response(null, null, 0, false);
    }

    public static async Task<Result<Response>> UpdateAsync(
        UpdateRequest request,
        ApplicationDbContext db,
        IMemoryCache cache,
        CancellationToken cancellationToken)
    {
        if (request.CollectionId is Guid id)
        {
            bool isPublic = await db.Collections.AsNoTracking().AnyAsync(c => c.Id == id && c.IsPublic, cancellationToken);
            if (!isPublic)
            {
                return Result.Failure<Response>(Error.Validation("GamesStartup.CollectionNotPublic", NotPublicMessage));
            }
        }

        GamesStartupSettings? settings = await db.GamesStartupSettings
            .FirstOrDefaultAsync(s => s.Id == GamesStartupSettings.SingletonId, cancellationToken);
        if (settings is null)
        {
            settings = new GamesStartupSettings();
            db.GamesStartupSettings.Add(settings);
        }

        settings.CollectionId = request.CollectionId;
        settings.UpdatedUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        GetGamesStartup.Invalidate(cache);
        // #1027/#1005: the starter collection is part of GET /featured.
        PublicReadCache.InvalidateAll(cache);
        return Result.Success(await GetAsync(db, cancellationToken));
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<UpdateRequest>, UpdateValidator>();
        }
    }
}
