namespace Quizymode.Api.Features.StudyGuideDocuments.Extraction;

/// <summary>Worker lifetime owns capacity, including after a caller's deadline or cancellation.</summary>
internal sealed class StudyGuideExtractionSlots(int maxConcurrent, TimeProvider? timeProvider = null)
{
    private readonly SemaphoreSlim _slots = new(maxConcurrent, maxConcurrent);

    internal int Available => _slots.CurrentCount;

    public async Task<T> RunAsync<T>(
        Func<CancellationToken, T> work,
        TimeSpan timeout,
        CancellationToken cancellationToken,
        Action observeLateFault)
    {
        CancellationTokenSource timeoutCancellation = new(timeout, timeProvider ?? TimeProvider.System);
        CancellationTokenSource deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCancellation.Token);
        CancellationToken token = deadline.Token;
        try
        {
            await _slots.WaitAsync(token);
        }
        catch
        {
            deadline.Dispose();
            timeoutCancellation.Dispose();
            throw;
        }

        // Always run the wrapper after acquisition so its finally owns both resources exactly once.
        Task<T> running = Task.Run(() =>
        {
            try
            {
                token.ThrowIfCancellationRequested();
                return work(token);
            }
            finally
            {
                deadline.Dispose();
                timeoutCancellation.Dispose();
                _slots.Release();
            }
        }, CancellationToken.None);

        try
        {
            return await running.WaitAsync(token);
        }
        catch (OperationCanceledException)
        {
            _ = running.ContinueWith(
                faulted =>
                {
                    _ = faulted.Exception;
                    observeLateFault();
                },
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
            throw;
        }
    }
}
