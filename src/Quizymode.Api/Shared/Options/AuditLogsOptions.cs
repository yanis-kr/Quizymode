using System.Collections.Frozen;

namespace Quizymode.Api.Shared.Options;

internal sealed class AuditLogsOptions(string? excludedEmails = null)
{
    public const string ExcludedEmailsKey = "AuditLogs:ExcludedEmails";

    public FrozenSet<string> ExcludedEmails { get; } =
        (excludedEmails?.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [])
        .ToFrozenSet(StringComparer.OrdinalIgnoreCase);

    public static AuditLogsOptions FromConfiguration(IConfiguration configuration) =>
        new(configuration[ExcludedEmailsKey]);
}
