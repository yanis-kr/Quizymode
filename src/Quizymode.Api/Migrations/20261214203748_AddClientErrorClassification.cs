using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Quizymode.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddClientErrorClassification : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Origin",
                table: "ClientErrors",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "unknown");

            migrationBuilder.AddColumn<bool>(
                name: "Translated",
                table: "ClientErrors",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Impact",
                table: "ClientErrors",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                computedColumnSql: "CASE WHEN \"Source\" = 'boundary' THEN 'crash' ELSE 'background' END",
                stored: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Impact",
                table: "ClientErrors");

            migrationBuilder.DropColumn(
                name: "Origin",
                table: "ClientErrors");

            migrationBuilder.DropColumn(
                name: "Translated",
                table: "ClientErrors");
        }
    }
}
