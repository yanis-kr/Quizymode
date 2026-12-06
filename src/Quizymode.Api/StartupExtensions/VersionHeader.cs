using System.Reflection;

namespace Quizymode.Api.StartupExtensions;

// #1007: lets post-deploy and smoke checks read the deployed version from the probes. Only /health and /alive carry it.
internal static class VersionHeader
{
    public const string Name = "X-Quizymode-Version";

    internal static readonly string Value = ReadVersion(typeof(VersionHeader).Assembly);

    public static IApplicationBuilder UseVersionHeader(this IApplicationBuilder app) =>
        app.Use(static (context, next) =>
        {
            PathString path = context.Request.Path;
            if (path.Equals("/health", StringComparison.OrdinalIgnoreCase)
                || path.Equals("/alive", StringComparison.OrdinalIgnoreCase))
            {
                context.Response.OnStarting(static state =>
                {
                    HttpContext http = (HttpContext)state;
                    http.Response.Headers[Name] = Value;
                    return Task.CompletedTask;
                }, context);
            }

            return next(context);
        });

    // major.minor.patch only: everything from '+' (the source revision) is dropped, as in StartupLogger.
    private static string ReadVersion(Assembly assembly)
    {
        string? full = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion
                       ?? assembly.GetName().Version?.ToString();
        if (full is null)
        {
            return "Unknown";
        }

        int plus = full.IndexOf('+');
        return plus >= 0 ? full[..plus] : full;
    }
}
