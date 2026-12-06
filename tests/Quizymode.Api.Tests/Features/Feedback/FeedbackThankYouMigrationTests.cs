using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Quizymode.Api.Data;
using Quizymode.Api.Migrations;
using Xunit;

namespace Quizymode.Api.Tests.Features.Feedback;

/// <summary>#978: the thank-you delivery migration is additive and rollback-safe.</summary>
public sealed class FeedbackThankYouMigrationTests
{
    [Fact]
    public void AC_978_Migration_OnlyAddsNullableFeedbackColumns_AndAUsersFlagWithDefaultFalse()
    {
        AddFeedbackThankYouDelivery migration = new();

        migration.UpOperations.Should().NotBeEmpty().And.AllBeOfType<AddColumnOperation>();
        List<AddColumnOperation> columns = migration.UpOperations.Cast<AddColumnOperation>().ToList();

        columns.Where(column => column.Table == "FeedbackSubmissions").Select(column => column.Name).Should().BeEquivalentTo(
            "ThankYouState", "ThankYouClaimToken", "ThankYouIssueNumber", "ThankYouAttempts", "ThankYouUpdatedAt");
        columns.Where(column => column.Table == "FeedbackSubmissions").Should().OnlyContain(column =>
            column.IsNullable && column.DefaultValue == null && column.DefaultValueSql == null);

        AddColumnOperation flag = columns.Should().ContainSingle(column => column.Table == "Users").Subject;
        flag.Name.Should().Be("IsEmailVerified");
        flag.ClrType.Should().Be(typeof(bool));
        flag.IsNullable.Should().BeFalse();
        flag.DefaultValue.Should().Be(false, "an older image that does not know the column must still insert users");
        columns.Should().HaveCount(6);
    }

    [Fact]
    public void AC_978_ModelSnapshot_IsInSyncWithTheModel()
    {
        DbContextOptions<ApplicationDbContext> options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=127.0.0.1;Port=1;Database=unused;Username=u")
            .Options;
        using ApplicationDbContext db = new(options);

        db.Database.HasPendingModelChanges().Should().BeFalse();
    }
}
