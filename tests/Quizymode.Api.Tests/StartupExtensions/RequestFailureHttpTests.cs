using System.Collections.Concurrent;
using System.Data.Common;
using System.Diagnostics;
using System.Net;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Quizymode.Api.Tests.TestFixtures;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Npgsql;
using Quizymode.Api.Data;
using Quizymode.Api.Services.Startup;
using Quizymode.Api.StartupExtensions;
using Serilog;
using Serilog.Core;
using Serilog.Events;
using Xunit;

namespace Quizymode.Api.Tests.StartupExtensions;

// ConfigureServices replaces Serilog's process-wide logger; isolate these real-pipeline hosts.
[Collection("RequestFailureLogging")]
public sealed class RequestFailureHttpTests
{
    [Theory]
    [InlineData("/featured", "Featured.GetFailed")]
    [InlineData("/collections/discover", "Collections.DiscoverFailed")]
    public async Task ServerFailures_AreSafe_Classified_AndLoggedOnce(string route, string code)
    {
        foreach ((Exception exception, int status, string outcome) in new (Exception, int, string)[]
        {
            (new NpgsqlException("internal-secret", new TimeoutException("internal-secret")), 503, "database_timeout"),
            (new OperationCanceledException("internal-secret"), 500, "unknown_cancellation"),
            (new InvalidOperationException("internal-secret"), 500, "unexpected_exception"),
            (new TimeoutException("internal-secret"), 500, "unexpected_exception"),
            (new NpgsqlException("internal-secret"), 500, "unexpected_exception"),
            (new PostgresException("internal-secret", "ERROR", "ERROR", "57014"), 500, "unexpected_exception"),
        })
        {
            await using TestHost host = await TestHost.StartAsync(exception);
            using HttpResponseMessage response = await host.Client.GetAsync(route);
            response.StatusCode.Should().Be((HttpStatusCode)status);
            string body = await response.Content.ReadAsStringAsync();
            body.Should().NotContain("internal-secret").And.NotContain("stackTrace");
            using JsonDocument problem = JsonDocument.Parse(body);
            problem.RootElement.GetProperty("title").GetString().Should().Be(code);
            LogEvent completion = host.Completion();
            completion.Level.Should().Be(LogEventLevel.Error);
            completion.Exception.Should().BeSameAs(exception);
            completion.Exception!.StackTrace.Should().NotBeNullOrEmpty();
            Scalar(completion, "Outcome").Should().Be(outcome);
            Scalar(completion, "Code").Should().Be(code);
            Scalar(completion, "StatusCode").Should().Be(status);
            Scalar(completion, "RouteTemplate").Should().Be(route.TrimStart('/'));
            Scalar(completion, "RequestId").Should().NotBeNull();
            Scalar(completion, "TraceId").Should().NotBeNull();
            if (exception is NpgsqlException)
            {
                Scalar(completion, "Dependency").Should().Be("postgresql");
            }
            else
            {
                completion.Properties.Should().NotContainKey("Dependency");
            }
            Scalar(completion, "Operation").Should().NotBeNull();
            Convert.ToDouble(Scalar(completion, "Elapsed")).Should().BeGreaterThanOrEqualTo(0);
            host.Events.Where(IsApplicationError).Should().ContainSingle();
        }
    }

    [Theory]
    [InlineData("/featured", false)]
    [InlineData("/featured", true)]
    [InlineData("/collections/discover", false)]
    [InlineData("/collections/discover", true)]
    public async Task RequestAbort_IsInformation_AndPreservesStartedResponse(string route, bool started)
    {
        await using TestHost host = await TestHost.StartAsync(new OperationCanceledException("disconnect"), abort: true, started: started);
        using HttpResponseMessage response = await host.Client.GetAsync(route);
        response.StatusCode.Should().Be((HttpStatusCode)(started ? 202 : 499));
        (await response.Content.ReadAsStringAsync()).Should().Be(started ? "already sent" : "");
        host.ResponseHadStarted.Should().Be(started);
        LogEvent completion = host.Completion();
        completion.Level.Should().Be(LogEventLevel.Information);
        completion.Exception.Should().BeNull();
        Scalar(completion, "Outcome").Should().Be("request_aborted");
        host.Events.Where(IsApplicationError).Should().BeEmpty();
    }

    [Fact]
    public async Task SuccessAndValidation_KeepTheirHttpContracts()
    {
        await using TestHost host = await TestHost.StartAsync();
        foreach (string route in new[] { "/featured", "/collections/discover" })
        {
            using HttpResponseMessage response = await host.Client.GetAsync(route);
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            using JsonDocument body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            body.RootElement.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(
                route == "/featured" ? new[] { "sets", "collections" } : new[] { "items", "totalCount" });
        }
        using HttpResponseMessage invalid = await host.Client.GetAsync("/collections/discover?keywords=one");
        invalid.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await invalid.Content.ReadAsStringAsync()).Should().Contain("Collections.Discover.KeywordsRequireCategory");
        host.Events.Last(e => e.Properties.ContainsKey("Elapsed")).Level.Should().Be(LogEventLevel.Warning);
    }

    private static object? Scalar(LogEvent log, string key) => ((ScalarValue)log.Properties[key]).Value;
    private static bool IsApplicationError(LogEvent log) => log.Level >= LogEventLevel.Error &&
        (!log.Properties.TryGetValue("SourceContext", out LogEventPropertyValue? source) || !source.ToString().Contains("Microsoft.EntityFrameworkCore"));

    private sealed class Sink : ILogEventSink
    {
        public ConcurrentQueue<LogEvent> Events { get; } = new();
        public void Emit(LogEvent logEvent) => Events.Enqueue(logEvent);
    }

    private sealed class TestHost(WebApplication app, SqliteConnection connection, Sink sink, FailureInterceptor interceptor) : IAsyncDisposable
    {
        public HttpClient Client { get; } = new() { BaseAddress = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First()) };
        public IEnumerable<LogEvent> Events => sink.Events;
        public bool ResponseHadStarted => interceptor.ResponseHadStarted;
        public LogEvent Completion() => Events.Should().ContainSingle(e => e.Properties.ContainsKey("Elapsed")).Subject;

        public static async Task<TestHost> StartAsync(Exception? failure = null, bool abort = false, bool started = false)
        {
            DirectoryInfo? root = new(AppContext.BaseDirectory);
            while (root is not null && !File.Exists(Path.Combine(root.FullName, "Directory.Build.props"))) root = root.Parent;
            WebApplicationBuilder builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                EnvironmentName = Environments.Production,
                ContentRootPath = Path.Combine(root!.FullName, "src", "Quizymode.Api"),
            });
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:quizymode"] = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none",
                ["HostFiltering:AllowedHosts:0"] = "127.0.0.1",
            });
            builder.ConfigureServices();
            builder.Services.RemoveAll<IHostedService>();
            builder.Services.RemoveAll<ApplicationDbContext>();
            builder.Services.RemoveAll<DbContextOptions<ApplicationDbContext>>();
            builder.Services.RemoveAll<Microsoft.EntityFrameworkCore.Infrastructure.IDbContextOptionsConfiguration<ApplicationDbContext>>();
            SqliteConnection connection = new("DataSource=:memory:");
            await connection.OpenAsync();
            FailureInterceptor interceptor = new(failure, abort, started);
            builder.Services.AddDbContext<ApplicationDbContext>(options => options.UseSqlite(connection).ReplaceService<IModelCustomizer, TestModelCustomizer>().AddInterceptors(interceptor));
            Sink sink = new();
            builder.Host.UseSerilog((_, configuration) => configuration.MinimumLevel.Debug().WriteTo.Sink(sink));
            WebApplication app = builder.Build();
            using (IServiceScope scope = app.Services.CreateScope())
            {
                await scope.ServiceProvider.GetRequiredService<ApplicationDbContext>().Database.EnsureCreatedAsync();
            }
            interceptor.Enabled = true;
            app.Services.GetRequiredService<StartupGate>().Open();
            app.Use(async (context, next) =>
            {
                using CancellationTokenSource cancellation = new();
                context.RequestAborted = cancellation.Token;
                interceptor.Context = context;
                interceptor.Cancellation = cancellation;
                using Activity activity = new Activity("request-failure-test").Start();
                await next(context);
            });
            app.ConfigurePipeline();
            await app.StartAsync();
            return new(app, connection, sink, interceptor);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.DisposeAsync();
            await connection.DisposeAsync();
        }
    }

    private sealed class FailureInterceptor(Exception? failure, bool abort, bool started) : DbCommandInterceptor
    {
        public bool Enabled { get; set; }
        public HttpContext? Context { get; set; }
        public CancellationTokenSource? Cancellation { get; set; }
        public bool ResponseHadStarted { get; private set; }
        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (Enabled && failure is not null)
            {
                if (started)
                {
                    Context!.Response.StatusCode = 202;
                    await Context.Response.WriteAsync("already sent");
                    await Context.Response.StartAsync();
                }
                ResponseHadStarted = Context!.Response.HasStarted;
                if (abort) Cancellation!.Cancel();
                throw failure;
            }
            return result;
        }
    }
}

[CollectionDefinition("RequestFailureLogging", DisableParallelization = true)]
public sealed class RequestFailureLoggingCollection { }
