using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Collections;

public static class UpdateCollection
{
    /// <summary>Omitted fields are unchanged. Setting IsPublic = false also turns IsDiscoverable off; IsDiscoverable = true on a non-public collection is ignored.</summary>
    public sealed record Request(string? Name, string? Description, bool? IsPublic, bool? IsDiscoverable = null);

    public sealed record Response(
        string Id,
        string Name,
        string? Description,
        DateTime CreatedAt,
        DateTime? UpdatedAt,
        bool IsPublic,
        bool IsDiscoverable);

    public sealed class Validator : AbstractValidator<Request>
    {
        public Validator()
        {
            RuleFor(x => x.Name)
                .NotEmpty()
                .WithMessage("Name cannot be empty")
                .When(x => x.Name != null);
            RuleFor(x => x.Name)
                .MaximumLength(200)
                .WithMessage("Name must not exceed 200 characters")
                .When(x => x.Name != null);
            RuleFor(x => x.Description)
                .MaximumLength(2000)
                .WithMessage("Description must not exceed 2000 characters")
                .When(x => x.Description != null);
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapPut("collections/{id}", Handler)
                .WithTags("Collections")
                .WithSummary("Update an existing collection")
                .RequireAuthorization()
                .Produces<Response>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden)
                .Produces(StatusCodes.Status404NotFound)
                .Produces(StatusCodes.Status409Conflict);
        }

        private static async Task<IResult> Handler(
            string id,
            Request request,
            IValidator<Request> validator,
            ApplicationDbContext db,
            IUserContext userContext,
            ITextModerationService moderation,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            var validationResult = await validator.ValidateAsync(request, cancellationToken);
            if (!validationResult.IsValid)
            {
                return Results.BadRequest(validationResult.Errors);
            }

            Result<Response> result = await HandleAsync(id, request, db, userContext, moderation, cancellationToken, cache);

            return result.Match(
                value => Results.Ok(value),
                failure => failure.Error.Code == CollectionWriteAccess.ForbiddenCode
                    ? CollectionWriteAccess.ForbiddenResult(failure.Error)
                    : failure.Error.Type == ErrorType.NotFound
                        ? Results.NotFound()
                        : CustomResults.Problem(result));
        }
    }

    public static async Task<Result<Response>> HandleAsync(
        string id,
        Request request,
        ApplicationDbContext db,
        IUserContext userContext,
        ITextModerationService moderation,
        CancellationToken cancellationToken,
        IMemoryCache? cache = null)
    {
        try
        {
            if (!Guid.TryParse(id, out Guid collectionId))
            {
                return Result.Failure<Response>(
                    Error.Validation("Collection.InvalidId", "Invalid collection ID format"));
            }

            Collection? collection = await db.Collections
                .FirstOrDefaultAsync(c => c.Id == collectionId, cancellationToken);

            if (collection is null)
            {
                return Result.Failure<Response>(
                    Error.NotFound("Collection.NotFound", $"Collection with id {id} not found"));
            }

            Error? accessError = CollectionWriteAccess.Check(
                collection, userContext, collectionId, "You can only update your own collections.");
            if (accessError is not null)
            {
                return Result.Failure<Response>(accessError);
            }

            if (request.IsPublic == true
                && await db.StarterSlots.AnyAsync(s => s.CollectionId == collectionId, cancellationToken))
            {
                return Result.Failure<Response>(Error.Conflict(
                    "Collection.StarterSlot",
                    "This collection supplies a starter quiz question and must stay private."));
            }

            bool wasPublic = collection.IsPublic;

            string name = request.Name ?? collection.Name;
            string? description = request.Description is null
                ? collection.Description
                : string.IsNullOrWhiteSpace(request.Description) ? null : request.Description;

            BlockedContentError? blocked = await CheckPublicTextAsync(
                db, moderation, collection, name, description, request.IsPublic ?? collection.IsPublic, cancellationToken);
            if (blocked is not null)
            {
                return Result.Failure<Response>(blocked);
            }

            collection.Name = name;
            collection.Description = description;
            if (request.IsPublic.HasValue)
            {
                collection.IsPublic = request.IsPublic.Value;
            }

            if (request.IsDiscoverable.HasValue)
            {
                collection.IsDiscoverable = request.IsDiscoverable.Value;
            }

            // Discover listing requires link access (AC 1.7).
            if (!collection.IsPublic)
            {
                collection.IsDiscoverable = false;
            }
            collection.UpdatedAt = DateTime.UtcNow;

            await db.SaveChangesAsync(cancellationToken);
            // Featured and Recently Added are cached and must not keep showing a collection that became private (#1083).
            if (cache is not null && wasPublic != collection.IsPublic)
            {
                PublicReadCache.InvalidateAll(cache);
            }

            Response response = new(
                collection.Id.ToString(),
                collection.Name,
                collection.Description,
                collection.CreatedAt,
                collection.UpdatedAt,
                collection.IsPublic,
                collection.IsDiscoverable);

            return Result.Success(response);
        }
        catch (Exception ex)
        {
            return Result.Failure<Response>(
                Error.Problem("Collections.UpdateFailed", "Failed to update collection.", ex));
        }
    }

    /// <summary>
    /// A collection that becomes public has its resulting name, description and every direct member question of its owner
    /// checked; one that already is public only has the fields this request changes checked. A private one is not checked.
    /// </summary>
    private static async Task<BlockedContentError?> CheckPublicTextAsync(
        ApplicationDbContext db,
        ITextModerationService moderation,
        Collection collection,
        string name,
        string? description,
        bool willBePublic,
        CancellationToken cancellationToken)
    {
        if (!willBePublic)
        {
            return null;
        }

        bool publishing = !collection.IsPublic;
        List<ModeratedText> values = [];
        if (publishing || name != collection.Name)
        {
            values.Add(new ModeratedText("name", name));
        }

        if (publishing || description != collection.Description)
        {
            values.Add(new ModeratedText("description", description));
        }

        List<BlockedContent> blocked = PublicTextModeration.FindBlocked(moderation, values);
        if (publishing)
        {
            IQueryable<Item> ownMembers = db.Items.Where(item =>
                item.CreatedBy == collection.CreatedBy
                && db.CollectionItems.Any(ci => ci.CollectionId == collection.Id && ci.ItemId == item.Id));
            blocked.AddRange(await PublicTextModeration.FindBlockedItemsAsync(moderation, ownMembers, cancellationToken));
        }

        return PublicTextModeration.ToError(blocked);
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<Request>, Validator>();
        }
    }
}


