using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Quizymode.Api.Data;
using Quizymode.Api.Features.LlmModelAudit;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.LlmModelAudit;

/// <summary>#1086: a changed model clears its warning on save, validation separates missing from unreachable, and the schedule survives restarts.</summary>
public sealed class LlmModelAuditChangeTests : DatabaseTestFixture
{
    private static readonly DateTime Now = new(2026, 12, 14, 12, 0, 0, DateTimeKind.Utc);

    private readonly FakeCatalogClient _catalog = new();
    private readonly CountingEmailSender _email = new();

    private (LlmModelAuditRunner Runner, LlmModelAuditStateStore Store) Services(ApplicationDbContext db) =>
        (new LlmModelAuditRunner(db, LlmModelAuditTestSupport.Registry("OpenAI"), _catalog, _email, new LlmModelAuditStateStore(db), TimeProvider.System, NullLogger<LlmModelAuditRunner>.Instance),
         new LlmModelAuditStateStore(db));

    /// <summary>Configures the OpenAI model directly, as the save handler does, then returns the context.</summary>
    private async Task<ApplicationDbContext> ConfigureOpenAiAsync(string model)
    {
        LlmProviderSettings settings = await LlmProviderSettingsStore.GetOrCreateAsync(DbContext, default);
        LlmProviderSettingsStore.SetModel(settings, "OpenAI", model);
        await DbContext.SaveChangesAsync();
        return DbContext;
    }

    private async Task SeedOpenFindingAsync(string model)
    {
        DbContext.LlmModelFindings.Add(new LlmModelFinding
        {
            Id = Guid.NewGuid(),
            Vendor = "OpenAI",
            Model = model,
            Kind = LlmModelFindingKind.ModelMissing,
            Status = LlmModelFindingStatus.Open,
            FirstSeenUtc = Now.AddDays(-1),
            LastSeenUtc = Now.AddDays(-1),
            NotifiedUtc = Now.AddDays(-1)
        });
        await DbContext.SaveChangesAsync();
    }

    private async Task<List<LlmModelFinding>> FindingsAsync() => await DbContext.LlmModelFindings.AsNoTracking().ToListAsync();

    [Fact]
    public async Task ChangedModel_ClearsOldFinding_EvenWhenVendorCheckFails()
    {
        await SeedOpenFindingAsync("gpt-5-nano");
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetFailed("OpenAI", LlmCatalogFailure.Unauthorized, 401);
        ApplicationDbContext db = DbContext;
        (LlmModelAuditRunner runner, _) = Services(db);

        LlmModelAuditRunResult result = await runner.CheckChangedVendorsAsync(["OpenAI"], default);

        LlmModelFinding old = (await FindingsAsync()).Should().ContainSingle().Subject;
        old.Model.Should().Be("gpt-5-nano");
        old.Status.Should().Be(LlmModelFindingStatus.Resolved);
        result.Vendors.Should().ContainSingle().Which.Result.Should().Be(LlmModelCheckResult.CheckFailed);
        result.Vendors[0].Reason.Should().Be("Unauthorized (HTTP 401)");
    }

    [Fact]
    public async Task ChangedModelMissingFromCatalog_IsReportedAsMissing_AndOldFindingCleared()
    {
        await SeedOpenFindingAsync("gpt-5-nano");
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetModels("OpenAI", "gpt-5-mini");
        (LlmModelAuditRunner runner, _) = Services(DbContext);

        LlmModelAuditRunResult result = await runner.CheckChangedVendorsAsync(["OpenAI"], default);

        result.Vendors.Should().ContainSingle().Which.Result.Should().Be(LlmModelCheckResult.Missing);
        result.NewFindings.Should().Be(1);
        List<LlmModelFinding> findings = await FindingsAsync();
        findings.Single(f => f.Model == "gpt-5-nano").Status.Should().Be(LlmModelFindingStatus.Resolved);
        findings.Single(f => f.Model == "gpt-6-luna").Status.Should().Be(LlmModelFindingStatus.Open);
    }

    [Fact]
    public async Task ChangedModelListed_IsPresent_WithNoFinding()
    {
        await SeedOpenFindingAsync("gpt-5-nano");
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetModels("OpenAI", "gpt-6-luna");
        (LlmModelAuditRunner runner, _) = Services(DbContext);

        LlmModelAuditRunResult result = await runner.CheckChangedVendorsAsync(["OpenAI"], default);

        result.Vendors.Should().ContainSingle().Which.Result.Should().Be(LlmModelCheckResult.Present);
        (await FindingsAsync()).Should().OnlyContain(f => f.Status == LlmModelFindingStatus.Resolved);
    }

    [Fact]
    public async Task CheckFailed_CreatesNoFinding_ForTheNewModel()
    {
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetFailed("OpenAI", LlmCatalogFailure.Timeout, null);
        (LlmModelAuditRunner runner, _) = Services(DbContext);

        LlmModelAuditRunResult result = await runner.CheckChangedVendorsAsync(["OpenAI"], default);

        result.Vendors[0].Result.Should().Be(LlmModelCheckResult.CheckFailed);
        (await FindingsAsync()).Should().BeEmpty();
        _email.Sent.Should().Be(0);
    }

    [Fact]
    public async Task FullRun_RecordsLastRun_AndLastSuccessOnlyWhenNoVendorFailed()
    {
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetModels("OpenAI", "gpt-6-luna");
        (LlmModelAuditRunner runner, LlmModelAuditStateStore store) = Services(DbContext);

        LlmModelAuditRunResult ok = await runner.RunAsync(default);

        ok.Complete.Should().BeTrue();
        LlmModelAuditState state = (await store.GetAsync(default))!;
        state.LastRunUtc.Should().NotBeNull();
        state.LastSuccessfulRunUtc.Should().Be(state.LastRunUtc);

        _catalog.SetFailed("OpenAI", LlmCatalogFailure.Unauthorized, 403);
        (runner, store) = Services(CreateDbContext());
        LlmModelAuditRunResult failed = await runner.RunAsync(default);

        failed.Complete.Should().BeFalse();
        LlmModelAuditState after = (await store.GetAsync(default))!;
        after.LastRunUtc.Should().BeAfter(state.LastRunUtc!.Value.AddSeconds(-1));
        after.LastSuccessfulRunUtc.Should().Be(state.LastSuccessfulRunUtc, "a run with a failed vendor check is not a successful audit");
    }

    [Fact]
    public async Task CheckChangedVendors_DoesNotMoveTheSchedule()
    {
        await ConfigureOpenAiAsync("gpt-6-luna");
        _catalog.SetModels("OpenAI", "gpt-6-luna");
        (LlmModelAuditRunner runner, LlmModelAuditStateStore store) = Services(DbContext);

        await runner.CheckChangedVendorsAsync(["OpenAI"], default);

        (await store.GetAsync(default)).Should().BeNull();
    }

    [Fact]
    public async Task ScheduledClaim_IsWonOnce_AndRefusedWhileNotDue()
    {
        LlmModelAuditStateStore store = new(DbContext);

        (await store.TryClaimScheduledRunAsync(null, Now, default)).Should().BeTrue();
        (await store.TryClaimScheduledRunAsync(null, Now, default)).Should().BeFalse("another worker already claimed the run");
        (await store.TryClaimScheduledRunAsync(Now, Now.AddMinutes(1), default)).Should().BeTrue();
    }

    [Fact]
    public void NeverRun_WaitsOnlyTheStartupDelay()
    {
        LlmModelAuditSchedule.DelayUntilDue(null, Now).Should().Be(LlmModelAuditSchedule.StartupDelay);
    }

    [Fact]
    public void RestartAfterTwentyThreeHours_DoesNotResetTheClock()
    {
        // A deploy 23 h after the last run must run the audit about 1 h later, not 24 h later.
        LlmModelAuditSchedule.DelayUntilDue(Now.AddHours(-23), Now).Should().Be(TimeSpan.FromHours(1));
    }

    [Fact]
    public void Overdue_RunsShortlyAfterBoot()
    {
        LlmModelAuditSchedule.DelayUntilDue(Now.AddHours(-30), Now).Should().Be(LlmModelAuditSchedule.StartupDelay);
    }

    [Fact]
    public void RepeatedRestarts_NeverPushTheRunPastTwentyFourHours()
    {
        // The last run is persisted, so however often the process restarts the wait is at most one interval.
        LlmModelAuditSchedule.DelayUntilDue(Now.AddHours(-1), Now).Should().Be(TimeSpan.FromHours(23));
        LlmModelAuditSchedule.DelayUntilDue(Now.AddHours(5), Now).Should().Be(LlmModelAuditSchedule.Interval);
    }
}
