using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using Quizymode.Api.Data;
using Quizymode.Api.Features.StudyGuideDocuments;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Tests.TestFixtures;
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

/// <summary>Stored group labels on similarity links require the real pg_trgm lookup.</summary>
[Trait("Category", "Postgres")]
public sealed class StudyGuideAcceptGroupLabelPostgresTests(PostgresContainerFixture fixture)
    : ItemTestFixture, IClassFixture<PostgresContainerFixture>
{
    [SkippableTheory]
    [InlineData(false, true, false)]
    [InlineData(true, true, false)]
    [InlineData(false, false, false)]
    [InlineData(false, true, true)]
    public async Task Accept_StoredBlockedLabel_RefusesOrSkipsOnlyNewPublicMembership(
        bool autoSave, bool isPublic, bool alreadyMember)
    {
        Skip.If(fixture.UnavailableReason is not null, fixture.UnavailableReason);
        DateTime now = DateTime.UtcNow;
        string owner = Guid.NewGuid().ToString();
        Guid collectionId = Guid.NewGuid();
        Guid itemId = Guid.NewGuid();
        Guid documentId = Guid.NewGuid();
        Guid generationId = Guid.NewGuid();
        Guid sectionId = Guid.NewGuid();
        Guid blockedId = Guid.NewGuid();
        Guid cleanId = Guid.NewGuid();
        string question = $"Which city is the capital of France {Guid.NewGuid():N}?";
        await using ApplicationDbContext db = fixture.CreateDbContext();
        Category? category = await db.Categories.FirstOrDefaultAsync(c => c.Name == "geography");
        if (category is null)
        {
            category = new Category { Id = Guid.NewGuid(), Name = "geography", CreatedBy = owner, CreatedAt = now };
            db.Categories.Add(category);
        }
        Keyword first = new() { Id = Guid.NewGuid(), Name = "capitals", CreatedBy = owner, CreatedAt = now };
        Keyword second = new() { Id = Guid.NewGuid(), Name = "europe", CreatedBy = owner, CreatedAt = now };
        db.Keywords.AddRange(first, second);
        db.KeywordRelations.AddRange(
            new KeywordRelation { Id = Guid.NewGuid(), CategoryId = category.Id, ChildKeywordId = first.Id, CreatedAt = now },
            new KeywordRelation { Id = Guid.NewGuid(), CategoryId = category.Id, ParentKeywordId = first.Id, ChildKeywordId = second.Id, CreatedAt = now });
        db.Items.Add(new Item
        {
            Id = itemId, CategoryId = category.Id, CreatedBy = owner, CreatedAt = now,
            Question = question, CorrectAnswer = "Paris", IncorrectAnswers = ["London"], Explanation = "Because",
            GroupLabel = "badword", IsPrivate = false, FuzzySignature = "0000000000000000"
        });
        db.Collections.Add(new Collection { Id = collectionId, Name = "Study", CreatedBy = owner, CreatedAt = now, IsPublic = isPublic });
        if (alreadyMember)
            db.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collectionId, ItemId = itemId, AddedAt = now });
        string hash = Guid.NewGuid().ToString("N");
        db.SectionGenerations.Add(new SectionGeneration { Id = generationId, TextSha256 = hash,
            Status = SectionGenerationStatus.Completed, NotBeforeUtc = now, CreatedUtc = now, QueuedUtc = now, CompletedUtc = now });
        db.GenerationCandidates.AddRange(
            new GenerationCandidate { Id = blockedId, GenerationId = generationId, Index = 0, Question = question,
                CorrectAnswer = "Paris", IncorrectAnswersJson = "[\"London\"]", Explanation = "Because", SourceQuote = "quote" },
            new GenerationCandidate { Id = cleanId, GenerationId = generationId, Index = 1, Question = $"How does a mountain glacier move {Guid.NewGuid():N}?",
                CorrectAnswer = "Gravity", IncorrectAnswersJson = "[\"Wind\"]", Explanation = "It flows", SourceQuote = "quote" });
        db.StudyGuideDocuments.Add(new StudyGuideDocument
        {
            Id = documentId, UserId = owner, CollectionId = collectionId, Title = "Study", FileType = "txt",
            FileSha256 = hash, TextSha256 = hash, CategoryName = "geography", NavigationKeyword1 = "capitals",
            NavigationKeyword2 = "europe", CreatedUtc = now, LastActivityUtc = now, ExpiresUtc = now.AddDays(30),
            Sections = [new StudyGuideSection { Id = sectionId, Index = 0, Label = "Section", TextSha256 = hash, SizeBytes = 100, GenerationId = generationId }]
        });
        await db.SaveChangesAsync();
        Result<AcceptStudyGuideCandidates.Response?> result = await AcceptStudyGuideCandidates.HandleAsync(
            documentId, new([new(blockedId, null, null, null, null), new(cleanId, null, null, null, null)]), db,
            StudyGuideTestData.User(owner).Object, SimHashService, new TaxonomyItemCategoryResolver(db, TaxonomyRegistry),
            TaxonomyRegistry, Mock.Of<IAuditService>(), StudyGuideTestData.Moderation(), 30, now, CancellationToken.None,
            autoSaveSectionIds: autoSave ? [sectionId] : null);
        if (isPublic && !alreadyMember && !autoSave)
        {
            result.Error.Code.Should().Be(StudyGuideDocumentErrors.ProfanityBlocked.Code);
            result.Error.Should().BeOfType<BlockedContentError>().Which.Items.Should().Contain(
                new BlockedContent("groupLabel", itemId, blockedId));
            (await db.StudyGuideAcceptedCandidates.CountAsync(a => a.DocumentId == documentId)).Should().Be(0);
            (await db.CollectionItems.CountAsync(ci => ci.CollectionId == collectionId)).Should().Be(0);
            (await db.Items.CountAsync(i => i.CreatedBy == owner)).Should().Be(1);
        }
        else
        {
            result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
            result.Value!.CreatedCount.Should().Be(1);
            result.Value.LinkedCount.Should().Be(autoSave && isPublic && !alreadyMember ? 0 : 1);
            (await db.CollectionItems.CountAsync(ci => ci.CollectionId == collectionId)).Should().Be(autoSave && isPublic && !alreadyMember ? 1 : 2);
        }
    }
}
