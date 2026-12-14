using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.LlmModelAudit;

/// <summary>
/// Persisted schedule state for the model audit (#1086). The scheduled run is claimed with a compare-and-set on
/// <see cref="LlmModelAuditState.LastRunUtc"/>, so two instances cannot both start the same scheduled run and a restart
/// keeps the 24 h clock where it was.
/// </summary>
internal sealed class LlmModelAuditStateStore(ApplicationDbContext db)
{
    public Task<LlmModelAuditState?> GetAsync(CancellationToken cancellationToken) =>
        db.LlmModelAuditStates.AsNoTracking().FirstOrDefaultAsync(s => s.Id == LlmModelAuditState.SingletonId, cancellationToken);

    /// <summary>Atomically moves <c>LastRunUtc</c> from the observed value to <paramref name="nowUtc"/>. False when another worker already did.</summary>
    public async Task<bool> TryClaimScheduledRunAsync(DateTime? observedLastRunUtc, DateTime nowUtc, CancellationToken cancellationToken)
    {
        await EnsureRowAsync(cancellationToken);
        IQueryable<LlmModelAuditState> match = observedLastRunUtc is { } observed
            ? db.LlmModelAuditStates.Where(s => s.Id == LlmModelAuditState.SingletonId && s.LastRunUtc == observed)
            : db.LlmModelAuditStates.Where(s => s.Id == LlmModelAuditState.SingletonId && s.LastRunUtc == null);
        return await match.ExecuteUpdateAsync(set => set.SetProperty(s => s.LastRunUtc, nowUtc), cancellationToken) == 1;
    }

    public async Task MarkRunStartedAsync(DateTime nowUtc, CancellationToken cancellationToken)
    {
        await EnsureRowAsync(cancellationToken);
        await db.LlmModelAuditStates
            .Where(s => s.Id == LlmModelAuditState.SingletonId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.LastRunUtc, nowUtc), cancellationToken);
    }

    public async Task MarkSucceededAsync(DateTime nowUtc, CancellationToken cancellationToken)
    {
        await EnsureRowAsync(cancellationToken);
        await db.LlmModelAuditStates
            .Where(s => s.Id == LlmModelAuditState.SingletonId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.LastSuccessfulRunUtc, nowUtc), cancellationToken);
    }

    /// <summary>Creates the singleton row if missing. A concurrent insert of the same key is fine.</summary>
    private async Task EnsureRowAsync(CancellationToken cancellationToken)
    {
        if (await db.LlmModelAuditStates.AsNoTracking().AnyAsync(s => s.Id == LlmModelAuditState.SingletonId, cancellationToken))
        {
            return;
        }

        LlmModelAuditState row = new() { Id = LlmModelAuditState.SingletonId };
        db.LlmModelAuditStates.Add(row);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException)
        {
            // Another instance created it first; detach only this row so other tracked changes stay intact.
            db.Entry(row).State = EntityState.Detached;
        }
    }
}
