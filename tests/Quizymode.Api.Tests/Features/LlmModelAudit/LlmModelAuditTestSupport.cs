using Microsoft.Extensions.Configuration;
using Quizymode.Api.Features.LlmModelAudit;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Email;

namespace Quizymode.Api.Tests.Features.LlmModelAudit;

internal sealed class FakeCatalogClient : ILlmModelCatalogClient
{
    private readonly Dictionary<string, LlmCatalogResult> _results = new(StringComparer.OrdinalIgnoreCase);

    public List<string> Calls { get; } = [];

    public void SetModels(string vendor, params string[] models) =>
        _results[vendor] = new LlmCatalogResult(LlmCatalogOutcome.Ok, models.ToHashSet(StringComparer.Ordinal));

    public void SetFailed(string vendor, LlmCatalogFailure failure = LlmCatalogFailure.HttpError, int? httpStatus = 503) =>
        _results[vendor] = new LlmCatalogResult(LlmCatalogOutcome.Failed, new HashSet<string>(), failure, httpStatus);

    public Task<LlmCatalogResult> ListModelsAsync(LlmVendorEndpoint endpoint, CancellationToken cancellationToken)
    {
        lock (Calls)
        {
            Calls.Add(endpoint.Vendor);
        }

        // A vendor a test did not set up is unreachable, so the check fails rather than throwing.
        return Task.FromResult(_results.TryGetValue(endpoint.Vendor, out LlmCatalogResult? result)
            ? result
            : new LlmCatalogResult(LlmCatalogOutcome.Failed, new HashSet<string>(), LlmCatalogFailure.Network));
    }
}

internal sealed class CountingEmailSender : IEmailSender
{
    private int _sent;

    public bool Configured { get; set; } = true;

    public bool IsConfigured => Configured;

    public int Sent => _sent;

    public List<string> Bodies { get; } = [];

    public Task<bool> SendToAdminAsync(string subject, string body, CancellationToken cancellationToken, string? htmlBody = null)
    {
        if (!Configured)
        {
            return Task.FromResult(false);
        }

        Interlocked.Increment(ref _sent);
        lock (Bodies)
        {
            Bodies.Add(body);
        }

        return Task.FromResult(true);
    }

    /// <summary>Recipient sends (to, subject, body), recorded whatever <see cref="RecipientOutcome"/> is.</summary>
    public List<(string To, string Subject, string Body)> RecipientSends { get; } = [];

    public EmailSendOutcome RecipientOutcome { get; set; } = EmailSendOutcome.Sent;

    /// <summary>When set, each recipient send waits for this before returning.</summary>
    public TaskCompletionSource? RecipientGate { get; set; }

    public async Task<EmailSendOutcome> SendToRecipientAsync(string recipient, string subject, string body, CancellationToken cancellationToken)
    {
        lock (RecipientSends)
        {
            RecipientSends.Add((recipient, subject, body));
        }

        if (RecipientGate is not null)
        {
            await RecipientGate.Task;
        }

        return RecipientOutcome;
    }
}

internal static class LlmModelAuditTestSupport
{
    /// <summary>A registry where only the named vendors have a (fake) key.</summary>
    public static ILlmVendorRegistry Registry(params string[] keyedVendors)
    {
        Dictionary<string, string?> values = [];
        foreach (string vendor in keyedVendors)
        {
            values[$"{vendor}:ApiKey"] = "test-key";
        }

        return new LlmVendorRegistry(new ConfigurationBuilder().AddInMemoryCollection(values).Build());
    }
}
