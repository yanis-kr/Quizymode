namespace Quizymode.Api.Shared.Models;

/// <summary>
/// Persisted schedule state for the LLM model-list audit (#1086). One fixed row. <see cref="LastRunUtc"/> drives the next
/// scheduled run, so a deploy or restart cannot reset the 24 h clock. <see cref="LastSuccessfulRunUtc"/> is set only when a
/// full run checked every configured vendor and none failed.
/// </summary>
public sealed class LlmModelAuditState
{
    public static readonly Guid SingletonId = new("0d1635e5-0000-4000-8000-000000001086");

    public Guid Id { get; set; }

    public DateTime? LastRunUtc { get; set; }

    public DateTime? LastSuccessfulRunUtc { get; set; }
}
