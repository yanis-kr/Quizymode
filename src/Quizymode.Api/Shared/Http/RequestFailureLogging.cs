using System.Diagnostics;
using Serilog;

namespace Quizymode.Api.Shared.Http;

internal static class RequestFailureLogging
{
    private static readonly object AbortKey = new();

    public static bool IsRequestAborted(HttpContext context) => context.Items.ContainsKey(AbortKey);

    public static void RecordAbort(HttpContext context)
    {
        context.Items[AbortKey] = true;
        IDiagnosticContext diagnostic = context.RequestServices.GetRequiredService<IDiagnosticContext>();
        diagnostic.Set("Outcome", "request_aborted");
        Enrich(context, diagnostic);
    }

    public static void Enrich(HttpContext context, IDiagnosticContext diagnostic)
    {
        diagnostic.Set("RouteTemplate", (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? context.Request.Path.Value ?? "");
        diagnostic.Set("RequestId", context.TraceIdentifier);
        if (Activity.Current is { } activity)
        {
            diagnostic.Set("TraceId", activity.TraceId.ToString());
        }
    }
}
