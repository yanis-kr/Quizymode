using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Caching;
using Quizymode.Api.Features;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin;

public static class UpdateCategory
{
    public sealed record UpdateCategoryRequest(string Name, string? Description = null, string? ShortDescription = null);

    public sealed record UpdateCategoryResponse(Guid Id, string Name, string? Description, string? ShortDescription);

    public sealed class Validator : AbstractValidator<UpdateCategoryRequest>
    {
        public Validator()
        {
            RuleFor(x => x.Name)
                .NotEmpty()
                .WithMessage("Name is required")
                .MaximumLength(100)
                .WithMessage("Name must not exceed 100 characters");
            RuleFor(x => x.Description)
                .MaximumLength(500)
                .When(x => x.Description != null);
            RuleFor(x => x.ShortDescription)
                .MaximumLength(120)
                .When(x => x.ShortDescription != null);
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapPut("admin/categories/{id:guid}", Handler)
                .WithTags("Admin")
                .WithSummary("Update category (Admin only)")
                .RequireAuthorization("Admin")
                .Produces<UpdateCategoryResponse>(StatusCodes.Status200OK)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status404NotFound);
        }

        private static async Task<IResult> Handler(
            Guid id,
            UpdateCategoryRequest request,
            IValidator<UpdateCategoryRequest> validator,
            ApplicationDbContext db,
            IMemoryCache cache,
            CancellationToken cancellationToken)
        {
            var validationResult = await validator.ValidateAsync(request, cancellationToken);
            if (!validationResult.IsValid)
            {
                return Results.BadRequest(validationResult.Errors);
            }

            Result<UpdateCategoryResponse> result = await HandleAsync(id, request, db, cache, cancellationToken);

            return result.Match(
                value => Results.Ok(value),
                failure => failure.Error.Type == ErrorType.NotFound
                    ? Results.NotFound()
                    : CustomResults.Problem(result));
        }
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<UpdateCategoryRequest>, Validator>();
        }
    }

    public static async Task<Result<UpdateCategoryResponse>> HandleAsync(
        Guid id,
        UpdateCategoryRequest request,
        ApplicationDbContext db,
        IMemoryCache cache,
        CancellationToken cancellationToken)
    {
        Category? category = await db.Categories
            .FirstOrDefaultAsync(c => c.Id == id, cancellationToken);

        if (category is null)
        {
            return Result.Failure<UpdateCategoryResponse>(
                Error.NotFound("Admin.CategoryNotFound", $"Category {id} not found"));
        }

        string newName = request.Name.Trim();
        bool nameExists = await db.Categories
            .AnyAsync(c => c.Id != id && c.Name.ToLower() == newName.ToLower(), cancellationToken);

        if (nameExists)
        {
            return Result.Failure<UpdateCategoryResponse>(
                Error.Conflict("Admin.CategoryNameExists", $"A category named '{newName}' already exists"));
        }

        category.Name = newName;
        if (request.Description is not null)
        {
            category.Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        }
        if (request.ShortDescription is not null)
        {
            category.ShortDescription = string.IsNullOrWhiteSpace(request.ShortDescription) ? null : request.ShortDescription.Trim();
        }
        await db.SaveChangesAsync(cancellationToken);
        PublicReadCache.InvalidateAll(cache);

        return Result.Success(new UpdateCategoryResponse(category.Id, category.Name, category.Description, category.ShortDescription));
    }
}
