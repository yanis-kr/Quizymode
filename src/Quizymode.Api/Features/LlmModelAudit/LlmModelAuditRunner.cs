using System.Linq.Expressions;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Email;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.LlmModelAudit;

/// <summary>Outcome of checking one configured vendor model (#1086). <c>CheckFailed</c> says nothing about the model.</summary>
internal enum LlmModelCheckResult
{
    NotConfigured,
    Present,
    Missing,
    CheckFailed
}

internal sealed record LlmVendorCheck(string Vendor, string Model, LlmModelCheckResult Result, string? Reason);

/// <summary>One configured vendor model as checked by a run, for the admin UI. <c>Result</c> is Present, Missing, CheckFailed or NotConfigured.</summary>
public sealed record LlmModelCheckResponse(string Vendor, string Model, string Result, string? Reason);

internal sealed record LlmModelAuditRunResult(
    int NewFindings,
    int Resolved,
    bool EmailSent,
    IReadOnlyList<LlmVendorCheck> Vendors,
    bool Complete);

/// <summary>
/// One audit pass (#480, #1086): list each configured vendor's models, compare with the configured model, record or resolve
/// findings, then send one digest of findings not yet notified. Never changes models. Runs are serialised per process by a
/// lock, and the digest is claimed with a conditional update so two instances cannot both send it.
/// <para>
/// Findings for a model that is no longer configured are resolved before any vendor call, so a changed model clears its
/// warning whether or not the vendor is reachable. A full run records its time in <see cref="LlmModelAuditStateStore"/>; a
/// partial check (save-time validation of changed vendors) does not move the schedule.
/// </para>
/// </summary>
internal sealed class LlmModelAuditRunner(
    ApplicationDbContext db,
    ILlmVendorRegistry vendors,
    ILlmModelCatalogClient catalog,
    IEmailSender emailSender,
    LlmModelAuditStateStore state,
    TimeProvider timeProvider,
    ILogger<LlmModelAuditRunner> logger)
{
    private static readonly SemaphoreSlim RunLock = new(1, 1);

    /// <summary>Full audit of every vendor. Records the run for the schedule; marks it successful only when no vendor check failed.</summary>
    public async Task<LlmModelAuditRunResult> RunAsync(CancellationToken cancellationToken)
    {
        await RunLock.WaitAsync(cancellationToken);
        try
        {
            DateTime now = timeProvider.GetUtcNow().UtcDateTime;
            await state.MarkRunStartedAsync(now, cancellationToken);
            LlmModelAuditRunResult result = await CheckCoreAsync(LlmVendors.All, now, cancellationToken);
            if (result.Complete)
            {
                await state.MarkSucceededAsync(now, cancellationToken);
            }

            return result;
        }
        finally
        {
            RunLock.Release();
        }
    }

    /// <summary>Save-time validation of the vendors whose model was just changed. Does not move the schedule.</summary>
    public async Task<LlmModelAuditRunResult> CheckChangedVendorsAsync(IReadOnlyCollection<string> changedVendors, CancellationToken cancellationToken)
    {
        await RunLock.WaitAsync(cancellationToken);
        try
        {
            return await CheckCoreAsync(changedVendors, timeProvider.GetUtcNow().UtcDateTime, cancellationToken);
        }
        finally
        {
            RunLock.Release();
        }
    }

    private async Task<LlmModelAuditRunResult> CheckCoreAsync(IEnumerable<string> scope, DateTime now, CancellationToken cancellationToken)
    {
        LlmProviderSettings settings = await LlmProviderSettingsStore.GetOrCreateAsync(db, cancellationToken);
        int newFindings = 0;
        int resolved = 0;
        List<LlmVendorCheck> checks = [];

        foreach (string vendor in scope)
        {
            string model = LlmProviderSettingsStore.ModelFor(settings, vendor);

            // A model that is no longer configured is done, whatever the vendor catalog says (#1086 AC 1).
            resolved += await ResolveWhereAsync(f => f.Vendor == vendor && f.Model != model, now, cancellationToken);

            LlmVendorEndpoint endpoint = vendors.Get(vendor);
            if (!endpoint.IsConfigured || string.IsNullOrWhiteSpace(endpoint.BaseUrl))
            {
                logger.LogInformation("LlmModelAudit: skipped {Vendor} (no key or base URL configured)", vendor);
                checks.Add(new LlmVendorCheck(vendor, model, LlmModelCheckResult.NotConfigured, null));
                continue;
            }

            LlmCatalogResult result = await catalog.ListModelsAsync(endpoint, cancellationToken);
            if (result.Outcome != LlmCatalogOutcome.Ok)
            {
                // Check failed (auth, HTTP, timeout, network, oversize, invalid): says nothing about the model, so no finding.
                checks.Add(new LlmVendorCheck(vendor, model, LlmModelCheckResult.CheckFailed, DescribeFailure(result)));
                continue;
            }

            if (result.Models.Contains(model))
            {
                resolved += await ResolveWhereAsync(f => f.Vendor == vendor && f.Model == model, now, cancellationToken);
                checks.Add(new LlmVendorCheck(vendor, model, LlmModelCheckResult.Present, null));
                continue;
            }

            checks.Add(new LlmVendorCheck(vendor, model, LlmModelCheckResult.Missing, null));
            if (await RecordMissingAsync(vendor, model, now, cancellationToken))
            {
                newFindings++;
            }
        }

        bool emailSent = await SendDigestAsync(now, cancellationToken);
        bool complete = checks.All(check => check.Result != LlmModelCheckResult.CheckFailed);
        return new LlmModelAuditRunResult(newFindings, resolved, emailSent, checks, complete);
    }

    private async Task<int> ResolveWhereAsync(Expression<Func<LlmModelFinding, bool>> predicate, DateTime now, CancellationToken cancellationToken)
    {
        List<LlmModelFinding> open = await db.LlmModelFindings
            .Where(f => f.Status == LlmModelFindingStatus.Open)
            .Where(predicate)
            .ToListAsync(cancellationToken);
        foreach (LlmModelFinding finding in open)
        {
            finding.Status = LlmModelFindingStatus.Resolved;
            finding.ResolvedUtc = now;
        }

        if (open.Count > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
        }

        return open.Count;
    }

    /// <summary>Creates the open finding, or refreshes it when already open. Returns true when a new finding was created.</summary>
    private async Task<bool> RecordMissingAsync(string vendor, string model, DateTime now, CancellationToken cancellationToken)
    {
        LlmModelFinding? existing = await db.LlmModelFindings
            .FirstOrDefaultAsync(f => f.Vendor == vendor && f.Model == model && f.Status == LlmModelFindingStatus.Open, cancellationToken);
        if (existing is not null)
        {
            existing.LastSeenUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            return false;
        }

        LlmModelFinding added = new()
        {
            Id = Guid.NewGuid(),
            Vendor = vendor,
            Model = model,
            Kind = LlmModelFindingKind.ModelMissing,
            Status = LlmModelFindingStatus.Open,
            FirstSeenUtc = now,
            LastSeenUtc = now
        };
        db.LlmModelFindings.Add(added);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            logger.LogWarning("LlmModelAudit: {Vendor} model {Model} is not in the vendor model list", vendor, model);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation })
        {
            // Another instance inserted the same open finding first (partial unique index): nothing new from this run.
            db.Entry(added).State = EntityState.Detached;
            return false;
        }
    }

    private static string DescribeFailure(LlmCatalogResult result) =>
        result.HttpStatus is { } status ? $"{result.Failure} (HTTP {status})" : result.Failure.ToString();

    private async Task<bool> SendDigestAsync(DateTime now, CancellationToken cancellationToken)
    {
        List<LlmModelFinding> pending = await db.LlmModelFindings
            .AsNoTracking()
            .Where(f => f.Status == LlmModelFindingStatus.Open && f.NotifiedUtc == null)
            .OrderBy(f => f.Vendor).ThenBy(f => f.Model)
            .ToListAsync(cancellationToken);
        if (pending.Count == 0)
        {
            return false;
        }

        List<Guid> ids = pending.Select(f => f.Id).ToList();
        int claimed = await db.LlmModelFindings
            .Where(f => ids.Contains(f.Id) && f.NotifiedUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(f => f.NotifiedUtc, now), cancellationToken);
        if (claimed == 0)
        {
            return false;
        }

        StringBuilder body = new();
        body.AppendLine("These configured LLM models were not found in the vendor model list:");
        foreach (LlmModelFinding finding in pending)
        {
            body.AppendLine($"- {finding.Vendor}: {finding.Model} (first seen {finding.FirstSeenUtc:u})");
        }

        body.AppendLine();
        body.AppendLine("Change the model on the Admin > AI providers page. Nothing was changed automatically.");

        bool sent = await emailSender.SendToAdminAsync("Quizymode: LLM model missing from vendor list", body.ToString(), cancellationToken);
        if (!sent)
        {
            // Release the claim so the next run retries.
            await db.LlmModelFindings
                .Where(f => ids.Contains(f.Id) && f.NotifiedUtc == now)
                .ExecuteUpdateAsync(setters => setters.SetProperty(f => f.NotifiedUtc, (DateTime?)null), CancellationToken.None);
        }

        return sent;
    }
}
