using System.Globalization;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Admin.DailyDigest;

/// <summary>
/// One provider's usage in the digest window (#1054). <see cref="RequestsWithTokens"/> below <see cref="Requests"/> means some
/// replies carried no token counts (failed calls, timeouts), which is different from zero tokens.
/// <see cref="CostSource"/> is <c>Free</c>, <c>Billed</c> (the vendor's billing API), <c>Estimated</c> (LlmPricing config) or <c>None</c>.
/// </summary>
internal sealed record LlmUsageRow(
    string Provider,
    int Requests,
    int RequestsWithTokens,
    long InputTokens,
    long OutputTokens,
    string CostSource,
    decimal? CostUsd)
{
    public const string SourceFree = "Free";
    public const string SourceBilled = "Billed";
    public const string SourceEstimated = "Estimated";
    public const string SourceNone = "None";

    public long TotalTokens => InputTokens + OutputTokens;
}

/// <summary>The LLM usage section; <see cref="Unavailable"/> means the telemetry query failed, which is not zero usage.</summary>
internal sealed record LlmUsageSection(DateTime StartUtc, DateTime EndUtc, List<LlmUsageRow> Rows, bool Unavailable = false);

/// <summary>Spend the vendor itself billed for a window. Null means unavailable (no admin key, failure).</summary>
internal interface IOpenAiCostsClient
{
    Task<decimal?> GetCostUsdAsync(DateTime startUtc, DateTime endUtc, CancellationToken cancellationToken);
}

/// <summary>
/// OpenAI Costs API (<c>GET /v1/organization/costs</c>, documented, needs an Admin key that is separate from the chat key:
/// <c>OpenAI:AdminApiKey</c> or <c>OPENAI_ADMIN_KEY</c>). OpenAI buckets costs by UTC day. No prepaid-credit API is documented, so none is called.
/// Any failure returns null; the key and the response body are never logged.
/// </summary>
internal sealed class OpenAiCostsClient(HttpClient http, IConfiguration configuration, ILogger<OpenAiCostsClient> logger) : IOpenAiCostsClient
{
    public async Task<decimal?> GetCostUsdAsync(DateTime startUtc, DateTime endUtc, CancellationToken cancellationToken)
    {
        string? key = configuration["OpenAI:AdminApiKey"];
        if (string.IsNullOrWhiteSpace(key))
        {
            key = configuration["OPENAI_ADMIN_KEY"];
        }

        if (string.IsNullOrWhiteSpace(key))
        {
            return null;
        }

        try
        {
            string baseUrl = configuration["OpenAI:BaseUrl"] is { Length: > 0 } configured ? configured.Trim().TrimEnd('/') : "https://api.openai.com/v1";
            long start = new DateTimeOffset(startUtc, TimeSpan.Zero).ToUnixTimeSeconds();
            long end = new DateTimeOffset(endUtc, TimeSpan.Zero).ToUnixTimeSeconds();
            using HttpRequestMessage request = new(HttpMethod.Get, $"{baseUrl}/organization/costs?start_time={start}&end_time={end}&bucket_width=1d&limit=7");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key.Trim());
            using HttpResponseMessage response = await http.SendAsync(request, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("DailyDigest: OpenAI costs unavailable (HTTP {Status})", (int)response.StatusCode);
                return null;
            }

            await using Stream body = await response.Content.ReadAsStreamAsync(cancellationToken);
            using JsonDocument json = await JsonDocument.ParseAsync(body, cancellationToken: cancellationToken);
            decimal total = 0m;
            foreach (JsonElement bucket in json.RootElement.GetProperty("data").EnumerateArray())
            {
                foreach (JsonElement result in bucket.GetProperty("results").EnumerateArray())
                {
                    JsonElement amount = result.GetProperty("amount");
                    if (amount.TryGetProperty("currency", out JsonElement currency)
                        && !string.Equals(currency.GetString(), "usd", StringComparison.OrdinalIgnoreCase))
                    {
                        return null;
                    }

                    total += amount.GetProperty("value").GetDecimal();
                }
            }

            return Math.Round(total, 4, MidpointRounding.AwayFromZero);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning("DailyDigest: OpenAI costs unavailable ({ErrorType})", ex.GetType().Name);
            return null;
        }
    }
}

/// <summary>
/// Builds <see cref="LlmUsageSection"/> from the existing <c>LlmAttempts</c> telemetry (tokens as returned by the vendors) for a
/// rolling window, one row per configured provider plus any provider that has attempts (#1054).
/// </summary>
internal sealed class LlmUsageReport(ApplicationDbContext db, ILlmVendorRegistry vendors, IConfiguration configuration, IOpenAiCostsClient openAiCosts)
{
    internal static readonly TimeSpan Window = TimeSpan.FromHours(24);

    private sealed record Group(string Vendor, string Model, int Requests, int WithTokens, long Input, long Output);

    public async Task<LlmUsageSection> BuildAsync(DateTime endUtc, CancellationToken cancellationToken)
    {
        DateTime start = endUtc - Window;
        List<Group> groups = await db.LlmAttempts.AsNoTracking()
            .Where(attempt => attempt.CreatedUtc >= start && attempt.CreatedUtc < endUtc)
            .GroupBy(attempt => new { attempt.Vendor, attempt.Model })
            .Select(group => new Group(
                group.Key.Vendor,
                group.Key.Model,
                group.Count(),
                group.Count(attempt => attempt.InputTokens != null || attempt.OutputTokens != null),
                group.Sum(attempt => (long)(attempt.InputTokens ?? 0)),
                group.Sum(attempt => (long)(attempt.OutputTokens ?? 0))))
            .ToListAsync(cancellationToken);

        HashSet<string> freeVendors = (configuration.GetSection("LlmUsage:FreeVendors").Get<string[]>() ?? [])
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        List<string> providers = LlmVendors.All.Where(vendor => vendors.IsConfigured(vendor)).ToList();
        foreach (string vendor in groups.Select(group => group.Vendor).Distinct(StringComparer.Ordinal).OrderBy(name => name, StringComparer.Ordinal))
        {
            if (!providers.Contains(vendor, StringComparer.OrdinalIgnoreCase))
            {
                providers.Add(vendor);
            }
        }

        List<LlmUsageRow> rows = [];
        foreach (string provider in providers)
        {
            List<Group> own = groups.Where(group => string.Equals(group.Vendor, provider, StringComparison.OrdinalIgnoreCase)).ToList();
            rows.Add(await RowAsync(provider, own, freeVendors, start, endUtc, cancellationToken));
        }

        return new LlmUsageSection(start, endUtc, rows);
    }

    private async Task<LlmUsageRow> RowAsync(
        string provider,
        List<Group> own,
        HashSet<string> freeVendors,
        DateTime start,
        DateTime end,
        CancellationToken cancellationToken)
    {
        int requests = own.Sum(group => group.Requests);
        int withTokens = own.Sum(group => group.WithTokens);
        long input = own.Sum(group => group.Input);
        long output = own.Sum(group => group.Output);

        bool vendorFree = freeVendors.Contains(provider) || LlmPricing.IsFreeTier(provider, string.Empty);
        if (vendorFree || (own.Count > 0 && own.All(group => LlmPricing.IsFreeTier(group.Vendor, group.Model))))
        {
            return new LlmUsageRow(provider, requests, withTokens, input, output, LlmUsageRow.SourceFree, 0m);
        }

        if (string.Equals(provider, LlmVendors.OpenAI, StringComparison.OrdinalIgnoreCase)
            && await openAiCosts.GetCostUsdAsync(start, end, cancellationToken) is { } billed)
        {
            return new LlmUsageRow(provider, requests, withTokens, input, output, LlmUsageRow.SourceBilled, billed);
        }

        if (requests == 0)
        {
            return new LlmUsageRow(provider, 0, 0, 0, 0, LlmUsageRow.SourceEstimated, 0m);
        }

        decimal total = 0m;
        foreach (Group group in own)
        {
            if (LlmPricing.EstimateCostUsd(configuration, group.Vendor, group.Model, group.Input, group.Output) is not { } cost)
            {
                return new LlmUsageRow(provider, requests, withTokens, input, output, LlmUsageRow.SourceNone, null);
            }

            total += cost;
        }

        return new LlmUsageRow(provider, requests, withTokens, input, output, LlmUsageRow.SourceEstimated, total);
    }

    internal static string FormatUsd(decimal value) => value.ToString(value < 0.01m && value > 0 ? "0.0000" : "0.00", CultureInfo.InvariantCulture);
}
