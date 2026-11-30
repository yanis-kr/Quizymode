using Npgsql;
using Quizymode.Api.Shared.Kernel;
using Serilog;

namespace Quizymode.Api.Shared.Http;

/// <summary>Explicit server failures for the public discovery reads; legacy Error.Problem mappings stay unchanged.</summary>
internal sealed record RequestFailureError : Error
{
    private RequestFailureError(string code, string description, Exception exception, string operation, string outcome, int statusCode)
        : base(code, description, ErrorType.Failure)
    {
        Exception = exception;
        Operation = operation;
        Outcome = outcome;
        StatusCode = statusCode;
    }

    public string Operation { get; }
    public string Outcome { get; }
    public int StatusCode { get; }

    public static RequestFailureError FromException(string code, string description, Exception exception, string operation)
    {
        // Npgsql wraps command read timeouts in NpgsqlException. A cancellation SQLSTATE alone is ambiguous.
        bool databaseTimeout = exception is NpgsqlException { InnerException: TimeoutException };
        string outcome = databaseTimeout ? "database_timeout"
            : exception is OperationCanceledException ? "unknown_cancellation" : "unexpected_exception";
        return new(code, description, exception, operation, outcome,
            databaseTimeout ? StatusCodes.Status503ServiceUnavailable : StatusCodes.Status500InternalServerError);
    }

    public IResult ToResult() => new FailureResult(this, Results.Problem(
        title: Code, detail: Description, statusCode: StatusCode));

    private sealed class FailureResult(RequestFailureError failure, IResult inner)
        : IResult, IStatusCodeHttpResult, IValueHttpResult, IContentTypeHttpResult
    {
        public int? StatusCode => failure.StatusCode;
        public object? Value => (inner as IValueHttpResult)?.Value;
        public string? ContentType => (inner as IContentTypeHttpResult)?.ContentType;

        public Task ExecuteAsync(HttpContext context)
        {
            IDiagnosticContext diagnostic = context.RequestServices.GetRequiredService<IDiagnosticContext>();
            diagnostic.SetException(failure.Exception!);
            diagnostic.Set("Outcome", failure.Outcome);
            diagnostic.Set("Code", failure.Code);
            if (failure.Exception is NpgsqlException)
            {
                diagnostic.Set("Dependency", "postgresql");
            }
            diagnostic.Set("Operation", failure.Operation);
            RequestFailureLogging.Enrich(context, diagnostic);
            return inner.ExecuteAsync(context);
        }
    }
}
