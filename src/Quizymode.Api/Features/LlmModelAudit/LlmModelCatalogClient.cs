using System.Net;
using System.Text.Json;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;

namespace Quizymode.Api.Features.LlmModelAudit;

internal enum LlmCatalogOutcome
{
    Ok,
    Failed
}

/// <summary>Why a catalog check failed. Only the kind is shown to admins; no vendor body or key is stored (#1086).</summary>
internal enum LlmCatalogFailure
{
    None,
    Unauthorized,
    HttpError,
    Timeout,
    Network,
    Invalid,
    TooLarge
}

internal sealed record LlmCatalogResult(LlmCatalogOutcome Outcome, IReadOnlySet<string> Models, LlmCatalogFailure Failure = LlmCatalogFailure.None, int? HttpStatus = null);

internal interface ILlmModelCatalogClient
{
    Task<LlmCatalogResult> ListModelsAsync(LlmVendorEndpoint endpoint, CancellationToken cancellationToken);
}

/// <summary>
/// GET {BaseUrl}/models with the vendor key in a header (never in the URL). No generation, no token spend. Bounded:
/// 15 s timeout (set on the HttpClient), 1 MB body, 5000 entries. Logs vendor and a short reason only, never bodies or keys.
/// </summary>
internal sealed class HttpLlmModelCatalogClient(HttpClient httpClient, ILogger<HttpLlmModelCatalogClient> logger) : ILlmModelCatalogClient
{
    public const int MaxBodyBytes = 1_048_576;
    public const int MaxModels = 5000;

    // Gemini's OpenAI-compatible base has no model list (GET .../openai/models returns 404), so the
    // native list is used. Its default page holds 50 models, so the largest page is requested.
    internal static string ModelsUrl(string vendor, string baseUrl)
    {
        string trimmed = baseUrl.TrimEnd('/');
        if (!string.Equals(vendor, LlmVendors.Gemini, StringComparison.OrdinalIgnoreCase))
        {
            return trimmed + "/models";
        }

        const string openAiSuffix = "/openai";
        string root = trimmed.EndsWith(openAiSuffix, StringComparison.OrdinalIgnoreCase)
            ? trimmed[..^openAiSuffix.Length]
            : trimmed;
        return root + "/models?pageSize=1000";
    }

    public async Task<LlmCatalogResult> ListModelsAsync(LlmVendorEndpoint endpoint, CancellationToken cancellationToken)
    {
        try
        {
            bool isGemini = string.Equals(endpoint.Vendor, LlmVendors.Gemini, StringComparison.OrdinalIgnoreCase);
            using HttpRequestMessage request = new(HttpMethod.Get, ModelsUrl(endpoint.Vendor, endpoint.BaseUrl));
            if (isGemini)
            {
                request.Headers.TryAddWithoutValidation("x-goog-api-key", endpoint.ApiKey);
            }
            else
            {
                request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + endpoint.ApiKey);
            }

            using HttpResponseMessage response = await httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            {
                return Failed(endpoint.Vendor, LlmCatalogFailure.Unauthorized, (int)response.StatusCode);
            }

            if (response.StatusCode != HttpStatusCode.OK)
            {
                return Failed(endpoint.Vendor, LlmCatalogFailure.HttpError, (int)response.StatusCode);
            }

            if (response.Content.Headers.ContentLength > MaxBodyBytes)
            {
                return Failed(endpoint.Vendor, LlmCatalogFailure.TooLarge, null);
            }

            await using Stream stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            using MemoryStream buffer = new();
            byte[] chunk = new byte[16 * 1024];
            int read;
            while ((read = await stream.ReadAsync(chunk, cancellationToken)) > 0)
            {
                if (buffer.Length + read > MaxBodyBytes)
                {
                    return Failed(endpoint.Vendor, LlmCatalogFailure.TooLarge, null);
                }

                buffer.Write(chunk, 0, read);
            }

            return Parse(endpoint.Vendor, buffer.ToArray());
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return Failed(endpoint.Vendor, LlmCatalogFailure.Timeout, null);
        }
        catch (HttpRequestException)
        {
            return Failed(endpoint.Vendor, LlmCatalogFailure.Network, null);
        }
    }

    private LlmCatalogResult Parse(string vendor, byte[] body)
    {
        try
        {
            using JsonDocument document = JsonDocument.Parse(body);
            HashSet<string> models = new(StringComparer.Ordinal);
            foreach (string arrayName in new[] { "data", "models" })
            {
                if (document.RootElement.ValueKind != JsonValueKind.Object
                    || !document.RootElement.TryGetProperty(arrayName, out JsonElement array)
                    || array.ValueKind != JsonValueKind.Array)
                {
                    continue;
                }

                foreach (JsonElement item in array.EnumerateArray())
                {
                    string? id = ReadString(item, "id") ?? ReadString(item, "name");
                    if (string.IsNullOrWhiteSpace(id))
                    {
                        continue;
                    }

                    id = id.Trim();
                    models.Add(id.StartsWith("models/", StringComparison.Ordinal) ? id["models/".Length..] : id);
                    if (models.Count >= MaxModels)
                    {
                        break;
                    }
                }
            }

            return new LlmCatalogResult(LlmCatalogOutcome.Ok, models);
        }
        catch (JsonException)
        {
            return Failed(vendor, LlmCatalogFailure.Invalid, null);
        }
    }

    private static string? ReadString(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private LlmCatalogResult Failed(string vendor, LlmCatalogFailure failure, int? httpStatus)
    {
        logger.LogWarning("LlmModelAudit: model list check failed for {Vendor}: {Failure} {HttpStatus}", vendor, failure, httpStatus);
        return new LlmCatalogResult(LlmCatalogOutcome.Failed, new HashSet<string>(), failure, httpStatus);
    }
}
