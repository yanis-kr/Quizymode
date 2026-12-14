using System.Net;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Quizymode.Api.Data;
using Quizymode.Api.Features.StudyGuideDocuments;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Xunit;

namespace Quizymode.Api.Tests.Features.StudyGuideDocuments;

/// <summary>#1066: the user allowance and the vendor resource budget are accounted separately (AC 6.6.69 to 6.6.71).</summary>
public sealed class StudyGuideBudgetAccountingTests : StudyGuideDocumentFixture
{
    /// <summary>One section containing the quotes the fake vendor cites, distinct per seed.</summary>
    private static string QuotableText(string seed) => $"# Topic {seed}\n\n{StudyGuideTestData.SectionText}";

    private static FakeVendorHandler Success() =>
        new((_, _) => FakeVendorHandler.Completion(StudyGuideTestData.QuestionsJson()));

    private static FakeVendorHandler Failing(HttpStatusCode status = HttpStatusCode.ServiceUnavailable) =>
        new((_, _) => FakeVendorHandler.Status(status));

    private async Task ClaimAsync(Guid generationId)
    {
        DbContext.ChangeTracker.Clear();
        SectionGeneration generation = await DbContext.SectionGenerations.SingleAsync(g => g.Id == generationId);
        generation.Status = SectionGenerationStatus.Processing;
        generation.Attempts++;
        generation.LeaseUntilUtc = Clock.UtcNow.AddMinutes(5);
        await DbContext.SaveChangesAsync();
        DbContext.ChangeTracker.Clear();
    }

    private async Task<SectionGeneration> ProcessAsync(
        Guid generationId,
        FakeVendorHandler handler,
        IConfiguration? keys = null,
        CancellationToken cancellationToken = default)
    {
        await ClaimAsync(generationId);
        await StudyGuideTestData.Processor(DbContext, handler, Clock, keys, GenerationOptions)
            .ProcessAsync(generationId, cancellationToken);
        DbContext.ChangeTracker.Clear();
        return await DbContext.SectionGenerations.AsNoTracking().Include(g => g.Candidates).SingleAsync(g => g.Id == generationId);
    }

    private async Task<(StudyGuideDocumentContracts.Document Document, Guid GenerationId)> QueueOneAsync(string seed)
    {
        StudyGuideDocumentContracts.Document document = await CreateTextAsync(QuotableText(seed));
        (await GenerateAsync(document, document.Sections)).IsSuccess.Should().BeTrue();
        return (document, await GenerationIdOfAsync(document.Sections[0].Id));
    }

    private Task<List<int>> ChargeCostsAsync() =>
        DbContext.StudyGuideQuotaCharges.AsNoTracking().Select(charge => charge.Cost).ToListAsync();

    private Task<List<LlmAttempt>> AttemptsAsync() =>
        DbContext.LlmAttempts.AsNoTracking().OrderBy(attempt => attempt.CreatedUtc).ToListAsync();

    private Task<bool> ExhaustedAsync() =>
        StudyGuideQuota.IsResourceBudgetExhaustedAsync(DbContext, GenerationOptions, Clock.UtcNow, CancellationToken.None);

    [Fact]
    public async Task Success_ChargesOnce_AndASecondSubmitIsFree()
    {
        (StudyGuideDocumentContracts.Document document, Guid id) = await QueueOneAsync("alpha");
        (await ProcessAsync(id, Success())).Status.Should().Be(SectionGenerationStatus.Completed);

        Result<GenerateStudyGuideSections.Response?> again = await GenerateAsync(document, document.Sections);

        again.Value!.ChargedSections.Should().Be(0);
        again.Value.Quota.DailyUsed.Should().Be(1);
        (await ChargeCostsAsync()).Should().Equal(1);
        (await AttemptsAsync()).Should().ContainSingle().Which.InputTokens.Should().Be(1200);
    }

    [Fact]
    public async Task ProviderFailure_RefundsTheAllowance_ButKeepsTheAttempt()
    {
        (StudyGuideDocumentContracts.Document document, Guid id) = await QueueOneAsync("alpha");

        (await ProcessAsync(id, Failing())).Status.Should().Be(SectionGenerationStatus.Failed);

        (await ChargeCostsAsync()).Should().Equal(0);
        StudyGuideQuotaSnapshot quota = await StudyGuideQuota.GetAsync(DbContext, UserA, GenerationOptions, Clock.UtcNow, CancellationToken.None);
        quota.DailyUsed.Should().Be(0);
        quota.MonthlyUsed.Should().Be(0);
        quota.QueuedToday.Should().Be(1);
        quota.FailedThisMonth.Should().Be(1);
        (await AttemptsAsync()).Should().NotBeEmpty().And.OnlyContain(a => a.Outcome == LlmAttemptOutcome.ProviderError);
        StudyGuideDocumentContracts.Document? reloaded = await GetAsync(document.Id);
        reloaded!.Quota.DailyUsed.Should().Be(0);
    }

    [Fact]
    public async Task FailureWithoutAnyVendorCall_LeavesNothingBehind()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        FakeVendorHandler handler = Success();

        await ProcessAsync(id, handler, StudyGuideTestData.Keys(false, false, false));

        handler.Requests.Should().BeEmpty();
        (await ChargeCostsAsync()).Should().BeEmpty("a request that never reached a vendor costs no allowance and no attempt");
    }

    [Fact]
    public async Task AutomaticRetries_CountAsAttempts_AndChargeOnce()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        int calls = 0;
        FakeVendorHandler handler = new((_, _) => FakeVendorHandler.Completion(++calls == 1
            ? StudyGuideTestData.QuestionsJson(supported: 1, unsupported: 3)
            : StudyGuideTestData.QuestionsJson()));

        (await ProcessAsync(id, handler)).Status.Should().Be(SectionGenerationStatus.Completed);

        (await AttemptsAsync()).Should().HaveCount(2);
        (await ChargeCostsAsync()).Should().Equal(1);
    }

    [Fact]
    public async Task DailyAttemptLimit_CountsFailedSections_AndResetsTheNextDay()
    {
        GenerationOptions.FreeDailySections = 1;
        for (int i = 0; i < 2; i++)
        {
            (_, Guid id) = await QueueOneAsync($"seed{i}");
            await ProcessAsync(id, Failing());
        }

        StudyGuideDocumentContracts.Document third = await CreateTextAsync(QuotableText("third"));
        Result<GenerateStudyGuideSections.Response?> refused = await GenerateAsync(third, third.Sections);

        refused.Error.Code.Should().Be(StudyGuideDocumentErrors.AttemptLimitCode);
        (await ChargeCostsAsync()).Should().HaveCount(2);

        Clock.UtcNow = Clock.UtcNow.AddDays(1);
        (await GenerateAsync(third, third.Sections)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task MonthlyFailedSectionLimit_RefusesFurtherSections_ButCachedOnesStayFree()
    {
        GenerationOptions.FreeMonthlyFailedSections = 1;
        (StudyGuideDocumentContracts.Document done, Guid doneId) = await QueueOneAsync("done");
        await ProcessAsync(doneId, Success());
        (_, Guid failedId) = await QueueOneAsync("failed");
        await ProcessAsync(failedId, Failing());

        StudyGuideDocumentContracts.Document next = await CreateTextAsync(QuotableText("next"));
        (await GenerateAsync(next, next.Sections)).Error.Code.Should().Be(StudyGuideDocumentErrors.AttemptLimitCode);
        (await GenerateAsync(done, done.Sections)).IsSuccess.Should().BeTrue("nothing new is queued");
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests, false)]
    [InlineData(HttpStatusCode.Unauthorized, false)]
    [InlineData(HttpStatusCode.RequestTimeout, true)]
    [InlineData(HttpStatusCode.InternalServerError, true)]
    public async Task UnknownUsage_IsEstimated_ExceptWhenTheVendorRefusedTheCall(HttpStatusCode status, bool countsTokens)
    {
        await SetRoutesAsync([LlmVendors.Gemini], [LlmVendors.Gemini]);
        (_, Guid id) = await QueueOneAsync("alpha");
        await ProcessAsync(id, Failing(status));
        // Room for the next call's estimate only, so any tokens counted so far exhaust the budget.
        GenerationOptions.MonthlyTokenBudget = GenerationOptions.UnknownInputTokens + GenerationOptions.MaxTokens;

        (await ExhaustedAsync()).Should().Be(countsTokens);

        GenerationOptions.MonthlyAttemptBudget = 1;
        (await ExhaustedAsync()).Should().BeTrue("every call counts as an attempt");
    }

    [Fact]
    public async Task ReportedUsage_CountsAgainstTheTokenBudget_AndRefusesQueueing()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        await ProcessAsync(id, Success());
        GenerationOptions.MonthlyTokenBudget = 1200 + 800 + GenerationOptions.UnknownInputTokens + GenerationOptions.MaxTokens - 1;

        StudyGuideDocumentContracts.Document next = await CreateTextAsync(QuotableText("next"));
        Result<GenerateStudyGuideSections.Response?> refused = await GenerateAsync(next, next.Sections);

        refused.Error.Code.Should().Be(StudyGuideDocumentErrors.BudgetReachedCode);
        (await ChargeCostsAsync()).Should().Equal(1);

        Clock.UtcNow = Clock.UtcNow.AddMonths(1);
        (await GenerateAsync(next, next.Sections)).IsSuccess.Should().BeTrue("the budget is per calendar month");
    }

    [Fact]
    public async Task BudgetUsedUpBeforeTheJobRuns_CallsNoVendor_AndRefunds()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        GenerationOptions.MonthlyAttemptBudget = 0;
        FakeVendorHandler handler = Success();

        (await ProcessAsync(id, handler)).Status.Should().Be(SectionGenerationStatus.Failed);

        handler.Requests.Should().BeEmpty();
        (await ChargeCostsAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task BudgetUsedUpMidRoute_StopsCallingVendors()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        GenerationOptions.MonthlyAttemptBudget = 1;
        FakeVendorHandler handler = Failing();

        (await ProcessAsync(id, handler)).Status.Should().Be(SectionGenerationStatus.Failed);

        handler.Requests.Should().ContainSingle();
        (await ChargeCostsAsync()).Should().Equal(0);
    }

    [Fact]
    public async Task BudgetUsedUpAfterAPartialResult_KeepsItAndCharges()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        GenerationOptions.MonthlyAttemptBudget = 1;
        FakeVendorHandler handler = new((_, _) => FakeVendorHandler.Completion(StudyGuideTestData.QuestionsJson(supported: 1, unsupported: 3)));

        SectionGeneration completed = await ProcessAsync(id, handler);

        completed.Status.Should().Be(SectionGenerationStatus.Completed);
        completed.Candidates.Should().ContainSingle();
        handler.Requests.Should().ContainSingle();
        (await ChargeCostsAsync()).Should().Equal(1);
    }

    [Fact]
    public async Task AWorkerStoppedMidCall_StillLeavesTheAttemptCounted()
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        using CancellationTokenSource stopping = new();
        FakeVendorHandler handler = new((_, _) =>
        {
            stopping.Cancel();
            throw new OperationCanceledException(stopping.Token);
        });

        await FluentActions.Awaiting(() => ProcessAsync(id, handler, cancellationToken: stopping.Token))
            .Should().ThrowAsync<OperationCanceledException>();

        DbContext.ChangeTracker.Clear();
        (await AttemptsAsync()).Should().ContainSingle().Which.Outcome.Should().Be(LlmAttemptOutcome.Unknown);
        (await ChargeCostsAsync()).Should().Equal([1], "the job is still running and will be reclaimed");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AStaleWorker_WritesNothingAfterAnotherWorkerTookTheJob(bool vendorSucceeds)
    {
        (_, Guid id) = await QueueOneAsync("alpha");
        FakeVendorHandler handler = new((_, _) =>
        {
            using ApplicationDbContext other = CreateDbContext();
            other.SectionGenerations.Where(g => g.Id == id)
                .ExecuteUpdate(setters => setters.SetProperty(g => g.Attempts, g => g.Attempts + 1));
            return vendorSucceeds
                ? FakeVendorHandler.Completion(StudyGuideTestData.QuestionsJson())
                : FakeVendorHandler.Status(HttpStatusCode.ServiceUnavailable);
        });

        SectionGeneration generation = await ProcessAsync(id, handler);

        generation.Status.Should().Be(SectionGenerationStatus.Processing);
        generation.Candidates.Should().BeEmpty();
        generation.SourceText.Should().NotBeNull();
        (await ChargeCostsAsync()).Should().Equal([1], "only the worker holding the job may refund");
        handler.Requests.Should().ContainSingle("a lost job stops calling vendors");
    }

    [Fact]
    public async Task Cleanup_NeverTrimsAttemptsWithinTheBudgetMonth()
    {
        DbContext.LlmAttempts.Add(new LlmAttempt { Id = Guid.NewGuid(), Vendor = "Gemini", Model = "m", CreatedUtc = Clock.UtcNow.AddDays(-31) });
        await DbContext.SaveChangesAsync();

        await StudyGuideCleanupService.CleanupAsync(DbContext, Clock.UtcNow, 1, CancellationToken.None);

        (await DbContext.LlmAttempts.CountAsync()).Should().Be(1);
    }

    [Fact]
    public void AttemptLimit_MapsTo429()
    {
        IResult result = StudyGuideDocumentResults.Problem(Result.Failure(StudyGuideDocumentErrors.AttemptLimit("slow down")));

        result.Should().BeOfType<ProblemHttpResult>().Which.StatusCode.Should().Be(StatusCodes.Status429TooManyRequests);
    }
}
