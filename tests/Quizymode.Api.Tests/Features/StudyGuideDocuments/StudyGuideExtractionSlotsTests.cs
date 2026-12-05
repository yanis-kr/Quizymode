using FluentAssertions;
using Microsoft.Extensions.Time.Testing;
using Quizymode.Api.Features.StudyGuideDocuments.Extraction;
using Xunit;

namespace Quizymode.Api.Tests.Features.StudyGuideDocuments;

public sealed class StudyGuideExtractionSlotsTests
{
    [Fact]
    public async Task QueuedRequestCancellation_NeverStartsWork()
    {
        StudyGuideExtractionSlots slots = new(1);
        using ManualResetEventSlim release = new();
        TaskCompletionSource started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        Task<int> active = slots.RunAsync(_ =>
        {
            started.SetResult();
            release.Wait();
            return 1;
        }, TimeSpan.FromSeconds(10), CancellationToken.None, () => { });
        try
        {
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
            using CancellationTokenSource cancelled = new();
            int calls = 0;
            Task<int> queued = slots.RunAsync(_ => Interlocked.Increment(ref calls), TimeSpan.FromSeconds(10), cancelled.Token, () => { });
            cancelled.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => queued);
            calls.Should().Be(0);
            slots.Available.Should().Be(0);
        }
        finally
        {
            release.Set();
            await active;
        }

        slots.Available.Should().Be(1);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DetachedWorker_RetainsSlotAndCancellationResourcesUntilCompletion(bool fault)
    {
        StudyGuideExtractionSlots slots = new(1);
        using ManualResetEventSlim release = new();
        using CancellationTokenSource cancelled = new();
        TaskCompletionSource started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource finished = new(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource observed = new(TaskCreationOptions.RunContinuationsAsynchronously);
        CancellationToken workerToken = default;
        bool tokenUsable = false;
        Task<int> active = slots.RunAsync(token =>
        {
            workerToken = token;
            started.SetResult();
            release.Wait();
            tokenUsable = token.WaitHandle.WaitOne(0);
            finished.SetResult();
            if (fault)
            {
                throw new InvalidOperationException("controlled worker failure");
            }

            return 1;
        }, TimeSpan.FromSeconds(10), cancelled.Token, () => observed.SetResult());
        try
        {
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
            cancelled.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => active);
            slots.Available.Should().Be(0);
            Task<int> queued = slots.RunAsync(_ => 2, TimeSpan.FromMilliseconds(100), CancellationToken.None, () => { });
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => queued);
            slots.Available.Should().Be(0);
        }
        finally
        {
            release.Set();
            await finished.Task.WaitAsync(TimeSpan.FromSeconds(5));
        }

        if (fault)
        {
            await observed.Task.WaitAsync(TimeSpan.FromSeconds(5));
        }

        (await slots.RunAsync(_ => 3, TimeSpan.FromSeconds(5), CancellationToken.None, () => { })).Should().Be(3);
        slots.Available.Should().Be(1);
        tokenUsable.Should().BeTrue();
        Action disposedToken = () => _ = workerToken.WaitHandle;
        disposedToken.Should().Throw<ObjectDisposedException>();
    }

    [Fact]
    public async Task QueueAndWorker_ConsumeOneDeadline()
    {
        FakeTimeProvider time = new();
        StudyGuideExtractionSlots slots = new(1, time);
        using ManualResetEventSlim release = new();
        using ManualResetEventSlim finishSecond = new();
        TaskCompletionSource started = new(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource secondStarted = new(TaskCreationOptions.RunContinuationsAsynchronously);
        Task<int> first = slots.RunAsync(_ =>
        {
            started.SetResult();
            release.Wait();
            return 1;
        }, TimeSpan.FromSeconds(10), CancellationToken.None, () => { });
        try
        {
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Task<int> second = slots.RunAsync(token =>
            {
                secondStarted.SetResult();
                token.WaitHandle.WaitOne();
                finishSecond.Wait();
                token.ThrowIfCancellationRequested();
                return 2;
            }, TimeSpan.FromMilliseconds(600), CancellationToken.None, () => { });
            time.Advance(TimeSpan.FromMilliseconds(350));
            second.IsCompleted.Should().BeFalse();
            release.Set();
            await secondStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
            time.Advance(TimeSpan.FromMilliseconds(249));
            second.IsCompleted.Should().BeFalse();
            time.Advance(TimeSpan.FromMilliseconds(1));
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => second.WaitAsync(TimeSpan.FromSeconds(5)));
        }
        finally
        {
            release.Set();
            finishSecond.Set();
            await first;
        }

        (await slots.RunAsync(_ => 3, TimeSpan.FromSeconds(5), CancellationToken.None, () => { })).Should().Be(3);
    }

    [Fact]
    public async Task WorkerFailure_ReleasesCapacityExactlyOnce()
    {
        StudyGuideExtractionSlots slots = new(1);
        await Assert.ThrowsAsync<InvalidOperationException>(() => slots.RunAsync<int>(
            _ => throw new InvalidOperationException("controlled failure"), TimeSpan.FromSeconds(5), CancellationToken.None, () => { }));
        slots.Available.Should().Be(1);
        (await slots.RunAsync(_ => 1, TimeSpan.FromSeconds(5), CancellationToken.None, () => { })).Should().Be(1);
        slots.Available.Should().Be(1);
    }
}
