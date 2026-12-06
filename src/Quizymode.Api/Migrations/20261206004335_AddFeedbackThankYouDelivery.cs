using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Quizymode.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddFeedbackThankYouDelivery : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsEmailVerified",
                table: "Users",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "ThankYouAttempts",
                table: "FeedbackSubmissions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ThankYouClaimToken",
                table: "FeedbackSubmissions",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ThankYouIssueNumber",
                table: "FeedbackSubmissions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ThankYouState",
                table: "FeedbackSubmissions",
                type: "character varying(16)",
                maxLength: 16,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "ThankYouUpdatedAt",
                table: "FeedbackSubmissions",
                type: "timestamp with time zone",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "IsEmailVerified",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "ThankYouAttempts",
                table: "FeedbackSubmissions");

            migrationBuilder.DropColumn(
                name: "ThankYouClaimToken",
                table: "FeedbackSubmissions");

            migrationBuilder.DropColumn(
                name: "ThankYouIssueNumber",
                table: "FeedbackSubmissions");

            migrationBuilder.DropColumn(
                name: "ThankYouState",
                table: "FeedbackSubmissions");

            migrationBuilder.DropColumn(
                name: "ThankYouUpdatedAt",
                table: "FeedbackSubmissions");
        }
    }
}
