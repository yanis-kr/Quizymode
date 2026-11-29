using FluentAssertions;
using Moq;
using Quizymode.Api.Features.Items.Update;
using Quizymode.Api.Services;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Items.Update;

public sealed class UpdateItemTests : ItemTestFixture
{
    private readonly Mock<IUserContext> _userContextMock;
    private readonly Mock<IAuditService> _auditServiceMock;

    public UpdateItemTests()
    {
        // Use a Guid string for userId so audit logging works
        string userId = Guid.NewGuid().ToString();
        _userContextMock = CreateUserContextMock(userId);
        _auditServiceMock = new Mock<IAuditService>();
    }

    [Fact]
    public async Task HandleAsync_ValidRequest_UpdatesItem()
    {
        // Arrange
        Guid itemId = Guid.NewGuid();
        string userId = _userContextMock.Object.UserId ?? throw new InvalidOperationException("User ID is required");
        Item item = await CreateItemWithCategoryAsync(
            itemId, "geography", "What is the capital of France?", "Paris",
            new List<string> { "Lyon" }, "Old explanation", false, userId);

        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "What is the capital of France?",
            CorrectAnswer: "Paris",
            IncorrectAnswers: new List<string> { "Lyon", "Marseille" },
            Explanation: "New explanation",
            IsPrivate: false,
            ReadyForReview: null,
            QuestionSpeech: new ItemSpeechSupport { Pronunciation = "what is the capital of france", LanguageCode = "en-US" },
            CorrectAnswerSpeech: new ItemSpeechSupport { Pronunciation = "pah-ree", LanguageCode = "fr-FR" },
            IncorrectAnswerSpeech: new Dictionary<int, ItemSpeechSupport>
            {
                [1] = new() { Pronunciation = "mar-say", LanguageCode = "fr-FR" }
            });

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            itemId.ToString(),
            request,
            DbContext,
            SimHashService,
            _userContextMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.Explanation.Should().Be("New explanation");
        result.Value.IncorrectAnswers.Should().HaveCount(2);
        result.Value.IncorrectAnswers.Should().Contain("Lyon");
        result.Value.IncorrectAnswers.Should().Contain("Marseille");
        result.Value.CorrectAnswerSpeech!.Pronunciation.Should().Be("pah-ree");
        result.Value.IncorrectAnswerSpeech!.Should().ContainKey(1);

        Item? updatedItem = await DbContext.Items.FindAsync([itemId]);
        updatedItem.Should().NotBeNull();
        updatedItem!.Explanation.Should().Be("New explanation");
        updatedItem.IncorrectAnswers.Should().HaveCount(2);
        updatedItem.QuestionSpeech!.LanguageCode.Should().Be("en-US");
        updatedItem.CorrectAnswerSpeech!.Pronunciation.Should().Be("pah-ree");
        updatedItem.IncorrectAnswerSpeech.Should().ContainKey(1);

        // Verify audit logging was called
        _auditServiceMock.Verify(
            x => x.LogAsync(
                AuditAction.ItemUpdated,
                It.IsAny<Guid?>(),
                It.Is<Guid?>(eid => eid == itemId),
                It.IsAny<Dictionary<string, string>?>(),
                It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task HandleAsync_UpdatesFuzzySignature()
    {
        // Arrange
        Guid itemId = Guid.NewGuid();
        string userId = _userContextMock.Object.UserId ?? throw new InvalidOperationException("User ID is required");
        Item item = await CreateItemWithCategoryAsync(
            itemId, "geography", "What is the capital of France?", "Paris",
            new List<string> { "Lyon" }, "Test", false, userId);
        
        // Override fuzzy signature for this test
        item.FuzzySignature = "OLD_SIGNATURE";
        item.FuzzyBucket = 0;
        await DbContext.SaveChangesAsync();

        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "What is the capital of France?",
            CorrectAnswer: "Paris",
            IncorrectAnswers: new List<string> { "Lyon", "Marseille" },
            Explanation: "Test",
            IsPrivate: false,
            ReadyForReview: null);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            itemId.ToString(),
            request,
            DbContext,
            SimHashService,
            _userContextMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();

        Item? updatedItem = await DbContext.Items.FindAsync([itemId]);
        updatedItem.Should().NotBeNull();
        updatedItem!.FuzzySignature.Should().NotBe("OLD_SIGNATURE");
        updatedItem.FuzzySignature.Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task HandleAsync_UpdatesReadyForReview()
    {
        // Arrange
        Guid itemId = Guid.NewGuid();
        string userId = _userContextMock.Object.UserId ?? throw new InvalidOperationException("User ID is required");
        Item item = await CreateItemWithCategoryAsync(
            itemId, "geography", "What is the capital of France?", "Paris",
            new List<string> { "Lyon" }, "Test", false, userId);
        item.ReadyForReview = false;
        await DbContext.SaveChangesAsync();

        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "What is the capital of France?",
            CorrectAnswer: "Paris",
            IncorrectAnswers: new List<string> { "Lyon" },
            Explanation: "Test",
            IsPrivate: false,
            ReadyForReview: true);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            itemId.ToString(),
            request,
            DbContext,
            SimHashService,
            _userContextMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();

        Item? updatedItem = await DbContext.Items.FindAsync([itemId]);
        updatedItem.Should().NotBeNull();
        updatedItem!.ReadyForReview.Should().BeTrue();
    }

    [Fact]
    public async Task HandleAsync_InvalidGuidFormat_ReturnsValidationError()
    {
        // Arrange
        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "Test?",
            CorrectAnswer: "Answer",
            IncorrectAnswers: new List<string>(),
            Explanation: "Test",
            IsPrivate: false,
            ReadyForReview: null);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            "invalid-guid",
            request,
            DbContext,
            SimHashService,
            _userContextMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsFailure.Should().BeTrue();
        result.Error.Type.Should().Be(ErrorType.Validation);
        result.Error.Code.Should().Be("Item.InvalidId");
    }

    [Fact]
    public async Task HandleAsync_NonExistentId_ReturnsNotFound()
    {
        // Arrange
        Guid nonExistentId = Guid.NewGuid();
        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "Test?",
            CorrectAnswer: "Answer",
            IncorrectAnswers: new List<string>(),
            Explanation: "Test",
            IsPrivate: false,
            ReadyForReview: null);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            nonExistentId.ToString(),
            request,
            DbContext,
            SimHashService,
            _userContextMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsFailure.Should().BeTrue();
        result.Error.Type.Should().Be(ErrorType.NotFound);
        result.Error.Code.Should().Be("Item.NotFound");
    }

    // AC 2.1.5
    [Fact]
    public async Task HandleAsync_RegularUser_CannotSetItemPublic()
    {
        // Arrange
        const string ownerId = "owner-user";
        await EnsureGeographyPublicWithNavAsync(ownerId);
        Item item = await CreateItemWithCategoryAsync(
            "geography",
            "What is the capital of Spain?",
            "Madrid",
            new List<string> { "Barcelona" },
            "Explanation",
            isPrivate: true,
            createdBy: ownerId);

        Mock<IUserContext> regularUserMock = new();
        regularUserMock.Setup(x => x.UserId).Returns(ownerId);
        regularUserMock.Setup(x => x.IsAuthenticated).Returns(true);
        regularUserMock.Setup(x => x.IsAdmin).Returns(false);

        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "What is the capital of Spain?",
            CorrectAnswer: "Madrid",
            IncorrectAnswers: new List<string> { "Barcelona" },
            Explanation: "Explanation",
            IsPrivate: false,
            ReadyForReview: null);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            item.Id.ToString(),
            request,
            DbContext,
            SimHashService,
            regularUserMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
        result.Value.IsPrivate.Should().BeTrue("non-admins cannot change IsPrivate to false");
    }

    // AC 2.1.6
    [Fact]
    public async Task HandleAsync_RegularUser_CanSetReadyForReview()
    {
        // Arrange
        const string ownerId = "owner-user";
        await EnsureGeographyPublicWithNavAsync(ownerId);
        Item item = await CreateItemWithCategoryAsync(
            "geography",
            "What is the capital of Portugal?",
            "Lisbon",
            new List<string> { "Porto" },
            "Explanation",
            isPrivate: true,
            createdBy: ownerId);

        Mock<IUserContext> regularUserMock = new();
        regularUserMock.Setup(x => x.UserId).Returns(ownerId);
        regularUserMock.Setup(x => x.IsAuthenticated).Returns(true);
        regularUserMock.Setup(x => x.IsAdmin).Returns(false);

        UpdateItem.Request request = new(
            Category: "geography",
            NavigationKeyword1: "capitals",
            NavigationKeyword2: "europe",
            Question: "What is the capital of Portugal?",
            CorrectAnswer: "Lisbon",
            IncorrectAnswers: new List<string> { "Porto" },
            Explanation: "Explanation",
            IsPrivate: true,
            ReadyForReview: true);

        // Act
        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            item.Id.ToString(),
            request,
            DbContext,
            SimHashService,
            regularUserMock.Object,
            _auditServiceMock.Object,
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            FakeTextModeration.Instance,
            CancellationToken.None);

        // Assert
        result.IsSuccess.Should().BeTrue();
    }


    [Fact]
    public async Task HandleAsync_UnresolvedUserIdNonAdminOnPublicItem_ReturnsForbiddenAndChangesNothing()
    {
        Guid itemId = Guid.NewGuid();
        await CreateItemWithCategoryAsync(
            itemId, "geography", "Q?", "A", new List<string> { "B" }, "Old", false, "someone-else");
        Mock<IUserContext> ctx = new();
        ctx.Setup(x => x.UserId).Returns((string?)null);
        ctx.Setup(x => x.IsAuthenticated).Returns(true);
        ctx.Setup(x => x.IsAdmin).Returns(false);
        UpdateItem.Request request = new(
            Category: "geography", NavigationKeyword1: "capitals", NavigationKeyword2: "europe",
            Question: "Q?", CorrectAnswer: "A", IncorrectAnswers: new List<string> { "B" },
            Explanation: "New", IsPrivate: false, ReadyForReview: null);

        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            itemId.ToString(), request, DbContext, SimHashService, ctx.Object, _auditServiceMock.Object,
            TaxonomyItemCategoryResolver, TaxonomyRegistry, FakeTextModeration.Instance, CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be(Quizymode.Api.Shared.Helpers.ItemWriteAccess.ForbiddenCode);
        (await DbContext.Items.FindAsync(itemId))!.Explanation.Should().Be("Old");
        _auditServiceMock.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task HandleAsync_NonOwnerWithResolvedUserId_DoesNotResolveCategoryOrChangeAnything(bool isPrivate, bool expectForbidden)
    {
        Guid itemId = Guid.NewGuid();
        await CreateItemWithCategoryAsync(
            itemId, "geography", "Q?", "A", new List<string> { "B" }, "Old", isPrivate, "someone-else");
        Mock<IUserContext> ctx = new();
        ctx.Setup(x => x.UserId).Returns(Guid.NewGuid().ToString());
        ctx.Setup(x => x.IsAuthenticated).Returns(true);
        ctx.Setup(x => x.IsAdmin).Returns(false);
        Mock<ITaxonomyItemCategoryResolver> resolver = new();
        int keywordsBefore = DbContext.Keywords.Count();
        UpdateItem.Request request = new(
            Category: "geography", NavigationKeyword1: "capitals", NavigationKeyword2: "europe",
            Question: "Q?", CorrectAnswer: "A", IncorrectAnswers: new List<string> { "B" },
            Explanation: "New", IsPrivate: false, ReadyForReview: null,
            Keywords: [new UpdateItem.KeywordRequest("brandnewkw", true)]);

        Result<UpdateItem.Response> result = await UpdateItem.HandleAsync(
            itemId.ToString(), request, DbContext, SimHashService, ctx.Object, _auditServiceMock.Object,
            resolver.Object, TaxonomyRegistry, FakeTextModeration.Instance, CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        if (expectForbidden)
        {
            result.Error.Code.Should().Be(Quizymode.Api.Shared.Helpers.ItemWriteAccess.ForbiddenCode);
        }
        else
        {
            result.Error.Type.Should().Be(ErrorType.NotFound);
        }

        resolver.VerifyNoOtherCalls();
        DbContext.Keywords.Count().Should().Be(keywordsBefore);
        (await DbContext.Items.FindAsync(itemId))!.Explanation.Should().Be("Old");
        _auditServiceMock.VerifyNoOtherCalls();
    }
}
