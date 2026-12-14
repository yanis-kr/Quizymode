using Microsoft.Extensions.Options;

namespace Quizymode.Api.Features.LlmModelAudit;

/// <summary>Scheduling rules for the model audit (#1086). Pure, so the restart behaviour can be unit tested.</summary>
internal static class LlmModelAuditSchedule
{
    public static readonly TimeSpan Interval = TimeSpan.FromHours(24);

    /// <summary>Wait after boot when a run is overdue or none has ever run.</summary>
    public static readonly TimeSpan StartupDelay = TimeSpan.FromMinutes(2);

    /// <summary>Wait before retrying after a run threw an exception.</summary>
    public static readonly TimeSpan FailureRetryDelay = TimeSpan.FromHours(1);

    /// <summary>
    /// Delay until the next scheduled run, from the persisted last-run time. Restarts do not reset it: a run 23 h ago is
    /// due in 1 h on the new instance too. An overdue or missing run waits only <see cref="StartupDelay"/>.
    /// </summary>
    public static TimeSpan DelayUntilDue(DateTime? lastRunUtc, DateTime nowUtc)
    {
        if (lastRunUtc is not { } last)
        {
            return StartupDelay;
        }

        TimeSpan wait = last + Interval - nowUtc;
        if (wait < StartupDelay)
        {
            return StartupDelay;
        }

        return wait > Interval ? Interval : wait;
    }
}

/// <summary>
/// Daily LLM model-list audit (#480, #1086). The next run is computed from the persisted last-run time, so frequent deploys
/// and container restarts cannot postpone it indefinitely. Does nothing unless <c>Llm:ModelAudit:Enabled</c> is true.
/// </summary>
internal sealed class LlmModelAuditService(
    IServiceScopeFactory scopeFactory,
    IOptions<LlmModelAuditOptions> options,
    TimeProvider timeProvider,
    ILogger<LlmModelAuditService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.Enabled)
        {
            return;
        }

        TimeSpan delay = LlmModelAuditSchedule.StartupDelay;
        while (!stoppingToken.IsCancellationRequested)
        {
            await Task.Delay(delay, stoppingToken);
            bool ok = await RunScheduledOnceAsync(stoppingToken);
            delay = ok ? await DelayFromStoreAsync(stoppingToken) : LlmModelAuditSchedule.FailureRetryDelay;
        }
    }

    private async Task<TimeSpan> DelayFromStoreAsync(CancellationToken cancellationToken)
    {
        await using AsyncServiceScope scope = scopeFactory.CreateAsyncScope();
        LlmModelAuditStateStore store = scope.ServiceProvider.GetRequiredService<LlmModelAuditStateStore>();
        DateTime? lastRun = (await store.GetAsync(cancellationToken))?.LastRunUtc;
        return LlmModelAuditSchedule.DelayUntilDue(lastRun, timeProvider.GetUtcNow().UtcDateTime);
    }

    /// <summary>Claims the due run through the store and runs it. Returns false when the run threw (retry sooner).</summary>
    internal async Task<bool> RunScheduledOnceAsync(CancellationToken cancellationToken)
    {
        try
        {
            await using AsyncServiceScope scope = scopeFactory.CreateAsyncScope();
            LlmModelAuditStateStore store = scope.ServiceProvider.GetRequiredService<LlmModelAuditStateStore>();
            DateTime now = timeProvider.GetUtcNow().UtcDateTime;
            DateTime? observed = (await store.GetAsync(cancellationToken))?.LastRunUtc;
            if (observed is { } last && last + LlmModelAuditSchedule.Interval > now)
            {
                // Not due yet (another instance ran it, or the wake-up was early).
                return true;
            }

            if (!await store.TryClaimScheduledRunAsync(observed, now, cancellationToken))
            {
                // Another instance claimed this run first.
                return true;
            }

            LlmModelAuditRunner runner = scope.ServiceProvider.GetRequiredService<LlmModelAuditRunner>();
            LlmModelAuditRunResult result = await runner.RunAsync(cancellationToken);
            logger.LogInformation(
                "LlmModelAudit: run finished, {New} new finding(s), {Resolved} resolved, email sent {EmailSent}, complete {Complete}",
                result.NewFindings, result.Resolved, result.EmailSent, result.Complete);
            return true;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Shutting down.
            return true;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "LlmModelAudit: run failed");
            return false;
        }
    }
}
