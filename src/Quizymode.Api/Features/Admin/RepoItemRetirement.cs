using FluentValidation;
using FluentValidation.Results;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Services;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Services.Taxonomy.Suggestions;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin;

public static class RepoItemRetirement
{
    private const string Changed = "Changed";

    public sealed record Request(
        string Category,
        string NavigationKeyword1,
        string NavigationKeyword2,
        List<Guid> ItemIds,
        bool? IsRetired);

    public sealed record ItemOutcome(Guid ItemId, string Outcome);
    public sealed record Response(bool IsRetired, List<ItemOutcome> Items);

    internal sealed class Validator : AbstractValidator<Request>
    {
        public Validator()
        {
            RuleFor(x => x.Category).NotEmpty().Matches("^[a-z0-9-]+$");
            RuleFor(x => x.NavigationKeyword1).NotEmpty().MaximumLength(30).Matches("^[a-z0-9-]+$");
            RuleFor(x => x.NavigationKeyword2).NotEmpty().MaximumLength(30).Matches("^[a-z0-9-]+$");
            RuleFor(x => x.IsRetired).NotNull();
            RuleFor(x => x.ItemIds).Cascade(CascadeMode.Stop).NotEmpty()
                .Must(ids => ids.Count <= 1000).WithMessage("Supply at most 1000 item IDs.")
                .Must(ids => ids.Distinct().Count() == ids.Count).WithMessage("Item IDs must be unique.");
            RuleForEach(x => x.ItemIds).NotEmpty();
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            Describe(app.MapPost("admin/seed-retirement/preview", PreviewAsync),
                "Preview retirement or reactivation of repo-managed items");
            Describe(app.MapPost("admin/seed-retirement/apply", ApplyAsync),
                "Retire or reactivate repo-managed items");
        }

        private static void Describe(RouteHandlerBuilder route, string summary)
        {
            route.WithTags("Admin")
                .WithSummary(summary)
                .RequireAuthorization("Admin")
                .Produces<Response>()
                .ProducesValidationProblem()
                .ProducesProblem(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status401Unauthorized)
                .Produces(StatusCodes.Status403Forbidden);
        }

        private static async Task<IResult> PreviewAsync(
            Request request,
            IValidator<Request> validator,
            ApplicationDbContext db,
            CancellationToken cancellationToken)
        {
            ValidationResult validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return Results.ValidationProblem(validation.ToDictionary());
            }

            Result<Response> result = await ProcessAsync(request, db, null, null, cancellationToken);
            return result.Match(value => Results.Ok(value), _ => CustomResults.Problem(result));
        }

        private static async Task<IResult> ApplyAsync(
            Request request,
            IValidator<Request> validator,
            ApplicationDbContext db,
            IUserContext userContext,
            HttpContext context,
            IMemoryCache cache,
            ITopicSuggestionInvalidator topicSuggestionInvalidator,
            CancellationToken cancellationToken)
        {
            ValidationResult validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return Results.ValidationProblem(validation.ToDictionary());
            }

            await using IDbContextTransaction transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            Result<Response> result = await ProcessAsync(request, db, userContext, context, cancellationToken);
            if (result.IsFailure)
            {
                return CustomResults.Problem(result);
            }

            await transaction.CommitAsync(cancellationToken);
            if (result.Value.Items.Any(item => item.Outcome == Changed))
            {
                cache.Remove(StarterPool.CacheKey);
                cache.Remove(TaxonomySearchCounts.CacheKey);
                topicSuggestionInvalidator.Invalidate();
            }

            return Results.Ok(result.Value);
        }
    }

    private static async Task<Result<Response>> ProcessAsync(
        Request request,
        ApplicationDbContext db,
        IUserContext? applyingAdmin,
        HttpContext? context,
        CancellationToken cancellationToken)
    {
        bool isApply = applyingAdmin is not null;
        Guid[] ids = request.ItemIds.ToArray();
        IQueryable<Item> query = db.Items.Where(item => ids.Contains(item.Id));
        if (isApply && db.Database.IsNpgsql())
        {
            // Lock in ID order so the scope and previous state used for the audit cannot change while applying.
            query = db.Items.FromSqlInterpolated(
                $"""SELECT * FROM "Items" WHERE "Id" = ANY ({ids}) ORDER BY "Id" FOR UPDATE""");
        }
        else if (!isApply)
        {
            query = query.AsNoTracking();
        }

        Dictionary<Guid, Item> items = await query
            .Include(item => item.Category)
            .Include(item => item.NavigationKeyword1)
            .Include(item => item.NavigationKeyword2)
            .ToDictionaryAsync(item => item.Id, cancellationToken);

        foreach (Item item in items.Values)
        {
            if (!item.IsRepoManaged || item.IsPrivate || item.Category is not { IsPrivate: false } category
                || CategoryHelper.NameToSlug(category.Name) != request.Category
                || !MatchesPublicKeyword(item.NavigationKeyword1, request.NavigationKeyword1)
                || !MatchesPublicKeyword(item.NavigationKeyword2, request.NavigationKeyword2))
            {
                return Result.Failure<Response>(Error.Validation("Admin.SeedRetirementItemOutsideScope",
                    $"Item {item.Id} is not a public repo-managed item in the expected topic."));
            }
        }

        bool desiredState = request.IsRetired!.Value;
        Guid? adminUserId = Guid.TryParse(applyingAdmin?.UserId, out Guid adminId) ? adminId : null;
        string topic = $"{request.Category}/{request.NavigationKeyword1}/{request.NavigationKeyword2}";
        List<ItemOutcome> outcomes = new(ids.Length);
        foreach (Guid id in ids)
        {
            if (!items.TryGetValue(id, out Item? item))
            {
                outcomes.Add(new(id, "Missing"));
            }
            else if (item.IsRetired == desiredState)
            {
                outcomes.Add(new(id, "Unchanged"));
            }
            else if (!isApply)
            {
                outcomes.Add(new(id, "WouldChange"));
            }
            else
            {
                item.IsRetired = desiredState;
                db.Audits.Add(new Audit
                {
                    Id = Guid.NewGuid(),
                    Action = AuditAction.ItemUpdated,
                    UserId = adminUserId,
                    EntityId = id,
                    IpAddress = RequestMetadataHelper.GetClientIpAddress(context),
                    Metadata = new()
                    {
                        ["operation"] = "seed-retirement",
                        ["isRetired"] = desiredState ? "true" : "false",
                        ["topic"] = topic
                    }
                });

                outcomes.Add(new(id, Changed));
            }
        }

        if (isApply)
        {
            await db.SaveChangesAsync(cancellationToken);
        }

        return Result.Success(new Response(desiredState, outcomes));
    }

    private static bool MatchesPublicKeyword(Keyword? keyword, string slug) =>
        keyword is { IsPrivate: false }
        && string.Equals(keyword.Slug ?? KeywordHelper.NameToSlug(keyword.Name), slug, StringComparison.OrdinalIgnoreCase);

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<Request>, Validator>();
            services.TryAddSingleton<ITopicSuggestionInvalidator, NoOpTopicSuggestionInvalidator>();
        }
    }
}
