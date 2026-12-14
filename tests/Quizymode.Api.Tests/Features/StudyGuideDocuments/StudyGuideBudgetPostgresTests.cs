using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Features.StudyGuideDocuments;
using Quizymode.Api.Features.StudyGuideDocuments.Generation;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Shared.Options;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.StudyGuideDocuments;

/// <summary>#1066 on real PostgreSQL: the advisory locks behind the limits and the budget query. Requires Docker.</summary>
[Trait("Category", "Postgres")]
public sealed class StudyGuideBudgetPostgresTests(PostgresContainerFixture fixture) : IClassFixture<PostgresContainerFixture>
{
    private static readonly DateTime Now = new(2026, 11, 2, 12, 0, 0, DateTimeKind.Utc);

    private async Task ResetAsync()
    {
        await using ApplicationDbContext db = fixture.CreateDbContext();
        await db.LlmAttempts.ExecuteDeleteAsync();
        await db.StudyGuideQuotaCharges.ExecuteDeleteAsync();
        await db.StudyGuideDocuments.ExecuteDeleteAsync();
        await db.SectionGenerations.ExecuteDeleteAsync();
    }

    private async Task<(Guid DocumentId, Guid SectionId)> SeedDocumentAsync(string userId, string? hash = null, string text = "Paris is the capital of France and Berlin is the capital of Germany.")
    {
        Guid documentId = Guid.NewGuid();
        Guid sectionId = Guid.NewGuid();
        hash ??= Guid.NewGuid().ToString("N");
        await using ApplicationDbContext db = fixture.CreateDbContext();
        db.StudyGuideDocuments.Add(new StudyGuideDocument
        {
            Id = documentId,
            UserId = userId,
            Title = "Notes",
            FileType = "txt",
            FileSha256 = Guid.NewGuid().ToString("N"),
            TextSha256 = hash,
            CategoryName = "geography",
            NavigationKeyword1 = "capitals",
            NavigationKeyword2 = "europe",
            CreatedUtc = Now,
            LastActivityUtc = Now,
            ExpiresUtc = Now.AddDays(30),
            Sections =
            [
                new StudyGuideSection
                {
                    Id = sectionId,
                    Index = 0,
                    Label = "Section 1",
                    TextSha256 = hash,
                    Text = text
                }
            ]
        });
        await db.SaveChangesAsync();
        return (documentId, sectionId);
    }

    private async Task<Result<GenerateStudyGuideSections.Response?>> GenerateAsync(
        (Guid DocumentId, Guid SectionId) document,
        string userId,
        StudyGuideGenerationOptions options)
    {
        await using ApplicationDbContext db = fixture.CreateDbContext();
        return await GenerateStudyGuideSections.HandleAsync(
            document.DocumentId,
            new GenerateStudyGuideSections.Request([document.SectionId]),
            db,
            userId,
            new LlmVendorRegistry(StudyGuideTestData.Keys()),
            options,
            30,
            Now,
            CancellationToken.None);
    }

    private async Task<int> ChargesAsync()
    {
        await using ApplicationDbContext db = fixture.CreateDbContext();
        return await db.StudyGuideQuotaCharges.CountAsync();
    }

    [SkippableFact]
    public async Task ConcurrentUsers_CannotOvershootTheMonthlySectionBudget()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await ResetAsync();
        StudyGuideGenerationOptions options = new() { MonthlySectionBudget = 1 };
        List<(string UserId, (Guid, Guid) Document)> users = [];
        for (int i = 0; i < 4; i++)
        {
            string userId = Guid.NewGuid().ToString();
            users.Add((userId, await SeedDocumentAsync(userId)));
        }

        Result<GenerateStudyGuideSections.Response?>[] results =
            await Task.WhenAll(users.Select(user => GenerateAsync(user.Document, user.UserId, options)));

        results.Count(r => r.IsSuccess).Should().Be(1);
        results.Where(r => r.IsFailure).Should().OnlyContain(r => r.Error.Code == StudyGuideDocumentErrors.BudgetReachedCode);
        (await ChargesAsync()).Should().Be(1);
    }

    [SkippableFact]
    public async Task ConcurrentDuplicateSubmits_ChargeOnce()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await ResetAsync();
        string userId = Guid.NewGuid().ToString();
        (Guid, Guid) document = await SeedDocumentAsync(userId);

        Result<GenerateStudyGuideSections.Response?>[] results =
            await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => GenerateAsync(document, userId, new())));

        results.Should().OnlyContain(r => r.IsSuccess);
        results.Sum(r => r.Value!.ChargedSections).Should().Be(1);
        (await ChargesAsync()).Should().Be(1);
    }

    [SkippableFact]
    public async Task ConcurrentRetriesOfOneSharedFailedGeneration_QueueItOnce()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await ResetAsync();
        string hash = Guid.NewGuid().ToString("N");
        await using (ApplicationDbContext db = fixture.CreateDbContext())
        {
            db.SectionGenerations.Add(new SectionGeneration
            {
                Id = Guid.NewGuid(),
                TextSha256 = hash,
                Status = SectionGenerationStatus.Failed,
                NotBeforeUtc = Now,
                CreatedUtc = Now,
                QueuedUtc = Now
            });
            await db.SaveChangesAsync();
        }

        string first = Guid.NewGuid().ToString();
        string second = Guid.NewGuid().ToString();
        (Guid, Guid) firstDocument = await SeedDocumentAsync(first, hash);
        (Guid, Guid) secondDocument = await SeedDocumentAsync(second, hash);

        Result<GenerateStudyGuideSections.Response?>[] results = await Task.WhenAll(
            GenerateAsync(firstDocument, first, new()),
            GenerateAsync(secondDocument, second, new()));

        results.Sum(r => r.Value!.ChargedSections).Should().Be(1, "the second request attaches to the queued retry");
    }

    [SkippableFact]
    public async Task ClaimedJob_IsProcessedAndKeepsItsCharge()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await ResetAsync();
        string userId = Guid.NewGuid().ToString();
        (Guid, Guid) document = await SeedDocumentAsync(userId, text: StudyGuideTestData.SectionText);
        (await GenerateAsync(document, userId, new())).IsSuccess.Should().BeTrue();

        Guid generationId;
        await using (ApplicationDbContext db = fixture.CreateDbContext())
        {
            SectionGeneration queued = await db.SectionGenerations.SingleAsync();
            generationId = queued.Id;
            queued.Status = SectionGenerationStatus.Processing;
            queued.Attempts++;
            queued.LeaseUntilUtc = Now.AddMinutes(5);
            await db.SaveChangesAsync();
        }

        FakeVendorHandler handler = new((_, _) => FakeVendorHandler.Completion(StudyGuideTestData.QuestionsJson()));
        await using (ApplicationDbContext db = fixture.CreateDbContext())
        {
            await StudyGuideTestData.Processor(db, handler, new TestClock(Now))
                .ProcessAsync(generationId, CancellationToken.None);
        }

        await using ApplicationDbContext read = fixture.CreateDbContext();
        (await read.SectionGenerations.SingleAsync()).Status.Should().Be(SectionGenerationStatus.Completed);
        (await read.LlmAttempts.SingleAsync()).Outcome.Should().Be(LlmAttemptOutcome.Success);
        (await read.StudyGuideQuotaCharges.SingleAsync()).Cost.Should().Be(1);
    }

    [SkippableFact]
    public async Task ResourceBudgetQuery_TranslatesForAnEmptyAndALargeMonth()
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        await ResetAsync();
        StudyGuideGenerationOptions options = new() { MonthlyTokenBudget = 5_000_000_000 };
        await using ApplicationDbContext db = fixture.CreateDbContext();

        (await StudyGuideQuota.IsResourceBudgetExhaustedAsync(db, options, Now, CancellationToken.None)).Should().BeFalse();

        for (int i = 0; i < 3; i++)
        {
            db.LlmAttempts.Add(new LlmAttempt
            {
                Id = Guid.NewGuid(),
                Vendor = "Gemini",
                Model = "m",
                InputTokens = 2_000_000_000,
                HttpStatus = i == 0 ? 429 : null,
                CreatedUtc = Now
            });
        }

        await db.SaveChangesAsync();
        (await StudyGuideQuota.IsResourceBudgetExhaustedAsync(db, options, Now, CancellationToken.None)).Should().BeTrue();
    }
}
