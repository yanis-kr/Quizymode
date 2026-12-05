using System.Diagnostics.Metrics;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using Moq;
using Quizymode.Api.Features.Media;
using Quizymode.Api.Services.Startup;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Media;

/// <summary>AC 7.9.3, 7.9.8, 7.9.9: the series the alert rules read exist from startup, and each cleanup run is counted.</summary>
[Collection("MediaMetrics")]
public sealed class MediaAlertSeriesTests : DatabaseTestFixture
{
    private sealed record Sample(string Instrument, long Value, Dictionary<string, string?> Tags);

    private sealed class ThrowingScopeFactory : IServiceScopeFactory
    {
        public IServiceScope CreateScope() => throw new InvalidOperationException("scope unavailable");
    }

    private static MeterListener Listen(List<Sample> sink)
    {
        MeterListener listener = new()
        {
            InstrumentPublished = (instrument, l) => { if (instrument.Meter.Name == "Quizymode.Media") l.EnableMeasurementEvents(instrument); }
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            Dictionary<string, string?> map = [];
            foreach (KeyValuePair<string, object?> tag in tags) map[tag.Key] = tag.Value?.ToString();
            lock (sink) { sink.Add(new Sample(instrument.Name, value, map)); }
        });
        listener.Start();
        return listener;
    }

    private static string Key(Sample s) => s.Instrument + "|" + string.Join(",", s.Tags.OrderBy(t => t.Key).Select(t => $"{t.Key}={t.Value}"));

    private MediaCleanupWorker BuildCleanup(IServiceScopeFactory scopes, StartupGate gate, TimeProvider time)
    {
        Mock<IHostEnvironment> environment = new();
        environment.SetupGet(e => e.EnvironmentName).Returns(Environments.Development);
        return new MediaCleanupWorker(scopes, Options.Create(new MediaOptions { CleanupEnabled = true }), new FakeMediaObjectStore(), environment.Object, gate, time, NullLogger<MediaCleanupWorker>.Instance);
    }

    /// <summary>Advances the fake clock until a cleanup sample arrives (the timer registers after the gate wait finishes).</summary>
    private static async Task<List<Sample>> RunUntilCleanupSampleAsync(BackgroundService worker, FakeTimeProvider time, StartupGate gate, List<Sample> seen, TimeSpan delay)
    {
        gate.Open();
        await worker.StartAsync(CancellationToken.None);
        List<Sample> atFirstSample = [];
        try
        {
            DateTime deadline = DateTime.UtcNow.AddSeconds(15);
            while (DateTime.UtcNow < deadline)
            {
                lock (seen)
                {
                    if (seen.Any(s => s.Instrument == "quizymode.media.cleanup" && s.Value > 0)) { atFirstSample = [.. seen]; break; }
                }
                time.Advance(delay + TimeSpan.FromSeconds(1));
                await Task.Delay(20);
            }
        }
        finally { await worker.StopAsync(CancellationToken.None); }
        // The snapshot is taken at the first cleanup sample, so a slow first run cannot let a second timer tick add another sample.
        return atFirstSample;
    }

    [Fact]
    public async Task CleanupWorker_CompletedRun_AddsExactlyOneRunSampleAndNoFailure()
    {
        List<Sample> seen = [];
        using MeterListener listener = Listen(seen);
        FakeTimeProvider time = new();
        StartupGate gate = new();
        ServiceProvider provider = new ServiceCollection().AddSingleton(DbContext).BuildServiceProvider();
        MediaCleanupWorker worker = BuildCleanup(provider.GetRequiredService<IServiceScopeFactory>(), gate, time);

        List<Sample> all = await RunUntilCleanupSampleAsync(worker, time, gate, seen, MediaCleanupWorker.StartupDelay);

        List<Sample> cleanup = all.Where(s => s.Instrument == "quizymode.media.cleanup" && s.Value > 0).ToList();
        cleanup.Should().ContainSingle(s => s.Tags["outcome"] == "run" && s.Value == 1);
        cleanup.Should().NotContain(s => s.Tags["outcome"] == "failure");
    }

    [Fact]
    public async Task CleanupWorker_ThrowingRun_AddsFailureAndNoRunSample()
    {
        List<Sample> seen = [];
        using MeterListener listener = Listen(seen);
        FakeTimeProvider time = new();
        StartupGate gate = new();
        MediaCleanupWorker worker = BuildCleanup(new ThrowingScopeFactory(), gate, time);

        List<Sample> all = await RunUntilCleanupSampleAsync(worker, time, gate, seen, MediaCleanupWorker.StartupDelay);

        List<Sample> cleanup = all.Where(s => s.Instrument == "quizymode.media.cleanup" && s.Value > 0).ToList();
        cleanup.Should().Contain(s => s.Tags["outcome"] == "failure");
        cleanup.Should().NotContain(s => s.Tags["outcome"] == "run");
    }

    [Fact]
    public async Task MetricsWorker_AfterStartupDelay_EmitsZeroSampleForExactlyTheAlertSeries()
    {
        List<Sample> seen = [];
        using MeterListener listener = Listen(seen);
        FakeTimeProvider time = new();
        ServiceProvider provider = new ServiceCollection().AddSingleton(DbContext).BuildServiceProvider();
        MediaMetricsWorker worker = new(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<MediaMetricsWorker>.Instance, time);

        await worker.StartAsync(CancellationToken.None);
        try
        {
            DateTime deadline = DateTime.UtcNow.AddSeconds(15);
            while (DateTime.UtcNow < deadline)
            {
                lock (seen) { if (seen.Count > 0) break; }
                time.Advance(MediaMetricsWorker.StartupDelay + TimeSpan.FromSeconds(1));
                await Task.Delay(20);
            }
            await Task.Delay(100);
        }
        finally { await worker.StopAsync(CancellationToken.None); }

        List<string> keys;
        lock (seen) { keys = seen.Where(s => s.Value == 0).Select(Key).Distinct().OrderBy(k => k, StringComparer.Ordinal).ToList(); }

        List<string> expected =
        [
            "quizymode.media.cleanup|outcome=retry", "quizymode.media.cleanup|outcome=failure", "quizymode.media.cleanup|outcome=missing", "quizymode.media.cleanup|outcome=run",
            "quizymode.media.advisory|outcome=Unavailable",
            "quizymode.media.uploads|outcome=Media.StorageFailed",
            "quizymode.media.deliveries|mode=proxy,outcome=error", "quizymode.media.deliveries|mode=cloudfront,outcome=error",
            "quizymode.media.withdrawals|outcome=ok",
            .. MediaLifecycleEndpoints.Categories.Select(c => $"quizymode.media.reports|category={c}")
        ];
        keys.Should().BeEquivalentTo(expected.Select(Normalize));
    }

    private static string Normalize(string key)
    {
        string[] parts = key.Split('|');
        return parts[0] + "|" + string.Join(",", parts[1].Split(',').OrderBy(t => t, StringComparer.Ordinal));
    }
}
