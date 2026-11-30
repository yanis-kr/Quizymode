using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Items.Update;
using Quizymode.Api.Features.Items.UpdateCategories;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Items;

/// <summary>#944: edits to a question others can read are moderated field by field.</summary>
public sealed class ItemTextModerationTests : ItemTestFixture
{
    private const string Bad = ModeratedItemFields.Bad;
    private const string Suspicious = "some " + FakeTextModeration.SuspiciousTerm + " text";
    private static readonly string Owner = Guid.NewGuid().ToString();
    private static readonly string Stranger = Guid.NewGuid().ToString();

    public enum Exposure
    {
        PublicItem,
        PublicCollectionMember,
        None,
        OtherUsersPublicCollection
    }

    private async Task<Item> ItemAsync(Exposure exposure, string categoryName = "geography")
    {
        await EnsureGeographyPublicWithNavAsync(Owner);
        Item item = await CreateItemWithCategoryAsync(
            categoryName, "Capital of France?", "Paris", ["Lyon", "Nice"], "Because", exposure != Exposure.PublicItem, Owner);
        if (exposure is Exposure.PublicCollectionMember or Exposure.OtherUsersPublicCollection)
        {
            Collection collection = new()
            {
                Id = Guid.NewGuid(),
                Name = "Shared",
                CreatedBy = exposure == Exposure.PublicCollectionMember ? Owner : Stranger,
                CreatedAt = DateTime.UtcNow,
                IsPublic = true
            };
            DbContext.Collections.Add(collection);
            DbContext.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collection.Id, ItemId = item.Id, AddedAt = DateTime.UtcNow });
            await DbContext.SaveChangesAsync();
        }

        return item;
    }

    private static UpdateItem.Request Unchanged(Item item) => new(
        Category: "geography",
        NavigationKeyword1: "capitals",
        NavigationKeyword2: "europe",
        Question: item.Question,
        CorrectAnswer: item.CorrectAnswer,
        IncorrectAnswers: item.IncorrectAnswers.ToList(),
        Explanation: item.Explanation,
        IsPrivate: item.IsPrivate);

    private IUserContext User(string userId, bool isAdmin)
    {
        Mock<IUserContext> user = CreateUserContextMock(userId);
        user.Setup(x => x.IsAdmin).Returns(isAdmin);
        return user.Object;
    }

    private Task<Result<UpdateItem.Response>> UpdateAsync(
        Item item,
        UpdateItem.Request request,
        bool asAdmin = false,
        string? userId = null,
        ITextModerationService? moderation = null) =>
        UpdateItem.HandleAsync(
            item.Id.ToString(),
            request,
            DbContext,
            SimHashService,
            User(userId ?? (asAdmin ? Guid.NewGuid().ToString() : Owner), asAdmin),
            Mock.Of<IAuditService>(),
            TaxonomyItemCategoryResolver,
            TaxonomyRegistry,
            moderation ?? FakeTextModeration.Instance,
            CancellationToken.None);

    private async Task<(int Categories, int Keywords, int ItemKeywords)> RowCountsAsync() =>
        (await DbContext.Categories.CountAsync(), await DbContext.Keywords.CountAsync(), await DbContext.ItemKeywords.CountAsync());

    private async Task<Item> StoredAsync(Item item)
    {
        await using ApplicationDbContext db = CreateDbContext();
        return await db.Items.AsNoTracking().SingleAsync(i => i.Id == item.Id);
    }

    private static string[] BlockedFields(Result result)
    {
        result.IsFailure.Should().BeTrue();
        BlockedContentError error = result.Error.Should().BeOfType<BlockedContentError>().Subject;
        error.Items.Should().OnlyContain(entry => entry.ItemId == null);
        return error.Items.Select(entry => entry.Field).ToArray();
    }

    private static UpdateItem.Request Change(UpdateItem.Request request, string field, Guid assetId) => field switch
    {
        "question" => request with { Question = Bad },
        "correctAnswer" => request with { CorrectAnswer = Bad },
        "incorrectAnswers[1]" => request with { IncorrectAnswers = ["Lyon", Bad] },
        "incorrectAnswerRationale[0]" => request with { IncorrectAnswerRationale = new() { [0] = Bad } },
        "explanation" => request with { Explanation = Bad },
        "source" => request with { Source = Bad },
        "groupLabel" => request with { GroupLabel = Bad },
        "questionSpeech" => request with { QuestionSpeech = new() { Pronunciation = Bad } },
        "correctAnswerSpeech" => request with { CorrectAnswerSpeech = new() { Pronunciation = Bad } },
        "incorrectAnswerSpeech[0]" => request with { IncorrectAnswerSpeech = new() { [0] = new() { Pronunciation = Bad } } },
        "questionImage.altText" => request with { QuestionImage = new(assetId, Bad) },
        "questionImage.attribution" => request with { QuestionImage = new(assetId, "alt", Bad) },
        "questionImage.longDescription" => request with { QuestionImage = new(assetId, "alt", LongDescription: Bad) },
        "explanationImage.altText" => request with { ExplanationImage = new(assetId, Bad) },
        "explanationImage.attribution" => request with { ExplanationImage = new(assetId, "alt", Bad) },
        "explanationImage.longDescription" => request with { ExplanationImage = new(assetId, "alt", LongDescription: Bad) },
        _ => throw new ArgumentOutOfRangeException(nameof(field), field, null)
    };

    public static TheoryData<string, Exposure, bool> ChangedFields()
    {
        string[] fields =
        [
            "question", "correctAnswer", "incorrectAnswers[1]", "incorrectAnswerRationale[0]", "explanation", "source", "groupLabel",
            "questionSpeech", "correctAnswerSpeech", "incorrectAnswerSpeech[0]",
            "questionImage.altText", "questionImage.attribution", "questionImage.longDescription",
            "explanationImage.altText", "explanationImage.attribution", "explanationImage.longDescription"
        ];
        TheoryData<string, Exposure, bool> data = [];
        foreach (string field in fields)
        {
            data.Add(field, Exposure.PublicItem, false);
            data.Add(field, Exposure.PublicItem, true);
            data.Add(field, Exposure.PublicCollectionMember, false);
            data.Add(field, Exposure.PublicCollectionMember, true);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(ChangedFields))]
    public async Task Update_ExposedQuestion_ChangedBlockedField_IsRejectedAndNothingChanges(string field, Exposure exposure, bool asAdmin)
    {
        Item item = await ItemAsync(exposure);
        MediaAsset asset = PictureSeed.AddAsset(DbContext, Owner);
        await DbContext.SaveChangesAsync();
        UpdateItem.Request request = Change(Unchanged(item), field, asset.Id) with { Keywords = [new("brandnew", true)] };
        (int, int, int) before = await RowCountsAsync();

        Result<UpdateItem.Response> result = await UpdateAsync(item, request, asAdmin);

        BlockedFields(result).Should().Equal(field);
        (await RowCountsAsync()).Should().Be(before);
        Item stored = await StoredAsync(item);
        (stored.Question, stored.CorrectAnswer, stored.Explanation, stored.Source, stored.IsPrivate, stored.UpdatedAt, stored.ImageRevision)
            .Should().Be((item.Question, "Paris", "Because", (string?)null, exposure != Exposure.PublicItem, (DateTime?)null, 0));
        stored.IncorrectAnswers.Should().Equal("Lyon", "Nice");
    }

    [Theory]
    [InlineData(null)]
    [InlineData(Bad)]
    [InlineData("  " + Bad + "  ")]
    public async Task Update_Publishing_ChecksRetainedOrNormalizedGroupLabel(string? label)
    {
        Item item = await ItemAsync(Exposure.None);
        item.GroupLabel = Bad;
        await DbContext.SaveChangesAsync();
        Result<UpdateItem.Response> result = await UpdateAsync(item,
            Unchanged(item) with { IsPrivate = false, GroupLabel = label }, asAdmin: true);
        BlockedFields(result).Should().Equal("groupLabel");
        (await StoredAsync(item)).IsPrivate.Should().BeTrue();
    }

    [Theory]
    [InlineData(Exposure.PublicItem)]
    [InlineData(Exposure.PublicCollectionMember)]
    [InlineData(Exposure.None)]
    public async Task Update_UnchangedLegacyGroupLabel_IsNotRechecked(Exposure exposure)
    {
        Item item = await ItemAsync(exposure);
        item.GroupLabel = Bad;
        await DbContext.SaveChangesAsync();
        Result<UpdateItem.Response> result = await UpdateAsync(item,
            Unchanged(item) with { Question = "A changed question?", GroupLabel = "  " + Bad + "  " });
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
        (await StoredAsync(item)).GroupLabel.Should().Be(Bad);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Update_ExposedQuestion_NewBlockedCategoryName_IsRejected(bool asAdmin)
    {
        // The stored category differs from the requested one, so the requested name is a change.
        Item item = await ItemAsync(Exposure.PublicItem, "elsewhere");

        Result<UpdateItem.Response> result = await UpdateAsync(
            item, Unchanged(item), asAdmin, moderation: new FakeTextModeration("geography"));

        BlockedFields(result).Should().Equal("category");
        (await StoredAsync(item)).CategoryId.Should().Be(item.CategoryId);
    }

    [Theory]
    [InlineData(Exposure.PublicItem)]
    [InlineData(Exposure.PublicCollectionMember)]
    public async Task Update_ExposedQuestion_NewBlockedPublicKeyword_IsRejectedWithoutCreatingIt(Exposure exposure)
    {
        Item item = await ItemAsync(exposure);
        (int, int, int) before = await RowCountsAsync();

        Result<UpdateItem.Response> result = await UpdateAsync(
            item, Unchanged(item) with { Keywords = [new("asia", false)] }, moderation: new FakeTextModeration("asia"));

        BlockedFields(result).Should().Equal("keywords");
        (await RowCountsAsync()).Should().Be(before);
    }

    [Fact]
    public async Task Update_PrivateKeywordOrAttachedKeyword_IsNotChecked()
    {
        Item item = await ItemAsync(Exposure.PublicItem);

        Result<UpdateItem.Response> privateExtra = await UpdateAsync(
            item, Unchanged(item) with { Keywords = [new("mineonly", true)] }, moderation: new FakeTextModeration("mineonly"));
        Result<UpdateItem.Response> unchangedNavigation = await UpdateAsync(
            item, Unchanged(item) with { Keywords = [] }, asAdmin: true, moderation: new FakeTextModeration("capitals", "geography"));

        privateExtra.IsSuccess.Should().BeTrue(privateExtra.IsFailure ? privateExtra.Error.Description : null);
        unchangedNavigation.IsSuccess.Should().BeTrue(unchangedNavigation.IsFailure ? unchangedNavigation.Error.Description : null);
    }

    [Fact]
    public async Task Update_UnchangedAndReorderedLegacyText_IsNotRechecked()
    {
        Item item = await ItemAsync(Exposure.PublicItem);
        item.Explanation = Bad;
        item.IncorrectAnswers = [Bad, "Nice"];
        item.Source = $"  {Bad}  ";
        await DbContext.SaveChangesAsync();

        Result<UpdateItem.Response> result = await UpdateAsync(
            item, Unchanged(item) with { Question = "Changed question?", IncorrectAnswers = ["Nice", Bad], Source = Bad });

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
    }

    [Theory]
    [InlineData(Exposure.None)]
    [InlineData(Exposure.OtherUsersPublicCollection)]
    public async Task Update_UnexposedPrivateQuestion_IsNotChecked(Exposure exposure)
    {
        Item item = await ItemAsync(exposure);

        Result<UpdateItem.Response> result = await UpdateAsync(item, Unchanged(item) with { Explanation = Bad });

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Description : null);
        (await StoredAsync(item)).Explanation.Should().Be(Bad);
    }

    [Fact]
    public async Task Update_SuspiciousTextOnPublicQuestion_Passes()
    {
        Item item = await ItemAsync(Exposure.PublicItem);

        Result<UpdateItem.Response> result = await UpdateAsync(item, Unchanged(item) with { Explanation = Suspicious });

        result.IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData(Exposure.PublicItem)]
    [InlineData(Exposure.None)]
    public async Task Update_NonAdmin_NeverMakesAQuestionPublic(Exposure exposure)
    {
        Item item = await ItemAsync(exposure);

        Result<UpdateItem.Response> result = await UpdateAsync(item, Unchanged(item) with { IsPrivate = false, Explanation = "Clean" });

        result.Value.IsPrivate.Should().BeTrue();
        (await StoredAsync(item)).IsPrivate.Should().BeTrue();
    }

    [Fact]
    public async Task Update_AdminPublishing_ChecksChangedTextOnly()
    {
        Item item = await ItemAsync(Exposure.None);
        item.Explanation = Bad;
        await DbContext.SaveChangesAsync();

        Result<UpdateItem.Response> changed = await UpdateAsync(
            item, Unchanged(item) with { IsPrivate = false, Question = Bad }, asAdmin: true);
        Result<UpdateItem.Response> unchanged = await UpdateAsync(item, Unchanged(item) with { IsPrivate = false }, asAdmin: true);

        BlockedFields(changed).Should().Equal("question");
        unchanged.Value.IsPrivate.Should().BeFalse();
    }

    [Theory]
    [InlineData(Exposure.PublicItem, ItemWriteAccess.ForbiddenCode)]
    [InlineData(Exposure.None, "Item.NotFound")]
    public async Task Update_NonOwner_IsRefusedBeforeAnyTextCheck(Exposure exposure, string code)
    {
        Item item = await ItemAsync(exposure);

        Result<UpdateItem.Response> result = await UpdateAsync(item, Unchanged(item) with { Question = Bad }, userId: Stranger);

        result.Error.Code.Should().Be(code);
    }

    private Task<Result<UpdateItemCategories.Response>> CategorizeAsync(Item item, Guid? categoryId, string? name, bool asAdmin = false) =>
        UpdateItemCategoriesHandler.HandleAsync(
            item.Id.ToString(),
            new UpdateItemCategories.Request(categoryId, name, true),
            DbContext,
            User(asAdmin ? Guid.NewGuid().ToString() : Owner, asAdmin),
            new CategoryResolver(DbContext, NullLogger<CategoryResolver>.Instance),
            FakeTextModeration.Instance,
            CancellationToken.None);

    private async Task<Category> BlockedCategoryAsync()
    {
        Category category = new() { Id = Guid.NewGuid(), Name = Bad, CreatedBy = Owner, CreatedAt = DateTime.UtcNow };
        DbContext.Categories.Add(category);
        await DbContext.SaveChangesAsync();
        return category;
    }

    [Theory]
    [InlineData(Exposure.PublicItem, false)]
    [InlineData(Exposure.PublicItem, true)]
    [InlineData(Exposure.PublicCollectionMember, false)]
    [InlineData(Exposure.PublicCollectionMember, true)]
    public async Task Categorize_ExposedQuestion_BlockedName_IsRejectedWithoutCreatingTheCategory(Exposure exposure, bool asAdmin)
    {
        Item item = await ItemAsync(exposure);
        (int, int, int) before = await RowCountsAsync();

        Result<UpdateItemCategories.Response> result = await CategorizeAsync(item, null, Bad, asAdmin);

        BlockedFields(result).Should().Equal("category");
        (await RowCountsAsync()).Should().Be(before);
        (await StoredAsync(item)).CategoryId.Should().Be(item.CategoryId);
    }

    [Fact]
    public async Task Categorize_ExposedQuestion_BlockedExistingCategoryById_IsRejected()
    {
        Item item = await ItemAsync(Exposure.PublicItem);
        Category blocked = await BlockedCategoryAsync();

        Result<UpdateItemCategories.Response> result = await CategorizeAsync(item, blocked.Id, null);

        BlockedFields(result).Should().Equal("category");
    }

    [Fact]
    public async Task Categorize_UnexposedOrUnchanged_Passes()
    {
        Item hidden = await ItemAsync(Exposure.None);
        Item published = await ItemAsync(Exposure.PublicItem);
        Category blocked = await BlockedCategoryAsync();
        published.CategoryId = blocked.Id;
        await DbContext.SaveChangesAsync();

        (await CategorizeAsync(hidden, blocked.Id, null)).IsSuccess.Should().BeTrue();
        (await CategorizeAsync(published, blocked.Id, null)).IsSuccess.Should().BeTrue();
        (await CategorizeAsync(published, null, Bad.ToUpperInvariant())).IsSuccess.Should().BeTrue();
    }
}
