using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Personalization;

/// <summary>
/// #1016: a signed-in user's favorite collections (at most 10, saved order), separate from bookmarks.
/// Only collections that are public or owned by the caller can be saved or are returned.
/// </summary>
public static class FavoriteCollections
{
    public const int MaxFavorites = Personalization.MaxInterests;

    public sealed record FavoriteCollectionsResponse(List<Guid> CollectionIds);

    public sealed record UpdateFavoriteCollectionsRequest(List<Guid> CollectionIds);

    public sealed class UpdateValidator : AbstractValidator<UpdateFavoriteCollectionsRequest>
    {
        public UpdateValidator()
        {
            RuleFor(x => x.CollectionIds).NotNull();
            RuleFor(x => x.CollectionIds).Must(ids => ids is null || ids.Count <= MaxFavorites)
                .WithMessage($"You can save up to {MaxFavorites} favorite collections");
            RuleFor(x => x.CollectionIds).Must(ids => ids is null || ids.Distinct().Count() == ids.Count)
                .WithMessage("Favorite collections must be unique");
            RuleForEach(x => x.CollectionIds).NotEmpty().When(x => x.CollectionIds is { Count: <= MaxFavorites });
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapGet("users/me/favorite-collections", GetHandler)
                .WithTags("Users")
                .WithSummary("Get the current user's favorite collections")
                .WithDescription("Collection ids in saved order. Only collections that still exist and are public or owned by the caller are returned; a hidden favorite reappears if the collection becomes visible again. Requires authentication.")
                .RequireAuthorization()
                .Produces<FavoriteCollectionsResponse>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status401Unauthorized);

            app.MapPut("users/me/favorite-collections", PutHandler)
                .WithTags("Users")
                .WithSummary("Replace the current user's favorite collections")
                .WithDescription("At most 10 unique collection ids, each public or owned by the caller. Order is kept; an empty list clears favorites. Returns 400 for more than 10, duplicates, or an unknown, deleted or private-not-owned collection. Requires authentication.")
                .RequireAuthorization()
                .Produces<FavoriteCollectionsResponse>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized);
        }

        private static async Task<IResult> GetHandler(
            ApplicationDbContext db,
            IUserContext userContext,
            CancellationToken cancellationToken)
        {
            if (!userContext.IsAuthenticated || string.IsNullOrEmpty(userContext.UserId))
            {
                return CustomResults.Unauthorized();
            }
            return Results.Ok(await GetAsync(db, userContext.UserId, cancellationToken));
        }

        private static async Task<IResult> PutHandler(
            UpdateFavoriteCollectionsRequest request,
            IValidator<UpdateFavoriteCollectionsRequest> validator,
            ApplicationDbContext db,
            IUserContext userContext,
            CancellationToken cancellationToken)
        {
            if (!userContext.IsAuthenticated || string.IsNullOrEmpty(userContext.UserId))
            {
                return CustomResults.Unauthorized();
            }

            FluentValidation.Results.ValidationResult validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return CustomResults.BadRequest(string.Join("; ", validation.Errors.Select(e => e.ErrorMessage)), "Validation failed");
            }

            Result<FavoriteCollectionsResponse> result = await ReplaceAsync(request, db, userContext.UserId, cancellationToken);
            return result.Match(Results.Ok, _ => CustomResults.Problem(result));
        }
    }

    public static async Task<FavoriteCollectionsResponse> GetAsync(ApplicationDbContext db, string userId, CancellationToken cancellationToken)
    {
        // Visibility rule mirrors GetBookmarks: public, or owned by the caller.
        List<Guid> ids = await db.UserFavoriteCollections.AsNoTracking()
            .Where(f => f.UserId == userId)
            .Where(f => db.Collections.Any(c => c.Id == f.CollectionId && (c.IsPublic || c.CreatedBy == userId)))
            .OrderBy(f => f.SortOrder).ThenBy(f => f.CreatedAt)
            .Select(f => f.CollectionId)
            .ToListAsync(cancellationToken);
        return new FavoriteCollectionsResponse(ids);
    }

    public static async Task<Result<FavoriteCollectionsResponse>> ReplaceAsync(
        UpdateFavoriteCollectionsRequest request,
        ApplicationDbContext db,
        string userId,
        CancellationToken cancellationToken)
    {
        FluentValidation.Results.ValidationResult validation = new UpdateValidator().Validate(request);
        if (!validation.IsValid)
            return Result.Failure<FavoriteCollectionsResponse>(Error.Validation(
                "FavoriteCollections.Invalid", string.Join("; ", validation.Errors.Select(error => error.ErrorMessage))));

        List<Guid> wanted = request.CollectionIds;
        HashSet<Guid> visible = (await db.Collections.AsNoTracking()
            .Where(c => wanted.Contains(c.Id) && (c.IsPublic || c.CreatedBy == userId))
            .Select(c => c.Id)
            .ToListAsync(cancellationToken)).ToHashSet();
        List<Guid> unavailable = wanted.Where(id => !visible.Contains(id)).ToList();
        if (unavailable.Count > 0)
            return Result.Failure<FavoriteCollectionsResponse>(Error.Validation(
                "FavoriteCollections.UnknownCollection", $"Unknown or unavailable collection: {string.Join(", ", unavailable)}"));

        Dictionary<Guid, UserFavoriteCollection> current = await db.UserFavoriteCollections
            .Where(f => f.UserId == userId)
            .ToDictionaryAsync(f => f.CollectionId, cancellationToken);
        db.UserFavoriteCollections.RemoveRange(current.Where(entry => !wanted.Contains(entry.Key)).Select(entry => entry.Value));
        for (int index = 0; index < wanted.Count; index++)
        {
            if (current.TryGetValue(wanted[index], out UserFavoriteCollection? existing)) existing.SortOrder = index;
            else db.UserFavoriteCollections.Add(new UserFavoriteCollection
            {
                UserId = userId, CollectionId = wanted[index], SortOrder = index, CreatedAt = DateTime.UtcNow
            });
        }
        await db.SaveChangesAsync(cancellationToken);
        return Result.Success(new FavoriteCollectionsResponse(wanted.ToList()));
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<UpdateFavoriteCollectionsRequest>, UpdateValidator>();
        }
    }
}
