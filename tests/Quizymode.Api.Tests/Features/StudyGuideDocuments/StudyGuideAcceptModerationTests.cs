using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using Quizymode.Api.Features.StudyGuideDocuments;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Xunit;

namespace Quizymode.Api.Tests.Features.StudyGuideDocuments;

/// <summary>#944: accepting generated questions into a collection that is already public.</summary>
public sealed class StudyGuideAcceptModerationTests : StudyGuideDocumentFixture
{
    private Task<Result<AcceptStudyGuideCandidates.Response?>> AcceptAsync(
        string documentId,
        IEnumerable<AcceptStudyGuideCandidates.CandidateEdit> candidates,
        IReadOnlyCollection<Guid>? autoSaveSectionIds = null) =>
        AcceptStudyGuideCandidates.HandleAsync(
            Guid.Parse(documentId),
            new AcceptStudyGuideCandidates.Request(candidates.ToList()),
            DbContext,
            StudyGuideTestData.User(UserA).Object,
            SimHashService,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            Mock.Of<IAuditService>(),
            StudyGuideTestData.Moderation(),
            DocumentOptions.RetentionDays,
            Clock.UtcNow,
            CancellationToken.None,
            autoSaveSectionIds: autoSaveSectionIds);

    private static AcceptStudyGuideCandidates.CandidateEdit Pick(StudyGuideDocumentContracts.Candidate candidate) =>
        new(Guid.Parse(candidate.Id), null, null, null, null);

    /// <summary>A document whose collection holds one accepted question; its second candidate has a blocked rationale.</summary>
    private async Task<StudyGuideDocumentContracts.Document> DocumentWithCollectionAsync(bool isPublic)
    {
        StudyGuideDocumentContracts.Document document = await CreateTextAsync(MultiSectionText(2), title: "Europe Capitals");
        await GenerateAsync(document, document.Sections.Take(1));
        await CompleteGenerationAsync(await GenerationIdOfAsync(document.Sections[0].Id), candidates: 3);
        document = (await GetAsync(document.Id))!;
        Result<AcceptStudyGuideCandidates.Response?> first = await AcceptAsync(
            document.Id, [Pick(document.Sections[0].Candidates[0])]);
        Guid collectionId = Guid.Parse(first.Value!.CollectionId);
        Collection collection = await DbContext.Collections.SingleAsync(c => c.Id == collectionId);
        collection.IsPublic = isPublic;
        Guid secondId = Guid.Parse(document.Sections[0].Candidates[1].Id);
        GenerationCandidate candidate = await DbContext.GenerationCandidates.SingleAsync(c => c.Id == secondId);
        candidate.IncorrectAnswerRationaleJson = "{\"0\":\"A badword reason.\"}";
        await DbContext.SaveChangesAsync();
        DbContext.ChangeTracker.Clear();
        return document;
    }

    [Fact]
    public async Task Accept_IntoPublicCollection_BlockedCandidateRejectsEverythingAndIsNamed()
    {
        StudyGuideDocumentContracts.Document document = await DocumentWithCollectionAsync(isPublic: true);
        List<StudyGuideDocumentContracts.Candidate> candidates = document.Sections[0].Candidates;

        Result<AcceptStudyGuideCandidates.Response?> result = await AcceptAsync(
            document.Id, [Pick(candidates[1]), Pick(candidates[2])]);

        result.Error.Code.Should().Be(StudyGuideDocumentErrors.ProfanityBlocked.Code);
        result.Error.Should().BeOfType<BlockedContentError>().Which.Items.Should().Equal(
            new BlockedContent("incorrectAnswerRationale[0]", CandidateId: Guid.Parse(candidates[1].Id)));
        (await DbContext.Items.CountAsync()).Should().Be(1);
        (await DbContext.CollectionItems.CountAsync()).Should().Be(1);
        (await DbContext.StudyGuideAcceptedCandidates.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Accept_IntoPrivateCollection_DoesNotCheckTheRationale()
    {
        StudyGuideDocumentContracts.Document document = await DocumentWithCollectionAsync(isPublic: false);

        Result<AcceptStudyGuideCandidates.Response?> result = await AcceptAsync(
            document.Id, [Pick(document.Sections[0].Candidates[1])]);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
        result.Value!.CreatedCount.Should().Be(1);
    }

    [Fact]
    public async Task Accept_SeveralBlockedCandidates_NamesEachOne()
    {
        StudyGuideDocumentContracts.Document document = await DocumentWithCollectionAsync(isPublic: true);
        List<StudyGuideDocumentContracts.Candidate> candidates = document.Sections[0].Candidates;

        Result<AcceptStudyGuideCandidates.Response?> result = await AcceptAsync(document.Id,
        [
            Pick(candidates[2]) with { Question = "Why badword?" },
            Pick(candidates[1]) with { Explanation = "A badword." }
        ]);

        result.Error.Should().BeOfType<BlockedContentError>().Which.Items.Should().BeEquivalentTo(
        [
            new BlockedContent("explanation", CandidateId: Guid.Parse(candidates[1].Id)),
            new BlockedContent("question", CandidateId: Guid.Parse(candidates[2].Id))
        ]);
        (await DbContext.Items.CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task AutoSave_IntoPublicCollection_SkipsTheBlockedCandidate()
    {
        StudyGuideDocumentContracts.Document document = await DocumentWithCollectionAsync(isPublic: true);

        Result<AcceptStudyGuideCandidates.Response?> result = await AcceptAsync(
            document.Id,
            document.Sections[0].Candidates.Select(Pick),
            autoSaveSectionIds: [Guid.Parse(document.Sections[0].Id)]);

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
        result.Value!.CreatedCount.Should().Be(1);
        (await DbContext.CollectionItems.CountAsync()).Should().Be(2);
    }
}
