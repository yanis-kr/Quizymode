using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Quizymode.Api.Features.Admin.DailyDigest;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Admin.DailyDigest;

/// <summary>#1054: LLM usage section of the digest.</summary>
public sealed class LlmUsageDigestTests : DatabaseTestFixture
{
    private static readonly DateTime Now = new(2026, 12, 9, 14, 0, 0, DateTimeKind.Utc);

    private sealed class FakeCosts(decimal? cost, bool throws = false) : IOpenAiCostsClient
    {
        public Task<decimal?> GetCostUsdAsync(DateTime startUtc, DateTime endUtc, CancellationToken cancellationToken) =>
            throws ? throw new HttpRequestException("boom") : Task.FromResult(cost);
    }

    private static IConfiguration Config(params (string Key, string Value)[] extra) =>
        new ConfigurationBuilder().AddInMemoryCollection(
            new[]
            {
                ("Gemini:ApiKey", "g"), ("Groq:ApiKey", "q"), ("OpenAI:ApiKey", "o"), ("LlmUsage:FreeVendors:0", "Gemini")
            }.Concat(extra).Select(pair => new KeyValuePair<string, string?>(pair.Item1, pair.Item2))).Build();

    private LlmUsageReport Report(IOpenAiCostsClient costs, params (string Key, string Value)[] extra)
    {
        IConfiguration config = Config(extra);
        return new LlmUsageReport(DbContext, new LlmVendorRegistry(config), config, costs);
    }

    private void Attempt(string vendor, string model, int? input, int? output, DateTime at) =>
        DbContext.LlmAttempts.Add(new LlmAttempt
        {
            Id = Guid.NewGuid(), Vendor = vendor, Model = model, Outcome = LlmAttemptOutcome.Success,
            InputTokens = input, OutputTokens = output, CreatedUtc = at
        });

    [Fact]
    public async Task Aggregates_RollingWindow_AndRepresentsEveryConfiguredProvider()
    {
        Attempt("Gemini", "m", 100, 20, Now.AddHours(-1));
        Attempt("Gemini", "m", 50, 10, Now.AddHours(-23));
        Attempt("Gemini", "m", 999, 999, Now.AddHours(-25)); // outside the window
        Attempt("Gemini", "m", 999, 999, Now);               // end is exclusive
        await DbContext.SaveChangesAsync();

        LlmUsageSection section = await Report(new FakeCosts(null)).BuildAsync(Now, CancellationToken.None);

        section.Rows.Select(row => row.Provider).Should().Equal("Gemini", "Groq", "OpenAI");
        LlmUsageRow gemini = section.Rows[0];
        gemini.Requests.Should().Be(2);
        gemini.InputTokens.Should().Be(150);
        gemini.OutputTokens.Should().Be(30);
        gemini.TotalTokens.Should().Be(180);
        gemini.CostSource.Should().Be(LlmUsageRow.SourceFree);
    }

    [Fact]
    public async Task ZeroUsage_IsZeroRequests_NotMissing()
    {
        LlmUsageSection section = await Report(new FakeCosts(null)).BuildAsync(Now, CancellationToken.None);

        LlmUsageRow openAi = section.Rows.Single(row => row.Provider == "OpenAI");
        openAi.Requests.Should().Be(0);
        openAi.CostUsd.Should().Be(0m);
        section.Unavailable.Should().BeFalse();
    }

    [Fact]
    public async Task OpenAi_UsesBilledCost_WhenAvailable_ElseEstimate_ElseNone()
    {
        Attempt("OpenAI", "gpt-x", 1_000_000, 1_000_000, Now.AddHours(-2));
        await DbContext.SaveChangesAsync();

        (await Report(new FakeCosts(0.04m)).BuildAsync(Now, CancellationToken.None)).Rows.Single(r => r.Provider == "OpenAI")
            .Should().Match<LlmUsageRow>(r => r.CostSource == LlmUsageRow.SourceBilled && r.CostUsd == 0.04m);

        LlmUsageSection estimated = await Report(
            new FakeCosts(null), ("LlmPricing:gpt-x:InputPerMTok", "1"), ("LlmPricing:gpt-x:OutputPerMTok", "2"))
            .BuildAsync(Now, CancellationToken.None);
        estimated.Rows.Single(r => r.Provider == "OpenAI").Should().Match<LlmUsageRow>(r => r.CostSource == LlmUsageRow.SourceEstimated && r.CostUsd == 3m);

        (await Report(new FakeCosts(null)).BuildAsync(Now, CancellationToken.None)).Rows.Single(r => r.Provider == "OpenAI")
            .Should().Match<LlmUsageRow>(r => r.CostSource == LlmUsageRow.SourceNone && r.CostUsd == null);
    }

    [Fact]
    public async Task MissingTokenCounts_AreDistinguishedFromZeroTokens()
    {
        Attempt("Groq", "m", null, null, Now.AddHours(-1));
        Attempt("Groq", "m", 5, 5, Now.AddHours(-1));
        await DbContext.SaveChangesAsync();

        LlmUsageRow groq = (await Report(new FakeCosts(null)).BuildAsync(Now, CancellationToken.None)).Rows.Single(r => r.Provider == "Groq");

        groq.Requests.Should().Be(2);
        groq.RequestsWithTokens.Should().Be(1);
    }

    [Fact]
    public async Task BillingFailure_Throwing_BubblesToSectionWrapper_AndComposerRendersUnavailable()
    {
        // The composer wraps the build in the digest's Section guard; a throwing billing client must not fail the compose.
        LlmUsageReport report = Report(new FakeCosts(null, throws: true));
        DailyDigestComposer composer = new(DbContext, new FakeClock(Now), NullLogger<DailyDigestComposer>.Instance, new DateOnly(2026, 1, 1), report);

        DigestReport digest = await composer.ComposeWindowAsync(Now.AddHours(-24), Now, TimeZoneInfo.Utc, CancellationToken.None);

        digest.LlmUsage.Should().NotBeNull();
        digest.LlmUsage!.Unavailable.Should().BeTrue();
        DailyDigestRenderer.Body(digest, null).Should().Contain("LLM usage: Unavailable");
    }

    [Fact]
    public void Render_ShowsCompactTable_Totals_AndNeverClaimsCredit()
    {
        LlmUsageSection usage = new(Now.AddHours(-24), Now,
        [
            new LlmUsageRow("Gemini", 42, 42, 100_000, 25_400, LlmUsageRow.SourceFree, 0m),
            new LlmUsageRow("Groq", 3, 0, 0, 0, LlmUsageRow.SourceFree, 0m),
            new LlmUsageRow("OpenAI", 12, 12, 30_000, 2_100, LlmUsageRow.SourceBilled, 0.04m),
            new LlmUsageRow("OpenRouter", 1, 1, 10, 10, LlmUsageRow.SourceNone, null)
        ]);
        DigestReport report = new(DigestReport.KindDaily, new DateOnly(2026, 12, 8), "UTC", Now.AddHours(-24), Now,
            new DaySummary(new VisitsSection(1, 1, 1, 1, 0, 1, 0, 0), null, null, null, null), null, null, null, [], null, Now, usage);

        string text = DailyDigestRenderer.Body(report, null);
        string html = DailyDigestRenderer.Html(report, null);

        text.Should().Contain("LLM usage (last 24 hours)").And.Contain("125,400").And.Contain("n/a").And.Contain("$0.04")
            .And.Contain("Total tokens: 157,520").And.Contain("Total cost: $0.04 (excludes unavailable)")
            .And.Contain("OpenAI credit remaining: Unavailable");
        html.Should().Contain("LLM usage (last 24 hours)").And.Contain("Free");
        text.IndexOf("LLM usage", StringComparison.Ordinal).Should().BeLessThan(text.IndexOf("About this digest", StringComparison.Ordinal));
    }

    [Fact]
    public void Render_OmitsSection_ForOlderPersistedReports()
    {
        DigestReport report = new(DigestReport.KindDaily, new DateOnly(2026, 12, 8), "UTC", Now.AddHours(-24), Now,
            new DaySummary(null, null, null, null, null), null, null, null, [], null, Now);

        DailyDigestRenderer.Body(report, null).Should().NotContain("LLM usage");
    }
}
