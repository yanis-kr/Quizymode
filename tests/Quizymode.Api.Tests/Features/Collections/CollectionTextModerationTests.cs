using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Collections;

/// <summary>#944: collection text and member questions are moderated when they are or become public.</summary>
public sealed class CollectionTextModerationTests : ItemTestFixture
{
    private const string Owner = "owner";
    private const string Other = "other";
    private const string Bad = ModeratedItemFields.Bad;
    private const string Suspicious = "some " + FakeTextModeration.SuspiciousTerm + " text";

    private IUserContext OwnerContext
    {
        get
        {
            Mock<IUserContext> user = CreateUserContextMock(Owner);
            user.Setup(x => x.IsAdmin).Returns(false);
            return user.Object;
        }
    }

    private async Task<Collection> CollectionAsync(bool isPublic, string name = "Name", string? description = "Description", params Item[] members)
    {
        Collection collection = new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = description,
            CreatedBy = Owner,
            CreatedAt = DateTime.UtcNow,
            IsPublic = isPublic
        };
        DbContext.Collections.Add(collection);
        DbContext.CollectionItems.AddRange(members.Select(item => new CollectionItem
        {
            Id = Guid.NewGuid(),
            CollectionId = collection.Id,
            ItemId = item.Id,
            AddedAt = DateTime.UtcNow
        }));
        await DbContext.SaveChangesAsync();
        return collection;
    }

    private Task<Item> ItemAsync(string createdBy = Owner, bool isPrivate = true) =>
        CreateItemWithCategoryAsync("geography", $"Question {Guid.NewGuid():N}", "Paris", ["Lyon"], "Because", isPrivate, createdBy);

    private async Task<Item> BlockedItemAsync(string field = "question", string createdBy = Owner, bool isPrivate = true)
    {
        Item item = await ItemAsync(createdBy, isPrivate);
        ModeratedItemFields.Block(DbContext, item, field);
        await DbContext.SaveChangesAsync();
        return item;
    }

    private Task<Result<AddCollection.Response>> CreateAsync(string name, string? description, bool isPublic) =>
        AddCollection.HandleAsync(
            new AddCollection.Request(name, description, isPublic),
            DbContext,
            OwnerContext,
            NullLogger<AddCollection.Endpoint>.Instance,
            FakeTextModeration.Instance,
            CancellationToken.None);

    private Task<Result<UpdateCollection.Response>> UpdateAsync(Collection collection, UpdateCollection.Request request) =>
        UpdateCollection.HandleAsync(
            collection.Id.ToString(), request, DbContext, OwnerContext, FakeTextModeration.Instance, CancellationToken.None);

    private Task<Result<CollectionItems.CollectionItemResponse>> AddAsync(Collection collection, Item item) =>
        CollectionItems.HandleAddAsync(
            collection.Id, new CollectionItems.AddRequest(item.Id), DbContext, OwnerContext, FakeTextModeration.Instance, CancellationToken.None);

    private Task<Result<CollectionItems.BulkAddResponse>> BulkAddAsync(Collection collection, params Item[] items) =>
        CollectionItems.HandleBulkAddAsync(
            collection.Id,
            new CollectionItems.BulkAddRequest(items.Select(item => item.Id).ToList()),
            DbContext,
            OwnerContext,
            FakeTextModeration.Instance,
            CancellationToken.None);

    private async Task<Collection> StoredAsync(Collection collection)
    {
        await using ApplicationDbContext db = CreateDbContext();
        return await db.Collections.AsNoTracking().SingleAsync(c => c.Id == collection.Id);
    }

    private static IReadOnlyList<BlockedContent> Blocked(Result result)
    {
        result.IsFailure.Should().BeTrue();
        return result.Error.Should().BeOfType<BlockedContentError>().Subject.Items;
    }

    [Theory]
    [InlineData(Bad, "Fine", "name")]
    [InlineData("Fine", Bad, "description")]
    public async Task Create_Public_WithBlockedText_IsRejectedAndNotCreated(string name, string description, string field)
    {
        Result<AddCollection.Response> result = await CreateAsync(name, description, isPublic: true);

        Blocked(result).Select(entry => entry.Field).Should().Equal(field);
        (await DbContext.Collections.CountAsync()).Should().Be(0);
    }

    [Theory]
    [InlineData(Bad, false)]
    [InlineData(Suspicious, true)]
    public async Task Create_PrivateOrSuspicious_Passes(string text, bool isPublic)
    {
        Result<AddCollection.Response> result = await CreateAsync(text, text, isPublic);

        result.IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData(Bad, null, "name")]
    [InlineData(null, Bad, "description")]
    public async Task Update_MakingPublicWithNewBlockedText_IsRejectedAndUnchanged(string? name, string? description, string field)
    {
        Collection collection = await CollectionAsync(isPublic: false);

        Result<UpdateCollection.Response> result = await UpdateAsync(collection, new(name, description, IsPublic: true));

        Blocked(result).Select(entry => entry.Field).Should().Equal(field);
        Collection stored = await StoredAsync(collection);
        (stored.Name, stored.Description, stored.IsPublic, stored.UpdatedAt).Should().Be(("Name", "Description", false, (DateTime?)null));
    }

    [Theory]
    [InlineData(Bad, null, "name")]
    [InlineData(null, Bad, "description")]
    public async Task Update_PublicCollection_ChangedBlockedText_IsRejected(string? name, string? description, string field)
    {
        Collection collection = await CollectionAsync(isPublic: true);

        Result<UpdateCollection.Response> result = await UpdateAsync(collection, new(name, description, null));

        Blocked(result).Select(entry => entry.Field).Should().Equal(field);
        Collection stored = await StoredAsync(collection);
        (stored.Name, stored.Description).Should().Be(("Name", "Description"));
    }

    [Fact]
    public async Task Update_PublicCollection_DoesNotRecheckUnchangedTextOrMembers()
    {
        Item blockedMember = await BlockedItemAsync();
        Collection collection = await CollectionAsync(isPublic: true, name: Bad, members: blockedMember);

        Result<UpdateCollection.Response> result = await UpdateAsync(collection, new(Bad, "New description", IsPublic: true));

        result.IsSuccess.Should().BeTrue();
        (await StoredAsync(collection)).Description.Should().Be("New description");
    }

    [Fact]
    public async Task Update_Publishing_ListsEveryFailingFieldAndQuestionAndSavesNothing()
    {
        Item first = await BlockedItemAsync("question");
        Item second = await BlockedItemAsync("category");
        Item clean = await ItemAsync();
        Item othersBlocked = await BlockedItemAsync("question", Other, isPrivate: false);
        ModeratedItemFields.Attach(DbContext, clean, "private " + FakeTextModeration.BlockedTerm, isPrivate: true);
        Collection collection = await CollectionAsync(false, Bad, Bad, first, second, clean, othersBlocked);

        Result<UpdateCollection.Response> result = await UpdateAsync(collection, new("Renamed " + Bad, null, IsPublic: true));

        Blocked(result).Should().BeEquivalentTo(
        [
            new BlockedContent("name"),
            new BlockedContent("description"),
            new BlockedContent("question", first.Id),
            new BlockedContent("category", second.Id)
        ]);
        result.Error.Description.Should().Be(
            "Blocked language found. Edit and try again: Collection name; Collection description; 2 questions (Question, Category).");
        Collection stored = await StoredAsync(collection);
        (stored.Name, stored.IsPublic).Should().Be((Bad, false));
    }

    [Theory]
    [InlineData("question")]
    [InlineData("correctAnswer")]
    [InlineData("incorrectAnswers[0]")]
    [InlineData("incorrectAnswerRationale[0]")]
    [InlineData("explanation")]
    [InlineData("source")]
    [InlineData("groupLabel")]
    [InlineData("questionSpeech")]
    [InlineData("correctAnswerSpeech")]
    [InlineData("incorrectAnswerSpeech[0]")]
    [InlineData("questionImage.altText")]
    [InlineData("questionImage.attribution")]
    [InlineData("questionImage.longDescription")]
    [InlineData("explanationImage.altText")]
    [InlineData("explanationImage.attribution")]
    [InlineData("explanationImage.longDescription")]
    [InlineData("category")]
    [InlineData("keywords")]
    public async Task Update_Publishing_ChecksEveryQuestionField(string field)
    {
        Item item = await BlockedItemAsync(field);
        Collection collection = await CollectionAsync(false, members: item);

        Result<UpdateCollection.Response> result = await UpdateAsync(collection, new(null, null, IsPublic: true));

        Blocked(result).Should().Equal(new BlockedContent(field, item.Id));
        (await StoredAsync(collection)).IsPublic.Should().BeFalse();
    }

    [Fact]
    public async Task Update_MakingPrivateOrStayingPrivate_IsNeverBlocked()
    {
        Item item = await BlockedItemAsync();
        Collection published = await CollectionAsync(true, members: item);
        Collection hidden = await CollectionAsync(false, members: item);

        (await UpdateAsync(published, new(Bad, Bad, IsPublic: false))).IsSuccess.Should().BeTrue();
        (await UpdateAsync(hidden, new(Bad, Bad, null))).IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData("explanation", "Explanation")]
    [InlineData("groupLabel", "Group label")]
    public async Task Add_OwnBlockedQuestionToPublicCollection_IsRejectedAndNamed(string field, string label)
    {
        Item item = await BlockedItemAsync(field);
        Collection collection = await CollectionAsync(true);

        Result<CollectionItems.CollectionItemResponse> result = await AddAsync(collection, item);

        Blocked(result).Should().Equal(new BlockedContent(field, item.Id));
        result.Error.Description.Should().Be($"Blocked language found. Edit and try again: 1 question ({label}).");
        (await DbContext.CollectionItems.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Add_PrivateCollectionOtherCreatorOrSuspicious_Passes()
    {
        Item own = await BlockedItemAsync();
        Item others = await BlockedItemAsync(createdBy: Other, isPrivate: false);
        Item suspicious = await ItemAsync();
        suspicious.Question = Suspicious;
        Collection hidden = await CollectionAsync(false);
        Collection published = await CollectionAsync(true);

        (await AddAsync(hidden, own)).IsSuccess.Should().BeTrue();
        (await AddAsync(published, others)).IsSuccess.Should().BeTrue();
        (await AddAsync(published, suspicious)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task Add_AlreadyMember_StaysIdempotentAndRemoveIsAllowed()
    {
        Item item = await BlockedItemAsync("groupLabel");
        Collection collection = await CollectionAsync(true, members: item);

        (await AddAsync(collection, item)).IsSuccess.Should().BeTrue();
        (await BulkAddAsync(collection, item)).IsSuccess.Should().BeTrue();
        Result removed = await CollectionItems.HandleRemoveAsync(collection.Id, item.Id, DbContext, OwnerContext, CancellationToken.None);
        removed.IsSuccess.Should().BeTrue();
    }

    [Theory]
    [InlineData("question")]
    [InlineData("groupLabel")]
    public async Task BulkAdd_AnyOwnBlockedQuestion_RejectsTheWholeRequestAndNamesEach(string field)
    {
        Item first = await BlockedItemAsync(field);
        Item clean = await ItemAsync();
        Item second = await BlockedItemAsync("correctAnswer");
        Collection collection = await CollectionAsync(true);

        Result<CollectionItems.BulkAddResponse> result = await BulkAddAsync(collection, first, clean, second);

        Blocked(result).Should().BeEquivalentTo(
        [
            new BlockedContent(field, first.Id),
            new BlockedContent("correctAnswer", second.Id)
        ]);
        (await DbContext.CollectionItems.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task BulkAdd_ToPrivateCollection_Passes()
    {
        Item item = await BlockedItemAsync();
        Collection collection = await CollectionAsync(false);

        Result<CollectionItems.BulkAddResponse> result = await BulkAddAsync(collection, item);

        result.Value.AddedCount.Should().Be(1);
    }
}
