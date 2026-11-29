using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Feedback;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Feedback;

/// <summary>Collection report status codes, bodies and rate limit over real HTTP (#945).</summary>
public sealed class CollectionReportHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services => services.AddScoped<IValidator<CreateFeedbackSubmission.Request>, CreateFeedbackSubmission.Validator>(),
            app => new CreateFeedbackSubmission.Endpoint().MapEndpoint(app),
            useRateLimiting: true);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<Guid> SeedCollectionAsync(bool isPublic)
    {
        Collection collection = new()
        {
            Id = Guid.NewGuid(),
            Name = "Reported set",
            CreatedBy = Guid.NewGuid().ToString(),
            IsPublic = isPublic
        };
        DbContext.Collections.Add(collection);
        await DbContext.SaveChangesAsync();
        return collection.Id;
    }

    private async Task<(HttpStatusCode Status, string Body)> PostAsync(object body, string? token = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Post, "/feedback", token, JsonContent.Create(body));
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private static object Report(string? collectionId) => new
    {
        type = "reportCollection",
        collectionId,
        currentUrl = "https://www.quizymode.com/collections/abc",
        details = "Not appropriate"
    };

    /// <summary>The problem fields a caller can compare; the trace id differs per request by design.</summary>
    private static string Comparable(string body)
    {
        using JsonDocument document = JsonDocument.Parse(body);
        return string.Join("|", document.RootElement.EnumerateObject()
            .Where(property => property.Name != "traceId")
            .Select(property => $"{property.Name}={property.Value}"));
    }

    [Fact]
    public async Task AC_4_8_13_MissingOrInvalidId_Returns400()
    {
        (await PostAsync(Report(null))).Status.Should().Be(HttpStatusCode.BadRequest);
        (await PostAsync(Report("not-a-guid"))).Status.Should().Be(HttpStatusCode.BadRequest);

        using ApplicationDbContext fresh = CreateDbContext();
        fresh.FeedbackSubmissions.Should().BeEmpty();
    }

    /// <summary>The id comes first, so the fields after it only bind when the whole value was consumed.</summary>
    private async Task<(HttpStatusCode Status, string Body)> PostRawAsync(string type, string collectionIdJson)
    {
        string json = $$"""
            {"collectionId":{{collectionIdJson}},"type":"{{type}}","currentUrl":"https://www.quizymode.com/collections/abc","details":"After the id"}
            """;
        using HttpRequestMessage request = JwtHttpTestHost.Request(
            HttpMethod.Post, "/feedback", content: new StringContent(json, Encoding.UTF8, "application/json"));
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("5")]
    [InlineData("true")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("""{"id":{"values":[1,{"deep":[]}]},"type":"reportCollection"}""")]
    [InlineData("[]")]
    [InlineData("""[1,["two",{"three":3}]]""")]
    public async Task AC_4_8_15_OtherType_IgnoresACollectionIdOfAnyJsonKind(string collectionIdJson)
    {
        (HttpStatusCode Status, string Body) response = await PostRawAsync("generalFeedback", collectionIdJson);

        response.Status.Should().Be(HttpStatusCode.Created, response.Body);
        using ApplicationDbContext fresh = CreateDbContext();
        FeedbackSubmission stored = fresh.FeedbackSubmissions.Should().ContainSingle().Which;
        stored.Type.Should().Be("generalFeedback");
        stored.Details.Should().Be("After the id");
        stored.CollectionId.Should().BeNull();
    }

    [Theory]
    [InlineData("5")]
    [InlineData("true")]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("""{"id":{"values":[1,{"deep":[]}]}}""")]
    [InlineData("[]")]
    [InlineData("""["b2c4f0e8-7a31-4a9a-8d37-3f4c6b1d2e90"]""")]
    public async Task AC_4_8_13_CollectionReport_WithANonStringId_Returns400(string collectionIdJson)
    {
        (HttpStatusCode Status, string Body) response = await PostRawAsync("reportCollection", collectionIdJson);

        response.Status.Should().Be(HttpStatusCode.BadRequest, response.Body);
        response.Body.Should().Contain("Collection id is required");
        using ApplicationDbContext fresh = CreateDbContext();
        fresh.FeedbackSubmissions.Should().BeEmpty();
    }

    [Fact]
    public async Task AC_4_8_13_UnknownAndPrivateIds_ReturnTheSame404()
    {
        Guid hidden = await SeedCollectionAsync(isPublic: false);

        (HttpStatusCode Status, string Body) unknown = await PostAsync(Report(Guid.NewGuid().ToString()));
        (HttpStatusCode Status, string Body) forbidden = await PostAsync(Report(hidden.ToString()));

        unknown.Status.Should().Be(HttpStatusCode.NotFound);
        forbidden.Status.Should().Be(HttpStatusCode.NotFound);
        Comparable(forbidden.Body).Should().Be(Comparable(unknown.Body));
        using ApplicationDbContext fresh = CreateDbContext();
        fresh.FeedbackSubmissions.Should().BeEmpty();
    }

    [Fact]
    public async Task AC_4_8_12_SignedInReport_StoresTheReporter_AndSharesTheFeedbackRateLimit()
    {
        Guid id = await SeedCollectionAsync(isPublic: true);
        string token = _host.CreateToken("reporter", "reporter@example.com");

        for (int attempt = 0; attempt < 4; attempt++)
        {
            (await PostAsync(Report(id.ToString()), token)).Status.Should().Be(HttpStatusCode.Created);
        }

        // The fifth submission of the window is another feedback type: both draw on one budget.
        (await PostAsync(new { type = "generalFeedback", currentUrl = "https://www.quizymode.com/", details = "hi" }, token))
            .Status.Should().Be(HttpStatusCode.Created);
        (await PostAsync(Report(id.ToString()), token)).Status.Should().Be(HttpStatusCode.TooManyRequests);

        using ApplicationDbContext fresh = CreateDbContext();
        Guid reporterId = fresh.Users.Single(user => user.Subject == "reporter").Id;
        fresh.FeedbackSubmissions.Should().HaveCount(5);
        fresh.FeedbackSubmissions.Should().OnlyContain(row => row.UserId == reporterId);
    }
}
