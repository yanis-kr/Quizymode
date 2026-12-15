using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.DailyQuestions;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.Features.LearningLoop;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using Daily = Quizymode.Api.Features.DailyQuiz.DailyQuiz;

namespace Quizymode.Api.Tests.Features.Starter;

/// <summary>#1111: POST /daily-questions/completions and GET /daily-questions/streak over real HTTP with JWT validation.</summary>
public sealed class DailyQuestionsCompletionHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddMemoryCache();
                services.AddScoped<IValidator<DailyQuestionCompletions.CompleteRequest>, DailyQuestionCompletions.CompleteValidator>();
                services.AddScoped<IValidator<Daily.CompleteRequest>, Daily.CompleteValidator>();
            },
            app =>
            {
                new DailyQuestionCompletions.Endpoint().MapEndpoint(app);
                new Daily.Endpoint().MapEndpoint(app);
            });
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private static string Utc(int offsetDays) => DateTime.UtcNow.AddDays(offsetDays).ToString("yyyy-MM-dd");

    private async Task<(HttpStatusCode Status, string Body)> SendAsync(HttpMethod method, string url, string? token, object? body = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, url, token);
        if (body is not null) request.Content = JsonContent.Create(body);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private Task<(HttpStatusCode Status, string Body)> PostAsync(string? token, object body) =>
        SendAsync(HttpMethod.Post, "/daily-questions/completions", token, body);

    private static JsonElement Json(string body) => JsonDocument.Parse(body).RootElement;

    [Fact]
    public async Task Anonymous_GetsUnauthorized_OnBothRoutes()
    {
        (await PostAsync(null, new { date = Utc(0), correct = 3, total = 5 })).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/daily-questions/streak", null)).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Theory]
    [InlineData(0, 3, 5, 0, HttpStatusCode.Created)]
    [InlineData(-1, 3, 5, 0, HttpStatusCode.Created)]
    [InlineData(1, 3, 5, 0, HttpStatusCode.BadRequest)]
    [InlineData(-2, 3, 5, 0, HttpStatusCode.BadRequest)]
    public async Task Post_AcceptsOnlyTodayOrYesterday(int offset, int correct, int total, int skipped, HttpStatusCode expected)
    {
        string member = _host.CreateToken("member", "member@example.com");

        (await PostAsync(member, new { date = Utc(offset), correct, total, skipped })).Status.Should().Be(expected);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(1, 6)]
    [InlineData(6, 5)]
    [InlineData(-1, 5)]
    public async Task Post_RejectsInvalidCounts(int correct, int total)
    {
        string member = _host.CreateToken("member", "member@example.com");

        (await PostAsync(member, new { date = Utc(0), correct, total })).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData(4, 5, 2)]
    [InlineData(0, 5, 6)]
    [InlineData(0, 5, -1)]
    public async Task Post_RejectsInconsistentSkipped(int correct, int total, int skipped)
    {
        string member = _host.CreateToken("member", "member@example.com");

        (await PostAsync(member, new { date = Utc(0), correct, total, skipped })).Status.Should().Be(HttpStatusCode.BadRequest);
        (await CreateDbContext().DailyQuizCompletions.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Post_RejectsMalformedDate()
    {
        string member = _host.CreateToken("member", "member@example.com");

        (await PostAsync(member, new { date = "15/12/2026", correct = 1, total = 5 })).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Post_SecondCall_ReturnsCreatedFalse_AndKeepsFirstScore()
    {
        string member = _host.CreateToken("member", "member@example.com");

        (HttpStatusCode first, string firstBody) = await PostAsync(member, new { date = Utc(0), correct = 4, total = 5, skipped = 1 });
        (HttpStatusCode second, string secondBody) = await PostAsync(member, new { date = Utc(0), correct = 0, total = 5, skipped = 0 });

        first.Should().Be(HttpStatusCode.Created);
        Json(firstBody).GetProperty("created").GetBoolean().Should().BeTrue();
        Json(firstBody).GetProperty("streak").GetInt32().Should().Be(1);
        second.Should().Be(HttpStatusCode.OK);
        Json(secondBody).GetProperty("created").GetBoolean().Should().BeFalse();
        Json(secondBody).GetProperty("streak").GetInt32().Should().Be(1);
        DailyQuizCompletion row = await CreateDbContext().DailyQuizCompletions.AsNoTracking().SingleAsync();
        row.Correct.Should().Be(4);
        row.Skipped.Should().Be(1);
        row.Total.Should().Be(5);
    }

    [Fact]
    public async Task Post_AllSkipped_IsAccepted_AndCounts()
    {
        string member = _host.CreateToken("member", "member@example.com");

        (await PostAsync(member, new { date = Utc(0), correct = 0, total = 5, skipped = 5 })).Status.Should().Be(HttpStatusCode.Created);
        Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", member)).Body).GetProperty("streak").GetInt32().Should().Be(1);
    }

    [Fact]
    public async Task Streak_CountsConsecutiveDays_AndReportsCompletedToday()
    {
        string member = _host.CreateToken("member", "member@example.com");

        Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", member)).Body).GetProperty("streak").GetInt32().Should().Be(0);
        await PostAsync(member, new { date = Utc(-1), correct = 3, total = 5 });
        JsonElement yesterdayOnly = Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", member)).Body);
        yesterdayOnly.GetProperty("streak").GetInt32().Should().Be(1);
        yesterdayOnly.GetProperty("completedToday").GetBoolean().Should().BeFalse();

        await PostAsync(member, new { date = Utc(0), correct = 3, total = 5 });
        JsonElement both = Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", member)).Body);
        both.GetProperty("streak").GetInt32().Should().Be(2);
        both.GetProperty("completedToday").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task Streak_OneUserNeverSeesAnothersDays()
    {
        string alice = _host.CreateToken("alice", "alice@example.com");
        string bob = _host.CreateToken("bob", "bob@example.com");
        await PostAsync(alice, new { date = Utc(0), correct = 3, total = 5 });

        JsonElement bobStreak = Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", bob)).Body);

        bobStreak.GetProperty("streak").GetInt32().Should().Be(0);
        bobStreak.GetProperty("completedToday").GetBoolean().Should().BeFalse();
        (await PostAsync(bob, new { date = Utc(0), correct = 1, total = 5 })).Status.Should().Be(HttpStatusCode.Created);
        (await CreateDbContext().DailyQuizCompletions.CountAsync()).Should().Be(2);
    }

    [Fact]
    public async Task LegacyDailyCompletion_AndNewCompletionOnOneDay_LeaveOneRow_AndBothStreakReadsAgree()
    {
        string member = _host.CreateToken("member", "member@example.com");
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        for (int i = 0; i < 8; i++)
        {
            await LearningLoopTestData.AddItemAsync(DbContext, category);
        }
        (await SendAsync(HttpMethod.Get, "/daily-quiz", member)).Status.Should().Be(HttpStatusCode.OK);

        (await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = Utc(0), correct = 2, total = 5 }))
            .Status.Should().Be(HttpStatusCode.Created);
        (HttpStatusCode status, string body) = await PostAsync(member, new { date = Utc(0), correct = 5, total = 5 });

        status.Should().Be(HttpStatusCode.OK);
        Json(body).GetProperty("created").GetBoolean().Should().BeFalse();
        DailyQuizCompletion row = await CreateDbContext().DailyQuizCompletions.AsNoTracking().SingleAsync();
        row.Correct.Should().Be(2, "the old-bundle row was first");

        JsonElement daily = Json((await SendAsync(HttpMethod.Get, "/daily-quiz", member)).Body);
        JsonElement streak = Json((await SendAsync(HttpMethod.Get, "/daily-questions/streak", member)).Body);
        streak.GetProperty("streak").GetInt32().Should().Be(daily.GetProperty("streak").GetInt32()).And.Be(1);
    }

    [Fact]
    public async Task NewCompletionFirst_ThenLegacyPost_ReturnsCreatedFalse_WithOneRow()
    {
        string member = _host.CreateToken("member", "member@example.com");
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        for (int i = 0; i < 8; i++)
        {
            await LearningLoopTestData.AddItemAsync(DbContext, category);
        }
        (await SendAsync(HttpMethod.Get, "/daily-quiz", member)).Status.Should().Be(HttpStatusCode.OK);

        (await PostAsync(member, new { date = Utc(0), correct = 4, total = 5 })).Status.Should().Be(HttpStatusCode.Created);
        (HttpStatusCode status, string body) = await SendAsync(HttpMethod.Post, "/daily-quiz/completions", member, new { date = Utc(0), correct = 1, total = 5 });

        status.Should().Be(HttpStatusCode.OK);
        Json(body).GetProperty("created").GetBoolean().Should().BeFalse();
        Json(body).GetProperty("completion").GetProperty("correct").GetInt32().Should().Be(4);
        (await CreateDbContext().DailyQuizCompletions.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task CompleteAsync_RunFinishedAfterMidnight_CountsForTheCompletionDay()
    {
        await using ApplicationDbContext db = CreateDbContext();
        DateTime justAfterMidnight = new(2026, 12, 15, 0, 0, 30, DateTimeKind.Utc);

        var yesterdayResult = await DailyQuestionCompletions.CompleteAsync(
            new DailyQuestionCompletions.CompleteRequest("2026-12-14", 3, 5), db, "user-a", justAfterMidnight, CancellationToken.None);
        var todayResult = await DailyQuestionCompletions.CompleteAsync(
            new DailyQuestionCompletions.CompleteRequest("2026-12-15", 3, 5), db, "user-a", justAfterMidnight, CancellationToken.None);
        DailyQuestionCompletions.StreakResponse streak =
            await DailyQuestionCompletions.GetStreakAsync(db, "user-a", justAfterMidnight, CancellationToken.None);

        yesterdayResult.IsSuccess.Should().BeTrue();
        todayResult.IsSuccess.Should().BeTrue();
        streak.Streak.Should().Be(2);
        streak.CompletedToday.Should().BeTrue();
        DailyQuestionCompletions.StreakResponse atNoonNextDay =
            await DailyQuestionCompletions.GetStreakAsync(db, "user-a", justAfterMidnight.AddDays(1).AddHours(12), CancellationToken.None);
        atNoonNextDay.Streak.Should().Be(2, "yesterday still keeps the streak alive");
        atNoonNextDay.CompletedToday.Should().BeFalse();
    }
}
