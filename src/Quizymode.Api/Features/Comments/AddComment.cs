using FluentValidation;
using Microsoft.Extensions.Options;
using Quizymode.Api.Shared.Options;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;

namespace Quizymode.Api.Features.Comments;

public static class AddComment
{
    public sealed record Request(
        Guid ItemId,
        string Text);

    public sealed record Response(
        string Id,
        Guid ItemId,
        string Text,
        string CreatedBy,
        string? CreatedByName,
        DateTime CreatedAt);

    public sealed class Validator : AbstractValidator<Request>
    {
        public Validator()
        {
            RuleFor(x => x.ItemId)
                .NotEqual(Guid.Empty)
                .WithMessage("ItemId is required");

            RuleFor(x => x.Text)
                .NotEmpty()
                .WithMessage("Comment text is required")
                .MaximumLength(2000)
                .WithMessage("Comment must not exceed 2000 characters");
        }
    }

    public sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapPost("comments", Handler)
                .WithTags("Comments")
                .WithSummary("Create a comment for an item")
                .RequireAuthorization()
                .Produces<Response>(StatusCodes.Status201Created)
                .Produces(StatusCodes.Status400BadRequest)
                .Produces(StatusCodes.Status404NotFound)
                .ProducesProblem(StatusCodes.Status429TooManyRequests)
                .RequireRateLimiting("content-writes");
        }

        private static async Task<IResult> Handler(
            Request request,
            IValidator<Request> validator,
            ApplicationDbContext db,
            IUserContext userContext,
            IAuditService auditService,
            IOptions<QuotaSettings> quotaOptions,
            ITextModerationService moderation,
            CancellationToken cancellationToken)
        {
            if (!userContext.IsAuthenticated || string.IsNullOrEmpty(userContext.UserId))
            {
                return CustomResults.Unauthorized();
            }

            var validationResult = await validator.ValidateAsync(request, cancellationToken);
            if (!validationResult.IsValid)
            {
                return Results.BadRequest(validationResult.Errors);
            }

            Result<Response> result = await HandleAsync(request, db, userContext, auditService, moderation, cancellationToken, quotaOptions.Value);

            return result.Match(
                value => Results.Created($"/api/comments/{value.Id}", value),
                failure => failure.Error.Type == ErrorType.NotFound
                    ? Results.NotFound()
                    : CustomResults.Problem(result));
        }
    }

    public static async Task<Result<Response>> HandleAsync(
        Request request,
        ApplicationDbContext db,
        IUserContext userContext,
        IAuditService auditService,
        ITextModerationService moderation,
        CancellationToken cancellationToken,
        QuotaSettings? quotas = null)
    {
        return await AddCommentHandler.HandleAsync(
            request,
            db,
            userContext,
            auditService,
            moderation,
            cancellationToken,
            quotas);
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<Request>, Validator>();
        }
    }
}

