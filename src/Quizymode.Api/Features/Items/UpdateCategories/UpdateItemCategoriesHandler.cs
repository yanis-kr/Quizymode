using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Items.UpdateCategories;

internal static class UpdateItemCategoriesHandler
{
    public static async Task<Result<UpdateItemCategories.Response>> HandleAsync(
        string id,
        UpdateItemCategories.Request request,
        ApplicationDbContext db,
        IUserContext userContext,
        ICategoryResolver categoryResolver,
        ITextModerationService moderation,
        CancellationToken cancellationToken)
    {
        try
        {
            if (!Guid.TryParse(id, out Guid itemId))
            {
                return Result.Failure<UpdateItemCategories.Response>(
                    Error.Validation("Item.InvalidId", "Invalid item ID format"));
            }

            // Verify item exists
            Item? item = await db.Items
                .FirstOrDefaultAsync(i => i.Id == itemId, cancellationToken);

            if (item is null)
            {
                return Result.Failure<UpdateItemCategories.Response>(
                    Error.NotFound("Item.NotFound", $"Item with id {id} not found"));
            }

            Error? accessError = ItemWriteAccess.Check(item, userContext, id);
            if (accessError is not null)
            {
                return Result.Failure<UpdateItemCategories.Response>(accessError);
            }

            string userId = userContext.UserId ?? throw new InvalidOperationException("User ID is required");

            // Resolve category
            Category? category = null;
            // Only a question others can read has its new category name checked (#944).
            bool exposed = !item.IsPrivate
                || await PublicTextModeration.IsExposedByCreatorAsync(db, item.Id, item.CreatedBy, cancellationToken);

            if (request.CategoryId.HasValue)
            {
                // Validate ownership if categoryId provided
                category = await db.Categories
                    .FirstOrDefaultAsync(
                        c => c.Id == request.CategoryId.Value,
                        cancellationToken);

                if (category is null)
                {
                    return Result.Failure<UpdateItemCategories.Response>(
                        Error.NotFound("Category.NotFound", $"Category with id {request.CategoryId.Value} not found"));
                }

                // Validate ownership: must be global or private-owned-by-current-user
                if (category.IsPrivate && category.CreatedBy != userId)
                {
                    return Result.Failure<UpdateItemCategories.Response>(
                        Error.Validation("Category.AccessDenied", $"Category {request.CategoryId.Value} is private and does not belong to current user"));
                }

                if (exposed && category.Id != item.CategoryId
                    && PublicTextModeration.Check(moderation, new ModeratedText("category", category.Name)) is { } blocked)
                {
                    return Result.Failure<UpdateItemCategories.Response>(blocked);
                }
            }
            else if (!string.IsNullOrWhiteSpace(request.CategoryName))
            {
                // Before the resolver, which creates and saves a missing category.
                if (exposed)
                {
                    string name = request.CategoryName.Trim();
                    Guid? existingId = await db.Categories
                        .Where(c => c.Name.ToLower() == name.ToLower())
                        .Select(c => (Guid?)c.Id)
                        .FirstOrDefaultAsync(cancellationToken);
                    if ((existingId is null || existingId != item.CategoryId)
                        && PublicTextModeration.Check(moderation, new ModeratedText("category", name)) is { } blocked)
                    {
                        return Result.Failure<UpdateItemCategories.Response>(blocked);
                    }
                }

                // Resolve by name via CategoryResolver
                Result<Category> resolveResult = await categoryResolver.ResolveOrCreateAsync(
                    request.CategoryName,
                    request.IsPrivate,
                    userId,
                    userContext.IsAdmin,
                    cancellationToken);

                if (resolveResult.IsFailure)
                {
                    return Result.Failure<UpdateItemCategories.Response>(resolveResult.Error!);
                }

                category = resolveResult.Value!;
            }
            else
            {
                return Result.Failure<UpdateItemCategories.Response>(
                    Error.Validation("CategoryAssignment.Invalid", "Must specify either CategoryId or CategoryName"));
            }

            // Update item's category
            item.CategoryId = category.Id;
            item.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(cancellationToken);

            // Build response
            UpdateItemCategories.CategoryResponse categoryResponse = new(
                category.Id,
                category.Name,
                category.IsPrivate);

            UpdateItemCategories.Response response = new(categoryResponse);

            return Result.Success(response);
        }
        catch (Exception ex)
        {
            return Result.Failure<UpdateItemCategories.Response>(
                Error.Problem("ItemCategories.UpdateFailed", "Failed to update item categories.", ex));
        }
    }
}

