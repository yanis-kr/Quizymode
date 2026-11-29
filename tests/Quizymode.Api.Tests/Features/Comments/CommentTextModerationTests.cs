using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Moq;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Comments;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Comments;

/// <summary>#944: new and edited comments are moderated.</summary>
public sealed class CommentTextModerationTests : ItemTestFixture
{
    private const string Bad = ModeratedItemFields.Bad;
    private const string Suspicious = "some " + FakeTextModeration.SuspiciousTerm + " text";
    private const string Author = "author";

    private IUserContext AuthorContext => CreateUserContextMock(Author).Object;

    private Task<Item> ItemAsync() =>
        CreateItemWithCategoryAsync("geography", "Capital of France?", "Paris", ["Lyon"], "Because", false, "owner");

    private Task<Result<AddComment.Response>> AddAsync(Item item, string text) =>
        AddComment.HandleAsync(
            new AddComment.Request(item.Id, text),
            DbContext,
            AuthorContext,
            Mock.Of<IAuditService>(),
            FakeTextModeration.Instance,
            CancellationToken.None);

    private Task<Result<UpdateComment.Response>> EditAsync(Comment comment, string text) =>
        UpdateComment.HandleAsync(
            comment.Id.ToString(),
            new UpdateComment.Request(text),
            DbContext,
            AuthorContext,
            FakeTextModeration.Instance,
            CancellationToken.None);

    private async Task<Comment> CommentAsync(string text, string createdBy = Author)
    {
        Item item = await ItemAsync();
        Comment comment = new() { Id = Guid.NewGuid(), ItemId = item.Id, Text = text, CreatedBy = createdBy, CreatedAt = DateTime.UtcNow };
        DbContext.Comments.Add(comment);
        await DbContext.SaveChangesAsync();
        return comment;
    }

    private async Task<Comment> StoredAsync(Comment comment)
    {
        await using ApplicationDbContext db = CreateDbContext();
        return await db.Comments.AsNoTracking().SingleAsync(c => c.Id == comment.Id);
    }

    [Fact]
    public async Task Add_BlockedText_IsRejectedAndNotCreated()
    {
        Result<AddComment.Response> result = await AddAsync(await ItemAsync(), Bad);

        result.Error.Should().BeOfType<BlockedContentError>().Which.Items.Should().Equal(new BlockedContent("text"));
        result.Error.Description.Should().Be("Blocked language found. Edit and try again: Comment.");
        (await DbContext.Comments.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Add_SuspiciousText_Passes()
    {
        (await AddAsync(await ItemAsync(), Suspicious)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task Edit_BlockedText_IsRejectedAndKeepsTheEarlierText()
    {
        Comment comment = await CommentAsync("Earlier");

        Result<UpdateComment.Response> result = await EditAsync(comment, Bad);

        result.Error.Should().BeOfType<BlockedContentError>();
        Comment stored = await StoredAsync(comment);
        (stored.Text, stored.UpdatedAt).Should().Be(("Earlier", (DateTime?)null));
    }

    [Theory]
    [InlineData("Earlier", Suspicious)]
    [InlineData(Bad, Bad)]
    public async Task Edit_SuspiciousOrUnchangedText_Passes(string earlier, string text)
    {
        Comment comment = await CommentAsync(earlier);

        (await EditAsync(comment, text)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task Edit_OthersComment_IsRefusedBeforeTheTextCheck()
    {
        Comment comment = await CommentAsync("Earlier", "someone-else");

        (await EditAsync(comment, Bad)).Error.Code.Should().Be("Comment.NotOwner");
    }
}
