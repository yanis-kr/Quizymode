using System.Net;
using System.Xml.Linq;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Quizymode.Api.Services.Startup;
using Quizymode.Api.StartupExtensions;
using Xunit;

namespace Quizymode.Api.Tests.StartupExtensions;

// #1007: X-Quizymode-Version on /health and /alive (any case), set before the startup gate so its 503 carries it.
public sealed class VersionHeaderHttpTests
{
    private const string Header = "X-Quizymode-Version";

    [Fact]
    public void Value_IsMajorMinorPatch_WithNoBuildMetadata_AndMatchesQuizymodeVersion()
    {
        VersionHeader.Value.Should().MatchRegex(@"^\d+\.\d+\.\d+$");
        VersionHeader.Value.Should().NotContain("+");
        VersionHeader.Value.Should().Be(ReadQuizymodeVersion());
    }

    [Fact]
    public async Task Production_RealPipeline_ClosedGate_HealthIs503AndAliveIs200_BothCarryTheVersion()
    {
        await using RealApiHost host = await RealApiHost.StartAsync();

        using HttpResponseMessage health = await host.GetAsync("/health");
        using HttpResponseMessage alive = await host.GetAsync("/alive");
        using HttpResponseMessage upper = await host.GetAsync("/HEALTH");
        using HttpResponseMessage other = await host.GetAsync("/categories");

        health.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        alive.StatusCode.Should().Be(HttpStatusCode.OK);
        foreach (HttpResponseMessage response in new[] { health, alive, upper })
        {
            response.Headers.GetValues(Header).Should().Equal(VersionHeader.Value);
            response.Headers.GetValues("X-Content-Type-Options").Should().Equal("nosniff");
        }

        other.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        other.Headers.Contains(Header).Should().BeFalse();
    }

    [Theory]
    [InlineData("/health")]
    [InlineData("/alive")]
    [InlineData("/HEALTH")]
    [InlineData("/Alive")]
    public async Task OpenGate_ProbesAre200_WithTheVersion(string path)
    {
        await using GateHost host = await GateHost.StartAsync(open: true);

        using HttpResponseMessage response = await host.Client.GetAsync(path);

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Headers.GetValues(Header).Should().Equal(VersionHeader.Value);
    }

    [Fact]
    public async Task ClosedGate_HealthIs503_WithTheVersion()
    {
        await using GateHost host = await GateHost.StartAsync(open: false);

        using HttpResponseMessage response = await host.Client.GetAsync("/health");

        response.StatusCode.Should().Be(HttpStatusCode.ServiceUnavailable);
        response.Headers.GetValues(Header).Should().Equal(VersionHeader.Value);
    }

    [Theory]
    [InlineData("/api/ping")]
    [InlineData("/health/")]
    [InlineData("/health/ready")]
    public async Task OtherPaths_DoNotCarryTheVersion(string path)
    {
        await using GateHost host = await GateHost.StartAsync(open: true);

        using HttpResponseMessage response = await host.Client.GetAsync(path);

        response.Headers.Contains(Header).Should().BeFalse();
    }

    private static string ReadQuizymodeVersion()
    {
        DirectoryInfo? directory = new(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Directory.Build.props")))
        {
            directory = directory.Parent;
        }

        string props = Path.Combine(directory!.FullName, "Directory.Build.props");
        return XDocument.Load(props).Descendants("QuizymodeVersion").Single().Value.Trim();
    }

    private static string ServerAddress(WebApplication app) =>
        app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();

    private sealed class RealApiHost(WebApplication app) : IAsyncDisposable
    {
        public HttpClient Client { get; } = new() { BaseAddress = new Uri(ServerAddress(app)) };

        // /alive is not exempt from the host check, so every request uses the first listed host.
        public Task<HttpResponseMessage> GetAsync(string path)
        {
            HttpRequestMessage request = new(HttpMethod.Get, path);
            request.Headers.Host = app.Configuration["HostFiltering:AllowedHosts:0"];
            return Client.SendAsync(request);
        }

        public static async Task<RealApiHost> StartAsync()
        {
            DirectoryInfo? directory = new(AppContext.BaseDirectory);
            while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Directory.Build.props")))
            {
                directory = directory.Parent;
            }

            WebApplicationBuilder builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                EnvironmentName = Environments.Production,
                ContentRootPath = Path.Combine(directory!.FullName, "src", "Quizymode.Api"),
            });
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:quizymode"] = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none;Timeout=1",
            });

            builder.ConfigureServices();
            builder.Services.RemoveAll<IHostedService>();

            WebApplication app = builder.Build();
            app.ConfigurePipeline();
            await app.StartAsync();
            return new RealApiHost(app);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.DisposeAsync();
        }
    }

    /// <summary>The version header and the startup gate in ConfigurePipeline's order, with the gate opened by the test.</summary>
    private sealed class GateHost(WebApplication app) : IAsyncDisposable
    {
        public HttpClient Client { get; } = new() { BaseAddress = new Uri(ServerAddress(app)) };

        public static async Task<GateHost> StartAsync(bool open)
        {
            WebApplicationBuilder builder = WebApplication.CreateBuilder(new WebApplicationOptions
            {
                EnvironmentName = Environments.Production,
            });
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            StartupGate gate = new();
            builder.Services.AddSingleton(gate);
            builder.Services.AddHealthChecks()
                .AddCheck("self", () => HealthCheckResult.Healthy(), ["live"])
                .AddCheck<StartupGateHealthCheck>(StartupGateHealthCheck.Name, tags: [StartupGateHealthCheck.ReadyTag]);

            WebApplication app = builder.Build();
            app.UseVersionHeader();
            app.UseMiddleware<StartupGateMiddleware>();
            app.MapDefaultEndpoints();
            app.MapGet("/api/ping", () => Results.Ok("pong"));
            if (open)
            {
                gate.Open();
            }

            await app.StartAsync();
            return new GateHost(app);
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.DisposeAsync();
        }
    }
}
