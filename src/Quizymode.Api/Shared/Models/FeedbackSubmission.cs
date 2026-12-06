namespace Quizymode.Api.Shared.Models;

public sealed class FeedbackSubmission
{
    public Guid Id { get; set; }

    public string Type { get; set; } = string.Empty;

    public string PageUrl { get; set; } = string.Empty;

    public string Details { get; set; } = string.Empty;

    public string? Email { get; set; }

    public string? AdditionalKeywords { get; set; }

    public Guid? UserId { get; set; }

    public string? UserAgent { get; set; }

    /// <summary>Analytics session the submission was sent from, when known (ANALYTICS-006).</summary>
    public string? SessionId { get; set; }

    /// <summary>
    /// Collection named by a collection report. Deliberately not a foreign key, so the report outlives the collection.
    /// </summary>
    public Guid? CollectionId { get; set; }

    /// <summary>Triage state: New, Reviewed, or Archived (see <see cref="FeedbackStatus"/>).</summary>
    public string Status { get; set; } = FeedbackStatus.New;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Thank-you delivery state (#978): null, Sending, Sent, Failed, or Ambiguous (see <see cref="FeedbackThankYouState"/>).</summary>
    public string? ThankYouState { get; set; }

    /// <summary>Token of the claim that owns the current send; finalization only updates the row while it still matches.</summary>
    public Guid? ThankYouClaimToken { get; set; }

    /// <summary>Public GitHub issue the thank-you links to. A later claim must use the same number.</summary>
    public int? ThankYouIssueNumber { get; set; }

    public int? ThankYouAttempts { get; set; }

    public DateTime? ThankYouUpdatedAt { get; set; }
}

/// <summary>Values of <see cref="FeedbackSubmission.ThankYouState"/> (#978).</summary>
public static class FeedbackThankYouState
{
    public const string Sending = "Sending";
    public const string Sent = "Sent";
    public const string Failed = "Failed";
    public const string Ambiguous = "Ambiguous";
}
