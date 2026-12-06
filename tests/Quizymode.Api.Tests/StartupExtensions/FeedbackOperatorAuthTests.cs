using FluentAssertions;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Shared.Email;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.Features.Admin.DailyDigest;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using AuthStartup = Quizymode.Api.StartupExtensions.StartupExtensions;
using Quizymode.Api.StartupExtensions;

namespace Quizymode.Api.Tests.StartupExtensions;

public sealed class FeedbackOperatorAuthTests
{
    private const string Issuer = "https://cognito-idp.test.invalid/test";
    private const string WebClient = "web-client";
    private const string OperatorClient = "operator-client";

    [Theory]
    [InlineData(OperatorClient, "FeedbackOperators", "id", true, HttpStatusCode.OK, HttpStatusCode.Unauthorized)]
    [InlineData(OperatorClient, "Admins", "id", true, HttpStatusCode.Forbidden, HttpStatusCode.Unauthorized)]
    [InlineData(OperatorClient, "feedbackoperators", "id", true, HttpStatusCode.Forbidden, HttpStatusCode.Unauthorized)]
    [InlineData(OperatorClient, "FeedbackOperators", "access", true, HttpStatusCode.Forbidden, HttpStatusCode.Unauthorized)]
    [InlineData(OperatorClient, "FeedbackOperators", "id", false, HttpStatusCode.Unauthorized, HttpStatusCode.Unauthorized)]
    [InlineData(WebClient, "Admins", "id", true, HttpStatusCode.OK, HttpStatusCode.OK)]
    [InlineData(WebClient, "FeedbackOperators", "id", true, HttpStatusCode.Forbidden, HttpStatusCode.OK)]
    public async Task OperatorIdentityIsBoundToFeedback(
        string audience, string group, string use, bool configureOperator,
        HttpStatusCode expectedFeedback, HttpStatusCode expectedSignedIn)
    {
        WebApplicationBuilder builder = WebApplication.CreateBuilder();
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Authentication:Cognito:Authority"] = Issuer,
            ["Authentication:Cognito:ClientId"] = WebClient,
            [AuthStartup.FeedbackOperatorClientIdKey] = configureOperator ? OperatorClient : null,
        });

        SymmetricSecurityKey key = new(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        builder.AddAuthenticationServices();
        foreach (string scheme in new[] { JwtBearerDefaults.AuthenticationScheme, AuthStartup.FeedbackOperatorScheme })
        {
            builder.Services.PostConfigure<JwtBearerOptions>(scheme, options =>
            {
                options.ConfigurationManager = null;
                options.TokenValidationParameters.IssuerSigningKey = key;
            });
        }
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using WebApplication app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapGet("/probe/feedback", () => Results.Ok()).RequireAuthorization(AuthStartup.AdminFeedbackPolicy);
        app.MapGet("/probe/signed-in", () => Results.Ok()).RequireAuthorization();
        await app.StartAsync();

        JwtSecurityToken token = new(Issuer, audience,
            [new Claim("sub", "operator-test"), new Claim("cognito:groups", group), new Claim("token_use", use)],
            expires: DateTime.UtcNow.AddMinutes(5),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        string address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        using HttpClient client = new() { BaseAddress = new Uri(address) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", new JwtSecurityTokenHandler().WriteToken(token));
        using HttpResponseMessage feedback = await client.GetAsync("/probe/feedback");
        using HttpResponseMessage signedIn = await client.GetAsync("/probe/signed-in");
        Assert.Equal(expectedFeedback, feedback.StatusCode);
        Assert.Equal(expectedSignedIn, signedIn.StatusCode);
    }

    [Fact]
    public void AllFourAdminFeedbackRoutes_RequireTheFeedbackPolicy()
    {
        WebApplicationBuilder builder = WebApplication.CreateBuilder();
        builder.Services.AddScoped<IValidator<AdminFeedback.UpdateStatusRequest>, AdminFeedback.UpdateStatusValidator>();
        builder.Services.AddScoped<IValidator<AdminFeedbackThankYou.ThankYouRequest>, AdminFeedbackThankYou.ThankYouValidator>();
        builder.Services.AddScoped(_ => new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>().UseNpgsql("Host=127.0.0.1;Port=1").Options));
        builder.Services.AddSingleton<IEmailSender, RecordingEmailSender>();
        using WebApplication app = builder.Build();
        new AdminFeedback.Endpoint().MapEndpoint(app);
        new AdminFeedbackThankYou.Endpoint().MapEndpoint(app);

        List<RouteEndpoint> routes = ((IEndpointRouteBuilder)app).DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(endpoint => endpoint.RoutePattern.RawText!.TrimStart('/').StartsWith("admin/feedback", StringComparison.Ordinal))
            .ToList();

        routes.Select(endpoint => endpoint.RoutePattern.RawText!.TrimStart('/')).Should().BeEquivalentTo(
            "admin/feedback", "admin/feedback/{id:guid}", "admin/feedback/{id:guid}/status", "admin/feedback/{id:guid}/thank-you");
        routes.Should().OnlyContain(endpoint =>
            endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>().Any(data => data.Policy == AuthStartup.AdminFeedbackPolicy));
    }

    [Fact]
    public async Task OperatorClientToken_CanCallTheThankYouEndpoint()
    {
        using SqliteConnection connection = new("Data Source=:memory:");
        connection.Open();
        DbContextOptions<ApplicationDbContext> dbOptions = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseSqlite(connection)
            .ReplaceService<IModelCustomizer, TestModelCustomizer>()
            .Options;
        Guid feedbackId = Guid.NewGuid();
        await using (ApplicationDbContext seed = new(dbOptions))
        {
            seed.Database.EnsureCreated();
            seed.FeedbackSubmissions.Add(new FeedbackSubmission
            {
                Id = feedbackId, Type = "reportIssue", PageUrl = "https://www.quizymode.com/", Details = "d", Status = FeedbackStatus.Reviewed
            });
            await seed.SaveChangesAsync();
        }

        WebApplicationBuilder builder = WebApplication.CreateBuilder();
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Authentication:Cognito:Authority"] = Issuer,
            ["Authentication:Cognito:ClientId"] = WebClient,
            [AuthStartup.FeedbackOperatorClientIdKey] = OperatorClient,
        });
        SymmetricSecurityKey key = new(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        builder.AddAuthenticationServices();
        foreach (string scheme in new[] { JwtBearerDefaults.AuthenticationScheme, AuthStartup.FeedbackOperatorScheme })
        {
            builder.Services.PostConfigure<JwtBearerOptions>(scheme, options =>
            {
                options.ConfigurationManager = null;
                options.TokenValidationParameters.IssuerSigningKey = key;
            });
        }
        builder.Services.AddScoped(_ => new ApplicationDbContext(dbOptions));
        builder.Services.AddScoped<IValidator<AdminFeedbackThankYou.ThankYouRequest>, AdminFeedbackThankYou.ThankYouValidator>();
        RecordingEmailSender email = new();
        builder.Services.AddSingleton<IEmailSender>(email);
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using WebApplication app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        new AdminFeedbackThankYou.Endpoint().MapEndpoint(app);
        await app.StartAsync();

        JwtSecurityToken token = new(Issuer, OperatorClient,
            [new Claim("sub", "operator-test"), new Claim("cognito:groups", "FeedbackOperators"), new Claim("token_use", "id")],
            expires: DateTime.UtcNow.AddMinutes(5),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        string address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        using HttpClient client = new() { BaseAddress = new Uri(address) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", new JwtSecurityTokenHandler().WriteToken(token));

        using HttpResponseMessage response = await client.PostAsJsonAsync($"/admin/feedback/{feedbackId}/thank-you", new { issueNumber = 1, kind = "opened" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("Skipped", await response.Content.ReadAsStringAsync());
        Assert.Empty(email.RecipientSends);
    }
}
