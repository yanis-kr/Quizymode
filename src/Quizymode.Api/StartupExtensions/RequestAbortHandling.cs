using Quizymode.Api.Shared.Http;

namespace Quizymode.Api.StartupExtensions;

internal static partial class StartupExtensions
{
    // Installed inside the developer exception page so ordinary disconnects are absorbed first.
    internal static IApplicationBuilder UseRequestAbortHandling(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        try
        {
            await next(context);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            RequestFailureLogging.RecordAbort(context);
            if (!context.Response.HasStarted)
            {
                context.Response.StatusCode = 499;
            }
        }
    });
}
