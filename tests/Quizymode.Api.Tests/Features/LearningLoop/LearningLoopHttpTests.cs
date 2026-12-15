using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Personalization;
using Quizymode.Api.Shared.Models;
using ApiStartup = Quizymode.Api.StartupExtensions.StartupExtensions;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using Daily = Quizymode.Api.Features.DailyQuiz.DailyQuiz;
using Queue = Quizymode.Api.Features.ReviewQueue.ReviewQueue;

namespace Quizymode.Api.Tests.Features.LearningLoop;

/// <summary>Epic #197: authorization of the review queue, daily quiz, and interests endpoints with real JWT validation.</summary>
public sealed class LearningLoopHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private static readonly string[] AdminGroups = ["Admins"];
    private readonly CapturingLoggerProvider _logs = new();
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddMemoryCache();
                services.AddSingleton<ILoggerProvider>(_logs);
                services.AddScoped<IValidator<Daily.CompleteRequest>, Daily.CompleteValidator>();
                services.AddScoped<IValidator<Personalization.UpdateInterestsRequest>, Personalization.UpdateValidator>();
            },
            app =>
            {
                new Queue.Endpoint().MapEndpoint(app);
                new Daily.Endpoint().MapEndpoint(app);
                new Personalization.Endpoint().MapEndpoint(app);
            });
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<HttpStatusCode> SendAsync(HttpMethod method, string url, string? token, object? body = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, url, token);
        if (body is not null) request.Content = JsonContent.Create(body);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return response.StatusCode;
    }

    [Fact]
    public async Task Endpoints_EnforceAnonymousMemberAndAdminAccess()
    {
        string member = _host.CreateToken("member", "member@example.com");
        string admin = _host.CreateToken("admin", "admin@example.com", AdminGroups);
        string today = DateTime.UtcNow.ToString("yyyy-MM-dd");

        (await SendAsync(HttpMethod.Get, "/review-queue", null)).Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/review-queue/summary", null)).Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Post, $"/review-queue/{Guid.NewGuid()}/answers", null, new { isCorrect = true })).Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", null, new { date = today, correct = 1, total = 5 })).Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/users/me/interests", null)).Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/admin/daily-quiz", null)).Should().Be(HttpStatusCode.Unauthorized);

        (await SendAsync(HttpMethod.Get, "/daily-quiz", null)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, "/daily-quiz/archive", null)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, $"/daily-quiz?date={today}", null)).Should().Be(HttpStatusCode.BadRequest, "archive dates are before today");
        (await SendAsync(HttpMethod.Get, "/daily-quiz?date=2020-01-01", null)).Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Get, "/home/popular-categories", null)).Should().Be(HttpStatusCode.OK);

        (await SendAsync(HttpMethod.Get, "/review-queue", member)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, "/review-queue/summary", member)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Post, $"/review-queue/{Guid.NewGuid()}/answers", member, new { isCorrect = true })).Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Get, "/users/me/interests", member)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Put, "/users/me/interests", member, new { categories = new[] { "Bad Slug" } })).Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = today, correct = 1, total = 5 })).Should().Be(HttpStatusCode.BadRequest, "no daily set has any items");
        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = today, correct = 1, total = 5, skipped = 1 })).Should().Be(HttpStatusCode.BadRequest, "no daily set has any items");
        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = today, correct = 4, total = 5, skipped = 2 })).Should().Be(HttpStatusCode.BadRequest, "correct exceeds total minus skipped");
        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = today, correct = 0, total = 5, skipped = 6 })).Should().Be(HttpStatusCode.BadRequest, "skipped exceeds total");
        (await SendAsync(HttpMethod.Get, "/admin/daily-quiz", member)).Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Post, $"/admin/daily-quiz/{today}/items/{Guid.NewGuid()}/exclude", member)).Should().Be(HttpStatusCode.Forbidden);

        (await SendAsync(HttpMethod.Get, "/admin/daily-quiz", admin)).Should().Be(HttpStatusCode.OK);
        (await SendAsync(HttpMethod.Get, "/admin/daily-quiz?date=1999-01-01", admin)).Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Post, $"/admin/daily-quiz/{today}/items/{Guid.NewGuid()}/exclude", admin)).Should().Be(HttpStatusCode.NotFound);
    }

    /// <summary>AC10 (#1109): each daily-quiz route writes one Information event that carries no request value.</summary>
    [Fact]
    public async Task EachDailyQuizRoute_WritesOneInformationEvent_WithoutRequestValues()
    {
        string admin = _host.CreateToken("admin", "admin@example.com", AdminGroups);
        string today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        const string secret = "2020-01-01";
        string[] routes = ["daily-quiz", "daily-quiz/archive", "daily-quiz/completions", "admin/daily-quiz", "admin/daily-quiz/exclude"];

        await SendAsync(HttpMethod.Get, $"/daily-quiz?date={secret}", null);
        await SendAsync(HttpMethod.Get, "/daily-quiz/archive", null);
        await SendAsync(HttpMethod.Post, "/daily-quiz/completions", admin, new { date = today, correct = 1, total = 5 });
        await SendAsync(HttpMethod.Get, $"/admin/daily-quiz?date={secret}", admin);
        await SendAsync(HttpMethod.Post, $"/admin/daily-quiz/{today}/items/{Guid.NewGuid()}/exclude", admin);

        List<string> events = _logs.Entries
            .Where(e => e.Level == LogLevel.Information && e.Message.StartsWith("Daily quiz route used", StringComparison.Ordinal))
            .Select(e => e.Message)
            .ToList();
        events.Should().Equal(routes.Select(route => $"Daily quiz route used: {route}"));
        events.Should().OnlyContain(message => !message.Contains(secret) && !message.Contains(today));
    }

    private async Task<(HttpStatusCode Status, string Body)> SendWithBodyAsync(HttpMethod method, string url, string? token)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, url, token);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task DailyCompletion_WithSkipped_RoundTripsAndRejectsInconsistentCounts()
    {
        string member = _host.CreateToken("member", "member@example.com");
        string today = DateTime.UtcNow.ToString("yyyy-MM-dd");
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        for (int i = 0; i < 8; i++)
        {
            await LearningLoopTestData.AddItemAsync(DbContext, category);
        }

        (HttpStatusCode setStatus, _) = await SendWithBodyAsync(HttpMethod.Get, "/daily-quiz", member);
        setStatus.Should().Be(HttpStatusCode.OK);

        async Task<(HttpStatusCode Status, string Body)> Post(object body)
        {
            using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Post, "/daily-quiz/completions", member);
            request.Content = JsonContent.Create(body);
            using HttpResponseMessage response = await _host.Client.SendAsync(request);
            return (response.StatusCode, await response.Content.ReadAsStringAsync());
        }

        (HttpStatusCode tooManySkipped, string skippedBody) = await Post(new { date = today, correct = 0, total = 5, skipped = 6 });
        tooManySkipped.Should().Be(HttpStatusCode.BadRequest);
        skippedBody.Should().Contain("Skipped");
        (HttpStatusCode tooManyCorrect, string correctBody) = await Post(new { date = today, correct = 4, total = 5, skipped = 2 });
        tooManyCorrect.Should().Be(HttpStatusCode.BadRequest);
        correctBody.Should().Contain("Correct");
        (await Post(new { date = today, correct = 0, total = 5, skipped = -1 })).Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendWithBodyAsync(HttpMethod.Get, "/daily-quiz", member)).Body.Should().Contain("\"completion\":null");

        (HttpStatusCode created, string createdBody) = await Post(new { date = today, correct = 2, total = 5, skipped = 2 });
        created.Should().Be(HttpStatusCode.Created, createdBody);
        createdBody.Should().Contain("\"skipped\":2");

        (HttpStatusCode read, string readBody) = await SendWithBodyAsync(HttpMethod.Get, "/daily-quiz", member);
        read.Should().Be(HttpStatusCode.OK);
        using System.Text.Json.JsonDocument doc = System.Text.Json.JsonDocument.Parse(readBody);
        System.Text.Json.JsonElement completion = doc.RootElement.GetProperty("completion");
        completion.GetProperty("skipped").GetInt32().Should().Be(2);
        completion.GetProperty("correct").GetInt32().Should().Be(2);
        completion.GetProperty("total").GetInt32().Should().Be(5);
        using ApplicationDbContext db = CreateDbContext();
        (await db.DailyQuizCompletions.AsNoTracking().SingleAsync()).Skipped.Should().Be(2);
    }

    [Fact]
    public async Task Enqueue_RequiresAuthentication_AndHidesUnavailableItemsBehindOneIdentical404()
    {
        string member = _host.CreateToken("member", "member@example.com");
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        Item publicItem = await LearningLoopTestData.AddItemAsync(DbContext, category);
        Item foreignPrivate = await LearningLoopTestData.AddItemAsync(DbContext, category, isPrivate: true, createdBy: "someone-else");
        Item unplayable = await LearningLoopTestData.AddItemAsync(DbContext, category, incorrect: new List<string>());

        (await SendAsync(HttpMethod.Post, $"/review-queue/{publicItem.Id}", null)).Should().Be(HttpStatusCode.Unauthorized);

        (HttpStatusCode Status, string Body) missing = await SendWithBodyAsync(HttpMethod.Post, $"/review-queue/{Guid.NewGuid()}", member);
        (HttpStatusCode Status, string Body) foreign = await SendWithBodyAsync(HttpMethod.Post, $"/review-queue/{foreignPrivate.Id}", member);
        (HttpStatusCode Status, string Body) notPlayable = await SendWithBodyAsync(HttpMethod.Post, $"/review-queue/{unplayable.Id}", member);

        missing.Status.Should().Be(HttpStatusCode.NotFound);
        foreign.Status.Should().Be(HttpStatusCode.NotFound);
        notPlayable.Status.Should().Be(HttpStatusCode.NotFound);
        foreign.Body.Should().Be(missing.Body);
        notPlayable.Body.Should().Be(missing.Body);
        missing.Body.Should().Contain("This item can't be added to your review queue.");
        (await CreateDbContext().ReviewQueueEntries.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Enqueue_PublicItem_Returns200TwiceAndKeepsOneRow()
    {
        string member = _host.CreateToken("member", "member@example.com");
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        Item item = await LearningLoopTestData.AddItemAsync(DbContext, category);

        for (int call = 0; call < 2; call++)
        {
            using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Post, $"/review-queue/{item.Id}", member);
            using HttpResponseMessage response = await _host.Client.SendAsync(request);
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            Queue.EnqueueResponse? body = await response.Content.ReadFromJsonAsync<Queue.EnqueueResponse>();
            body!.ItemId.Should().Be(item.Id);
            body.IntervalDays.Should().Be(1);
            body.DueAt.Should().BeCloseTo(DateTime.UtcNow.AddDays(1), TimeSpan.FromMinutes(1));
        }

        (await CreateDbContext().ReviewQueueEntries.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Enqueue_BeyondRateLimit_Returns429WithReviewMessage_PerUser()
    {
        await using JwtHttpTestHost limited = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            _ => { },
            app => new Queue.Endpoint().MapEndpoint(app),
            useRateLimiting: true);
        string userA = limited.CreateToken("rate-a", "a@example.com");
        string userB = limited.CreateToken("rate-b", "b@example.com");
        Guid unknown = Guid.NewGuid();

        // Unknown item: 404 each time, but every call still counts against the policy.
        for (int call = 1; call <= 300; call++)
        {
            using HttpRequestMessage request = JwtHttpTestHost.Request(HttpMethod.Post, $"/review-queue/{unknown}", userA);
            using HttpResponseMessage response = await limited.Client.SendAsync(request);
            response.StatusCode.Should().Be(HttpStatusCode.NotFound, $"call {call} is within the limit");
        }

        using (HttpRequestMessage over = JwtHttpTestHost.Request(HttpMethod.Post, $"/review-queue/{unknown}", userA))
        using (HttpResponseMessage rejected = await limited.Client.SendAsync(over))
        {
            rejected.StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
            rejected.Content.Headers.ContentType!.MediaType.Should().Be("application/problem+json");
            rejected.Headers.Contains("Retry-After").Should().BeTrue();
            using System.Text.Json.JsonDocument problem = System.Text.Json.JsonDocument.Parse(await rejected.Content.ReadAsStringAsync());
            problem.RootElement.GetProperty("status").GetInt32().Should().Be(429);
            problem.RootElement.GetProperty("title").GetString().Should().Be("Too Many Requests");
            problem.RootElement.GetProperty("type").GetString().Should().Be("https://tools.ietf.org/html/rfc6585#section-4");
            problem.RootElement.GetProperty("detail").GetString().Should().Be("Too many Review queue updates. Please slow down.");
        }

        using HttpRequestMessage other = JwtHttpTestHost.Request(HttpMethod.Post, $"/review-queue/{unknown}", userB);
        using HttpResponseMessage otherResponse = await limited.Client.SendAsync(other);
        otherResponse.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }
}
