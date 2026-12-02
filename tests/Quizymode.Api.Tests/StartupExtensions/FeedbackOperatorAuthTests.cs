using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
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
}
