using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Feedback;

/// <summary>
/// #978 rollback safety: after the migration, an older image that only knows the pre-migration columns can still insert
/// users and feedback, and those rows read back with the defaults. Requires Docker (see tests README).
/// </summary>
[Trait("Category", "Postgres")]
public sealed class FeedbackThankYouMigrationPostgresTests(PostgresContainerFixture fixture) : IClassFixture<PostgresContainerFixture>
{
    [SkippableFact]
    public async Task AC_978_PreMigrationColumnInserts_StillSucceed()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        Guid userId = Guid.NewGuid();
        Guid feedbackId = Guid.NewGuid();
        DateTime now = DateTime.SpecifyKind(new DateTime(2026, 12, 1, 12, 0, 0), DateTimeKind.Utc);

        await using (NpgsqlConnection connection = new(fixture.ConnectionString))
        {
            await connection.OpenAsync();
            await using NpgsqlCommand users = new(
                """
                INSERT INTO "Users" ("Id","Subject","Email","Name","LastLogin","CreatedAt","IsInternal")
                VALUES (@id,@subject,@email,@name,@ts,@ts,false)
                """,
                connection);
            users.Parameters.AddWithValue("id", userId);
            users.Parameters.AddWithValue("subject", $"old-image-{userId}");
            users.Parameters.AddWithValue("email", $"{userId:N}@example.com");
            users.Parameters.AddWithValue("name", $"old-{userId}");
            users.Parameters.AddWithValue("ts", now);
            await users.ExecuteNonQueryAsync();

            await using NpgsqlCommand feedback = new(
                """
                INSERT INTO "FeedbackSubmissions"
                    ("Id","Type","PageUrl","Details","Email","AdditionalKeywords","UserId","UserAgent","SessionId","CollectionId","Status","CreatedAt")
                VALUES (@id,'reportIssue','https://www.quizymode.com/','old image row',NULL,NULL,@userId,NULL,NULL,NULL,'New',@ts)
                """,
                connection);
            feedback.Parameters.AddWithValue("id", feedbackId);
            feedback.Parameters.AddWithValue("userId", userId);
            feedback.Parameters.AddWithValue("ts", now);
            await feedback.ExecuteNonQueryAsync();
        }

        await using ApplicationDbContext db = fixture.CreateDbContext();
        User user = await db.Users.AsNoTracking().SingleAsync(row => row.Id == userId);
        FeedbackSubmission submission = await db.FeedbackSubmissions.AsNoTracking().SingleAsync(row => row.Id == feedbackId);

        user.IsEmailVerified.Should().BeFalse();
        submission.ThankYouState.Should().BeNull();
        submission.ThankYouClaimToken.Should().BeNull();
        submission.ThankYouIssueNumber.Should().BeNull();
        submission.ThankYouAttempts.Should().BeNull();
        submission.ThankYouUpdatedAt.Should().BeNull();
        submission.Status.Should().Be(FeedbackStatus.New);
    }
}
