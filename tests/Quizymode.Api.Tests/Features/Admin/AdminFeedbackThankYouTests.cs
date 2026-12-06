using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Shared.Email;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.Features.Admin.DailyDigest;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Admin;

/// <summary>#978: operator-only thank-you for a reviewed feedback submission, sent to the verified account email only.</summary>
public sealed class AdminFeedbackThankYouTests : DatabaseTestFixture, IAsyncLifetime
{
    private const string AccountEmail = "member-account@example.com";
    private const string TypedEmail = "typed-contact@example.com";
    private static readonly string[] AdminGroups = ["Admins"];
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private readonly RecordingEmailSender _email = new();
    private JwtHttpTestHost _host = null!;
    private string _admin = null!;

    private sealed record ThankYouResult(string Outcome, string? Reason);

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddScoped<IValidator<AdminFeedbackThankYou.ThankYouRequest>, AdminFeedbackThankYou.ThankYouValidator>();
                services.AddSingleton<IEmailSender>(_email);
            },
            app => new AdminFeedbackThankYou.Endpoint().MapEndpoint(app));
        _admin = _host.CreateToken("admin", "admin@example.com", AdminGroups);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<Guid> SeedAsync(
        bool signedIn = true,
        bool userExists = true,
        bool verified = true,
        string status = FeedbackStatus.Reviewed,
        string? accountEmail = AccountEmail)
    {
        Guid? userId = null;
        if (signedIn)
        {
            userId = Guid.NewGuid();
            if (userExists)
            {
                DbContext.Users.Add(new User
                {
                    Id = userId.Value, Subject = $"sub-{userId}", Email = accountEmail, Name = $"n-{userId}", IsEmailVerified = verified
                });
            }
        }

        FeedbackSubmission submission = new()
        {
            Id = Guid.NewGuid(),
            Type = "reportIssue",
            PageUrl = "https://www.quizymode.com/quiz",
            Details = "Please email attacker@example.com about this",
            Email = TypedEmail,
            UserId = userId,
            Status = status,
            CreatedAt = DateTime.UtcNow
        };
        DbContext.FeedbackSubmissions.Add(submission);
        await DbContext.SaveChangesAsync();
        DbContext.ChangeTracker.Clear();
        return submission.Id;
    }

    private async Task<HttpResponseMessage> PostAsync(Guid id, object body, string? token = "admin")
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(
            HttpMethod.Post, $"/admin/feedback/{id}/thank-you", token == "admin" ? _admin : token, JsonContent.Create(body));
        return await _host.Client.SendAsync(request);
    }

    private async Task<ThankYouResult> PostOkAsync(Guid id, object body)
    {
        using HttpResponseMessage response = await PostAsync(id, body);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<ThankYouResult>(Web))!;
    }

    private async Task<FeedbackSubmission> RowAsync(Guid id)
    {
        await using Quizymode.Api.Data.ApplicationDbContext db = CreateDbContext();
        return await db.FeedbackSubmissions.AsNoTracking().SingleAsync(row => row.Id == id);
    }

    // ---- AC2 ----

    [Theory]
    [InlineData("opened", "We opened a new public issue to track it")]
    [InlineData("linked", "We linked it to an existing public issue that tracks it")]
    public async Task AC_978_VerifiedSubmitter_GetsOneMessageAtTheAccountEmail_WithTheIssueLink(string kind, string wording)
    {
        Guid id = await SeedAsync();

        ThankYouResult outcome = await PostOkAsync(id, new { issueNumber = 4321, kind });

        outcome.Outcome.Should().Be("Sent");
        (string To, string Subject, string Body) sent = _email.RecipientSends.Should().ContainSingle().Subject;
        sent.To.Should().Be(AccountEmail);
        sent.Subject.Should().Be("Thanks for your Quizymode feedback");
        sent.Body.Should().Contain(wording).And.Contain("https://github.com/yanis-kr/Quizymode/issues/4321");
        sent.Body.Should().NotContain("attacker@example.com").And.NotContain(TypedEmail).And.NotContain(id.ToString());
        FeedbackSubmission row = await RowAsync(id);
        row.ThankYouState.Should().Be(FeedbackThankYouState.Sent);
        row.ThankYouIssueNumber.Should().Be(4321);
        row.ThankYouAttempts.Should().Be(1);
    }

    [Theory]
    [InlineData("anonymous")]
    [InlineData("accountMissing")]
    [InlineData("emailNotVerified")]
    [InlineData("noEmail")]
    public async Task AC_978_IneligibleSubmitter_IsSkippedWithoutSendOrWrite(string reason)
    {
        Guid id = reason switch
        {
            "anonymous" => await SeedAsync(signedIn: false),
            "accountMissing" => await SeedAsync(userExists: false),
            "emailNotVerified" => await SeedAsync(verified: false),
            _ => await SeedAsync(accountEmail: null)
        };

        ThankYouResult outcome = await PostOkAsync(id, new { issueNumber = 7, kind = "opened" });

        outcome.Should().Be(new ThankYouResult("Skipped", reason));
        _email.RecipientSends.Should().BeEmpty();
        FeedbackSubmission row = await RowAsync(id);
        row.ThankYouState.Should().BeNull();
        row.ThankYouIssueNumber.Should().BeNull();
    }

    [Theory]
    [InlineData(FeedbackStatus.New)]
    [InlineData(FeedbackStatus.Archived)]
    public async Task AC_978_NotReviewed_Returns409WithoutSend(string status)
    {
        Guid id = await SeedAsync(status: status);

        using HttpResponseMessage response = await PostAsync(id, new { issueNumber = 7, kind = "opened" });

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        _email.RecipientSends.Should().BeEmpty();
        (await RowAsync(id)).ThankYouState.Should().BeNull();
    }

    [Fact]
    public async Task AC_978_UnknownSubmission_Returns404_AndInvalidRequestReturns400()
    {
        Guid id = await SeedAsync();

        using HttpResponseMessage missing = await PostAsync(Guid.NewGuid(), new { issueNumber = 7, kind = "opened" });
        using HttpResponseMessage badKind = await PostAsync(id, new { issueNumber = 7, kind = "created" });
        using HttpResponseMessage badNumber = await PostAsync(id, new { issueNumber = 0, kind = "opened" });
        using HttpResponseMessage badReconcile = await PostAsync(id, new { issueNumber = 7, kind = "opened", reconcile = "force" });

        missing.StatusCode.Should().Be(HttpStatusCode.NotFound);
        badKind.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        badNumber.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        badReconcile.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        _email.RecipientSends.Should().BeEmpty();
    }

    // ---- AC3 ----

    [Fact]
    public async Task AC_978_RequestCannotSupplyTheRecipient()
    {
        Guid id = await SeedAsync();

        ThankYouResult outcome = await PostOkAsync(id, new
        {
            issueNumber = 12,
            kind = "opened",
            email = "attacker@example.com",
            recipient = "attacker@example.com",
            to = "attacker@example.com"
        });

        outcome.Outcome.Should().Be("Sent");
        _email.RecipientSends.Should().ContainSingle().Which.To.Should().Be(AccountEmail);
    }

    [Fact]
    public async Task AC_978_ThankYou_Requires_FeedbackOperatorOrAdmin()
    {
        Guid id = await SeedAsync();
        string member = _host.CreateToken("member", "member@example.com");

        using HttpResponseMessage anonymous = await PostAsync(id, new { issueNumber = 1, kind = "opened" }, token: null);
        using HttpResponseMessage forbidden = await PostAsync(id, new { issueNumber = 1, kind = "opened" }, token: member);

        anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        forbidden.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        _email.RecipientSends.Should().BeEmpty();
    }

    // ---- AC4 ----

    [Fact]
    public async Task AC_978_ConcurrentApply_SendsOnce_AndRetryAfterSuccessIsAlreadySent()
    {
        Guid id = await SeedAsync();
        _email.RecipientGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        Task<HttpResponseMessage> first = PostAsync(id, new { issueNumber = 50, kind = "opened" });
        for (int i = 0; i < 200 && _email.RecipientSends.Count == 0; i++)
        {
            await Task.Delay(25);
        }

        _email.RecipientSends.Should().ContainSingle("the first call holds the claim while its send is in flight");
        using (HttpResponseMessage second = await PostAsync(id, new { issueNumber = 50, kind = "opened" }))
        {
            second.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        _email.RecipientGate.SetResult();
        using (HttpResponseMessage firstResponse = await first)
        {
            firstResponse.StatusCode.Should().Be(HttpStatusCode.OK);
        }

        ThankYouResult retry = await PostOkAsync(id, new { issueNumber = 50, kind = "opened" });

        retry.Outcome.Should().Be("AlreadySent");
        _email.RecipientSends.Should().HaveCount(1);
        (await RowAsync(id)).ThankYouAttempts.Should().Be(1);
    }

    [Fact]
    public async Task AC_978_AmbiguousOutcome_BlocksResend_UntilMarkSent()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.Ambiguous;

        (await PostOkAsync(id, new { issueNumber = 9, kind = "linked" })).Outcome.Should().Be("Ambiguous");
        _email.RecipientOutcome = EmailSendOutcome.Sent;
        using (HttpResponseMessage blocked = await PostAsync(id, new { issueNumber = 9, kind = "linked" }))
        {
            blocked.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Ambiguous);
        _email.RecipientSends.Should().HaveCount(1);

        ThankYouResult reconciled = await PostOkAsync(id, new { issueNumber = 9, kind = "linked", reconcile = "markSent" });

        reconciled.Should().Be(new ThankYouResult("Sent", "reconciled"));
        _email.RecipientSends.Should().HaveCount(1, "markSent records the delivery without sending");
        (await PostOkAsync(id, new { issueNumber = 9, kind = "linked" })).Outcome.Should().Be("AlreadySent");
        _email.RecipientSends.Should().HaveCount(1);
    }

    [Fact]
    public async Task AC_978_AmbiguousOutcome_AllowResend_SendsExactlyOnceMore()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.Ambiguous;
        await PostOkAsync(id, new { issueNumber = 9, kind = "opened" });
        _email.RecipientOutcome = EmailSendOutcome.Sent;

        ThankYouResult resent = await PostOkAsync(id, new { issueNumber = 9, kind = "opened", reconcile = "allowResend" });

        resent.Outcome.Should().Be("Sent");
        _email.RecipientSends.Should().HaveCount(2);
        FeedbackSubmission row = await RowAsync(id);
        row.ThankYouState.Should().Be(FeedbackThankYouState.Sent);
        row.ThankYouAttempts.Should().Be(2);
    }

    [Fact]
    public async Task AC_978_Reconcile_IsRefusedUnlessSendingOrAmbiguous()
    {
        Guid id = await SeedAsync();

        using (HttpResponseMessage fresh = await PostAsync(id, new { issueNumber = 3, kind = "opened", reconcile = "markSent" }))
        {
            fresh.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        await PostOkAsync(id, new { issueNumber = 3, kind = "opened" });
        (await PostOkAsync(id, new { issueNumber = 3, kind = "opened", reconcile = "allowResend" }))
            .Should().Be(new ThankYouResult("AlreadySent", "reconciled"), "a delivered thank-you is reported, never resent");
        using (HttpResponseMessage otherIssue = await PostAsync(id, new { issueNumber = 4, kind = "opened", reconcile = "markSent" }))
        {
            otherIssue.StatusCode.Should().Be(HttpStatusCode.Conflict);
            (await ProblemTitleAsync(otherIssue)).Should().Be("Admin.Feedback.ThankYou.NothingToReconcile");
        }

        _email.RecipientSends.Should().HaveCount(1);
    }

    [Fact]
    public async Task AC_1030_MarkSentOnASentRow_ForTheSameIssue_IsAlreadySent_WithoutAWrite()
    {
        Guid id = await SeedAsync();
        await PostOkAsync(id, new { issueNumber = 12, kind = "opened" });
        FeedbackSubmission before = await RowAsync(id);

        ThankYouResult again = await PostOkAsync(id, new { issueNumber = 12, kind = "opened", reconcile = "markSent" });

        again.Should().Be(new ThankYouResult("AlreadySent", "reconciled"));
        FeedbackSubmission after = await RowAsync(id);
        after.ThankYouState.Should().Be(FeedbackThankYouState.Sent);
        after.ThankYouAttempts.Should().Be(before.ThankYouAttempts);
        after.ThankYouUpdatedAt.Should().Be(before.ThankYouUpdatedAt);
        _email.RecipientSends.Should().HaveCount(1);
    }

    [Fact]
    public async Task AC_1030_MarkSentOnAFailedRow_Is409NothingToReconcile_AndStaysFailed()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.PreDeliveryFailure;
        (await PostOkAsync(id, new { issueNumber = 7, kind = "opened" })).Outcome.Should().Be("Failed");

        using HttpResponseMessage response = await PostAsync(id, new { issueNumber = 7, kind = "opened", reconcile = "markSent" });

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await ProblemTitleAsync(response)).Should().Be("Admin.Feedback.ThankYou.NothingToReconcile");
        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Failed);
    }

    [Theory]
    [InlineData(nameof(EmailSendOutcome.PreDeliveryFailure), "preDeliveryFailure")]
    [InlineData(nameof(EmailSendOutcome.NotConfigured), "notConfigured")]
    public async Task AC_978_KnownPreDeliveryFailure_RetriesOnce_WithTheSameIssueOnly(string failure, string reason)
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = Enum.Parse<EmailSendOutcome>(failure);

        (await PostOkAsync(id, new { issueNumber = 21, kind = "opened" })).Should().Be(new ThankYouResult("Failed", reason));
        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Failed);

        _email.RecipientOutcome = EmailSendOutcome.Sent;
        using (HttpResponseMessage otherIssue = await PostAsync(id, new { issueNumber = 22, kind = "opened" }))
        {
            otherIssue.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        (await PostOkAsync(id, new { issueNumber = 21, kind = "opened" })).Outcome.Should().Be("Sent");
        (await PostOkAsync(id, new { issueNumber = 21, kind = "opened" })).Outcome.Should().Be("AlreadySent");
        _email.RecipientSends.Should().HaveCount(2);
        FeedbackSubmission row = await RowAsync(id);
        row.ThankYouAttempts.Should().Be(2);
        row.Status.Should().Be(FeedbackStatus.Reviewed);
    }

    [Fact]
    public async Task AC_978_StaleSendingClaim_Needs_Reconcile()
    {
        Guid id = await SeedAsync();
        await DbContext.FeedbackSubmissions.Where(row => row.Id == id).ExecuteUpdateAsync(set => set
            .SetProperty(row => row.ThankYouState, FeedbackThankYouState.Sending)
            .SetProperty(row => row.ThankYouClaimToken, (Guid?)Guid.NewGuid())
            .SetProperty(row => row.ThankYouIssueNumber, (int?)5)
            .SetProperty(row => row.ThankYouAttempts, (int?)1));

        using (HttpResponseMessage blocked = await PostAsync(id, new { issueNumber = 5, kind = "opened" }))
        {
            blocked.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        (await PostOkAsync(id, new { issueNumber = 5, kind = "opened", reconcile = "markSent" })).Outcome.Should().Be("Sent");
        _email.RecipientSends.Should().BeEmpty();
    }

    // ---- #1030: stale window, reconcile before eligibility, problem codes ----

    private async Task SetSendingAsync(Guid id, int issueNumber, DateTime? updatedAt, Guid token)
    {
        await DbContext.FeedbackSubmissions.Where(row => row.Id == id).ExecuteUpdateAsync(set => set
            .SetProperty(row => row.ThankYouState, FeedbackThankYouState.Sending)
            .SetProperty(row => row.ThankYouClaimToken, (Guid?)token)
            .SetProperty(row => row.ThankYouIssueNumber, (int?)issueNumber)
            .SetProperty(row => row.ThankYouAttempts, (int?)1)
            .SetProperty(row => row.ThankYouUpdatedAt, updatedAt));
    }

    private async Task MakeIneligibleAsync(Guid id)
    {
        Guid userId = (await RowAsync(id)).UserId!.Value;
        await DbContext.Users.Where(user => user.Id == userId).ExecuteUpdateAsync(set => set.SetProperty(user => user.IsEmailVerified, false));
    }

    private static async Task<string?> ProblemTitleAsync(HttpResponseMessage response)
    {
        using JsonDocument problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return problem.RootElement.TryGetProperty("title", out JsonElement title) ? title.GetString() : null;
    }

    [Theory]
    [InlineData("markSent")]
    [InlineData("allowResend")]
    public async Task AC_1030_ReconcileOfAFreshSendingRow_Is409ReconcileTooEarly_AndChangesNothing(string reconcile)
    {
        Guid id = await SeedAsync();
        Guid token = Guid.NewGuid();
        DateTime claimedAt = DateTime.UtcNow.AddMinutes(-1);
        await SetSendingAsync(id, 5, claimedAt, token);

        using HttpResponseMessage response = await PostAsync(id, new { issueNumber = 5, kind = "opened", reconcile });

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await ProblemTitleAsync(response)).Should().Be("Admin.Feedback.ThankYou.ReconcileTooEarly");
        FeedbackSubmission row = await RowAsync(id);
        row.ThankYouState.Should().Be(FeedbackThankYouState.Sending);
        row.ThankYouClaimToken.Should().Be(token, "a send still in flight must be able to write its final state");
        row.ThankYouAttempts.Should().Be(1);
        _email.RecipientSends.Should().BeEmpty();
    }

    [Theory]
    [InlineData("markSent", "Sent", 0)]
    [InlineData("allowResend", "Sent", 1)]
    public async Task AC_1030_ReconcileOfASendingRowOlderThanTheWindow_Succeeds(string reconcile, string outcome, int sends)
    {
        Guid id = await SeedAsync();
        await SetSendingAsync(id, 5, DateTime.UtcNow - AdminFeedbackThankYou.ReconcileStaleWindow - TimeSpan.FromMinutes(1), Guid.NewGuid());

        (await PostOkAsync(id, new { issueNumber = 5, kind = "opened", reconcile })).Outcome.Should().Be(outcome);

        _email.RecipientSends.Should().HaveCount(sends);
        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Sent);
    }

    [Fact]
    public async Task AC_1030_AnAmbiguousRowInsideTheWindow_CanStillBeReconciled()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.Ambiguous;
        await PostOkAsync(id, new { issueNumber = 9, kind = "opened" });

        (await PostOkAsync(id, new { issueNumber = 9, kind = "opened", reconcile = "markSent" })).Should().Be(new ThankYouResult("Sent", "reconciled"));
    }

    [Fact]
    public async Task AC_1030_AnInFlightSend_StillWritesItsFinalState_AfterATooEarlyReconcile()
    {
        Guid id = await SeedAsync();
        Guid token = Guid.NewGuid();
        await SetSendingAsync(id, 5, DateTime.UtcNow, token);

        using (HttpResponseMessage early = await PostAsync(id, new { issueNumber = 5, kind = "opened", reconcile = "allowResend" }))
        {
            early.StatusCode.Should().Be(HttpStatusCode.Conflict);
        }

        // The in-flight send finishes: its final write matches on the unchanged claim token.
        int written = await DbContext.FeedbackSubmissions
            .Where(row => row.Id == id && row.ThankYouClaimToken == token)
            .ExecuteUpdateAsync(set => set.SetProperty(row => row.ThankYouState, FeedbackThankYouState.Sent));
        written.Should().Be(1);
        (await PostOkAsync(id, new { issueNumber = 5, kind = "opened" })).Outcome.Should().Be("AlreadySent");
        _email.RecipientSends.Should().BeEmpty();
    }

    [Fact]
    public async Task AC_1030_MarkSent_RecordsSent_WhateverTheAccountState()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.Ambiguous;
        await PostOkAsync(id, new { issueNumber = 9, kind = "opened" });
        await MakeIneligibleAsync(id);

        (await PostOkAsync(id, new { issueNumber = 9, kind = "opened", reconcile = "markSent" })).Should().Be(new ThankYouResult("Sent", "reconciled"));

        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Sent);
        _email.RecipientSends.Should().HaveCount(1);
    }

    [Fact]
    public async Task AC_1030_AllowResend_OnANowIneligibleRow_MovesItToFailed_AndSkipsWithoutEmail()
    {
        Guid id = await SeedAsync();
        _email.RecipientOutcome = EmailSendOutcome.Ambiguous;
        await PostOkAsync(id, new { issueNumber = 9, kind = "opened" });
        await MakeIneligibleAsync(id);
        _email.RecipientOutcome = EmailSendOutcome.Sent;

        (await PostOkAsync(id, new { issueNumber = 9, kind = "opened", reconcile = "allowResend" })).Should().Be(new ThankYouResult("Skipped", "emailNotVerified"));

        (await RowAsync(id)).ThankYouState.Should().Be(FeedbackThankYouState.Failed);
        _email.RecipientSends.Should().HaveCount(1, "only the original ambiguous attempt");
        (await PostOkAsync(id, new { issueNumber = 9, kind = "opened" })).Outcome.Should().Be("Skipped");
        _email.RecipientSends.Should().HaveCount(1);
    }

    [Fact]
    public async Task AC_1030_ReconcileWithNothingToReconcile_Is409WithItsCode_EvenForAnIneligibleSubmitter()
    {
        Guid id = await SeedAsync(signedIn: false);

        using HttpResponseMessage response = await PostAsync(id, new { issueNumber = 3, kind = "opened", reconcile = "markSent" });

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await ProblemTitleAsync(response)).Should().Be("Admin.Feedback.ThankYou.NothingToReconcile");
    }
}
