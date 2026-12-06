using System.Globalization;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Email;
using Quizymode.Api.Shared.Http;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin;

/// <summary>
/// Operator-only thank-you for a reviewed feedback submission (#978). The recipient is resolved here from the stored
/// submitter user id and that account's verified email; the request cannot supply it, and the typed contact email is
/// never read. One atomic claim per submission keeps concurrent or repeated calls from sending a second message, and an
/// ambiguous SMTP outcome blocks any resend until the operator reconciles it.
/// </summary>
internal static class AdminFeedbackThankYou
{
    public const string Subject = "Thanks for your Quizymode feedback";
    public const string IssueUrlPrefix = "https://github.com/yanis-kr/Quizymode/issues/";

    public const string KindOpened = "opened";
    public const string KindLinked = "linked";
    public const string ReconcileMarkSent = "markSent";
    public const string ReconcileAllowResend = "allowResend";

    public const string OutcomeSent = "Sent";
    public const string OutcomeAlreadySent = "AlreadySent";
    public const string OutcomeSkipped = "Skipped";
    public const string OutcomeFailed = "Failed";
    public const string OutcomeAmbiguous = "Ambiguous";

    /// <summary>
    /// A Sending row younger than this may still be inside its SMTP call (60 s timeout), so a reconcile is refused until it
    /// is older (#1030). A Sending row with no timestamp counts as stale.
    /// </summary>
    public static readonly TimeSpan ReconcileStaleWindow = TimeSpan.FromMinutes(15);

    /// <param name="IssueNumber">Public GitHub issue the submission was opened as or linked to.</param>
    /// <param name="Kind"><c>opened</c> or <c>linked</c>; selects the wording.</param>
    /// <param name="Reconcile">Optional, only for a Sending or Ambiguous row: <c>markSent</c> or <c>allowResend</c>.</param>
    internal sealed record ThankYouRequest(int IssueNumber, string? Kind, string? Reconcile);

    /// <param name="Outcome">Sent, AlreadySent, Skipped, Failed, or Ambiguous.</param>
    /// <param name="Reason">Why, for Skipped, Failed, Ambiguous and reconciled results.</param>
    internal sealed record ThankYouResponse(string Outcome, string? Reason);

    internal sealed class ThankYouValidator : AbstractValidator<ThankYouRequest>
    {
        public ThankYouValidator()
        {
            RuleFor(x => x.IssueNumber)
                .GreaterThanOrEqualTo(1)
                .WithMessage("IssueNumber must be at least 1.");
            RuleFor(x => x.Kind)
                .Must(kind => kind is KindOpened or KindLinked)
                .WithMessage("Kind must be opened or linked.");
            RuleFor(x => x.Reconcile)
                .Must(reconcile => reconcile is null or ReconcileMarkSent or ReconcileAllowResend)
                .WithMessage("Reconcile must be markSent or allowResend when given.");
        }
    }

    internal sealed class Endpoint : IEndpoint
    {
        public void MapEndpoint(IEndpointRouteBuilder app)
        {
            app.MapPost("admin/feedback/{id:guid}/thank-you", Handler)
                .WithTags("Admin")
                .WithSummary("Send the fixed thank-you email for a reviewed feedback submission (feedback operators and admins)")
                .WithDescription("Sends at most one thank-you to the signed-in submitter's verified account email, linking the public GitHub issue. Anonymous, unknown or unverified submitters are skipped. 409 when the submission is not Reviewed, a send is in progress or ambiguous (reconcile with markSent or allowResend), or the issue number differs from the claimed one.")
                .RequireAuthorization(Quizymode.Api.StartupExtensions.StartupExtensions.AdminFeedbackPolicy)
                .Produces<ThankYouResponse>(StatusCodes.Status200OK)
                .ProducesProblem(StatusCodes.Status400BadRequest)
                .ProducesProblem(StatusCodes.Status404NotFound)
                .ProducesProblem(StatusCodes.Status409Conflict);
        }

        private static async Task<IResult> Handler(
            Guid id,
            ThankYouRequest request,
            IValidator<ThankYouRequest> validator,
            ApplicationDbContext db,
            IEmailSender emailSender,
            ILogger<Endpoint> logger,
            CancellationToken cancellationToken)
        {
            FluentValidation.Results.ValidationResult validation = await validator.ValidateAsync(request, cancellationToken);
            if (!validation.IsValid)
            {
                return Results.BadRequest(validation.Errors);
            }

            Result<ThankYouResponse> result = await HandleAsync(
                id, request, db, emailSender, logger, cancellationToken);

            return result.Match(value => Results.Ok(value), error => CustomResults.Problem(result));
        }
    }

    public sealed class FeatureRegistration : IFeatureRegistration
    {
        public void AddToServiceCollection(IServiceCollection services, IConfiguration configuration)
        {
            services.AddScoped<IValidator<ThankYouRequest>, ThankYouValidator>();
        }
    }

    /// <summary>The fixed plain-text body: wording and the issue link only, built from the integer.</summary>
    internal static string BuildBody(int issueNumber, string kind)
    {
        string sentence = kind == KindLinked
            ? "We linked it to an existing public issue that tracks it:"
            : "We opened a new public issue to track it:";
        string url = IssueUrlPrefix + issueNumber.ToString(CultureInfo.InvariantCulture);
        return $"Hi,\n\nThank you for your Quizymode feedback. {sentence}\n{url}\n\nYou can follow progress there.\n\nThe Quizymode team\n";
    }

    internal static async Task<Result<ThankYouResponse>> HandleAsync(
        Guid id,
        ThankYouRequest request,
        ApplicationDbContext db,
        IEmailSender emailSender,
        ILogger logger,
        CancellationToken cancellationToken)
    {
        var row = await db.FeedbackSubmissions
            .AsNoTracking()
            .Where(submission => submission.Id == id)
            .Select(submission => new { submission.Status, submission.UserId, submission.ThankYouState, submission.ThankYouIssueNumber, submission.ThankYouUpdatedAt })
            .FirstOrDefaultAsync(cancellationToken);
        if (row is null)
        {
            return Result.Failure<ThankYouResponse>(Error.NotFound("Admin.Feedback.NotFound", "Feedback submission not found."));
        }

        if (row.Status != FeedbackStatus.Reviewed)
        {
            return Conflict("Admin.Feedback.ThankYou.NotReviewed", "The submission must be Reviewed before a thank-you is sent.");
        }

        int issueNumber = request.IssueNumber;
        DateTime now = DateTime.UtcNow;

        // Reconcile runs before the eligibility checks (#1030): markSent records Sent whatever the account state, and
        // allowResend moves the row to Failed before the checks below decide whether a new send happens at all.
        if (request.Reconcile is not null)
        {
            // Already delivered for this issue (for example a repeated markSent): report it as AlreadySent, so a caller
            // never mistakes NothingToReconcile (Failed, no state, another issue) for a delivered thank-you.
            if (row.ThankYouState == FeedbackThankYouState.Sent && row.ThankYouIssueNumber == issueNumber)
            {
                return Result.Success(new ThankYouResponse(OutcomeAlreadySent, "reconciled"));
            }

            bool reconcilable = row.ThankYouState is FeedbackThankYouState.Ambiguous or FeedbackThankYouState.Sending
                && row.ThankYouIssueNumber == issueNumber;
            if (!reconcilable)
            {
                return Conflict(
                    "Admin.Feedback.ThankYou.NothingToReconcile",
                    "Only a Sending or Ambiguous thank-you for the same issue number can be reconciled.");
            }

            DateTime staleBefore = now - ReconcileStaleWindow;
            if (row.ThankYouState == FeedbackThankYouState.Sending && row.ThankYouUpdatedAt is { } claimedAt && claimedAt > staleBefore)
            {
                return Conflict(
                    "Admin.Feedback.ThankYou.ReconcileTooEarly",
                    "A thank-you send may still be in progress. Reconcile after 15 minutes if it is still Sending.");
            }

            string reconciledState = request.Reconcile == ReconcileMarkSent ? FeedbackThankYouState.Sent : FeedbackThankYouState.Failed;
            int reconciled = await db.FeedbackSubmissions
                .Where(submission => submission.Id == id
                    && submission.ThankYouIssueNumber == issueNumber
                    && (submission.ThankYouState == FeedbackThankYouState.Ambiguous
                        || (submission.ThankYouState == FeedbackThankYouState.Sending
                            && (submission.ThankYouUpdatedAt == null || submission.ThankYouUpdatedAt <= staleBefore))))
                .ExecuteUpdateAsync(
                    set => set
                        .SetProperty(submission => submission.ThankYouState, reconciledState)
                        .SetProperty(submission => submission.ThankYouClaimToken, (Guid?)null)
                        .SetProperty(submission => submission.ThankYouUpdatedAt, (DateTime?)now),
                    cancellationToken);
            if (reconciled == 0)
            {
                return Conflict("Admin.Feedback.ThankYou.ReconcileRaced", "The thank-you state changed; read it again before reconciling.");
            }

            logger.LogInformation("Feedback thank-you for {FeedbackId} reconciled as {State}", id, reconciledState);
            if (request.Reconcile == ReconcileMarkSent)
            {
                return Result.Success(new ThankYouResponse(OutcomeSent, "reconciled"));
            }
        }

        // Recipient: only the stored submitter's account email, and only when the token said it was verified.
        if (row.UserId is null)
        {
            return Skipped("anonymous");
        }

        var account = await db.Users
            .AsNoTracking()
            .Where(user => user.Id == row.UserId)
            .Select(user => new { user.Email, user.IsEmailVerified })
            .FirstOrDefaultAsync(cancellationToken);
        if (account is null)
        {
            return Skipped("accountMissing");
        }

        if (!account.IsEmailVerified)
        {
            return Skipped("emailNotVerified");
        }

        if (string.IsNullOrWhiteSpace(account.Email))
        {
            return Skipped("noEmail");
        }

        // One atomic claim: only a never-tried or known-failed row for this issue number moves to Sending.
        Guid token = Guid.NewGuid();
        int claimed = await db.FeedbackSubmissions
            .Where(submission => submission.Id == id
                && submission.Status == FeedbackStatus.Reviewed
                && (submission.ThankYouState == null || submission.ThankYouState == FeedbackThankYouState.Failed)
                && (submission.ThankYouIssueNumber == null || submission.ThankYouIssueNumber == issueNumber))
            .ExecuteUpdateAsync(
                set => set
                    .SetProperty(submission => submission.ThankYouState, FeedbackThankYouState.Sending)
                    .SetProperty(submission => submission.ThankYouClaimToken, (Guid?)token)
                    .SetProperty(submission => submission.ThankYouIssueNumber, (int?)issueNumber)
                    .SetProperty(submission => submission.ThankYouAttempts, submission => (submission.ThankYouAttempts ?? 0) + 1)
                    .SetProperty(submission => submission.ThankYouUpdatedAt, (DateTime?)now),
                cancellationToken);
        if (claimed == 0)
        {
            return await DescribeLostClaimAsync(id, issueNumber, db, cancellationToken);
        }

        EmailSendOutcome outcome = await emailSender.SendToRecipientAsync(
            account.Email, Subject, BuildBody(issueNumber, request.Kind!), cancellationToken);

        string finalState = outcome switch
        {
            EmailSendOutcome.Sent => FeedbackThankYouState.Sent,
            EmailSendOutcome.NotConfigured or EmailSendOutcome.PreDeliveryFailure => FeedbackThankYouState.Failed,
            _ => FeedbackThankYouState.Ambiguous
        };

        // The send already happened: record it even if the caller has gone.
        DateTime finishedAt = DateTime.UtcNow;
        await db.FeedbackSubmissions
            .Where(submission => submission.Id == id && submission.ThankYouClaimToken == token)
            .ExecuteUpdateAsync(
                set => set
                    .SetProperty(submission => submission.ThankYouState, finalState)
                    .SetProperty(submission => submission.ThankYouUpdatedAt, (DateTime?)finishedAt),
                CancellationToken.None);

        logger.LogInformation("Feedback thank-you for {FeedbackId}: {State}", id, finalState);

        return outcome switch
        {
            EmailSendOutcome.Sent => Result.Success(new ThankYouResponse(OutcomeSent, null)),
            EmailSendOutcome.NotConfigured => Result.Success(new ThankYouResponse(OutcomeFailed, "notConfigured")),
            EmailSendOutcome.PreDeliveryFailure => Result.Success(new ThankYouResponse(OutcomeFailed, "preDeliveryFailure")),
            _ => Result.Success(new ThankYouResponse(OutcomeAmbiguous, "deliveryUncertain"))
        };
    }

    private static async Task<Result<ThankYouResponse>> DescribeLostClaimAsync(
        Guid id,
        int issueNumber,
        ApplicationDbContext db,
        CancellationToken cancellationToken)
    {
        var current = await db.FeedbackSubmissions
            .AsNoTracking()
            .Where(submission => submission.Id == id)
            .Select(submission => new { submission.Status, submission.ThankYouState, submission.ThankYouIssueNumber })
            .FirstOrDefaultAsync(cancellationToken);
        if (current is null)
        {
            return Result.Failure<ThankYouResponse>(Error.NotFound("Admin.Feedback.NotFound", "Feedback submission not found."));
        }

        if (current.ThankYouState == FeedbackThankYouState.Sent)
        {
            return Result.Success(new ThankYouResponse(OutcomeAlreadySent, null));
        }

        if (current.Status != FeedbackStatus.Reviewed)
        {
            return Conflict("Admin.Feedback.ThankYou.NotReviewed", "The submission must be Reviewed before a thank-you is sent.");
        }

        if (current.ThankYouIssueNumber is not null && current.ThankYouIssueNumber != issueNumber)
        {
            return Conflict(
                "Admin.Feedback.ThankYou.IssueMismatch",
                "A thank-you for a different issue number was already claimed for this submission.");
        }

        return Conflict(
            "Admin.Feedback.ThankYou.NeedsReconcile",
            "A thank-you is being sent or its delivery is uncertain. Reconcile with markSent if it arrived, or allowResend to send again.");
    }

    private static Result<ThankYouResponse> Skipped(string reason) =>
        Result.Success(new ThankYouResponse(OutcomeSkipped, reason));

    private static Result<ThankYouResponse> Conflict(string code, string description) =>
        Result.Failure<ThankYouResponse>(Error.Conflict(code, description));
}
