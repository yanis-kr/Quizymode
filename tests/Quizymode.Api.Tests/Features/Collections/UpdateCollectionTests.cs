using FluentAssertions;
using Moq;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Collections;

public sealed class UpdateCollectionTests : DatabaseTestFixture
{
    private async Task<Collection> CreateCollectionAsync(string userId, string name = "Original Name", bool isPublic = false)
    {
        Collection col = new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = "Original desc",
            CreatedBy = userId,
            CreatedAt = DateTime.UtcNow,
            IsPublic = isPublic
        };
        DbContext.Collections.Add(col);
        await DbContext.SaveChangesAsync();
        return col;
    }

    private Mock<IUserContext> UserContext(string userId)
    {
        Mock<IUserContext> ctx = new();
        ctx.SetupGet(x => x.UserId).Returns(userId);
        ctx.SetupGet(x => x.IsAuthenticated).Returns(true);
        return ctx;
    }

    [Fact]
    public async Task HandleAsync_UpdatesName_WhenOwner()
    {
        string userId = Guid.NewGuid().ToString();
        Collection col = await CreateCollectionAsync(userId);

        var result = await UpdateCollection.HandleAsync(
            col.Id.ToString(),
            new UpdateCollection.Request("New Name", null, null),
            DbContext,
            UserContext(userId).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Name.Should().Be("New Name");
    }

    [Fact]
    public async Task HandleAsync_UpdatesIsPublic_WhenProvided()
    {
        string userId = Guid.NewGuid().ToString();
        Collection col = await CreateCollectionAsync(userId);

        var result = await UpdateCollection.HandleAsync(
            col.Id.ToString(),
            new UpdateCollection.Request(null, null, IsPublic: true),
            DbContext,
            UserContext(userId).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.IsPublic.Should().BeTrue();
    }

    [Fact]
    public async Task HandleAsync_ClearsDescription_WhenWhitespace()
    {
        string userId = Guid.NewGuid().ToString();
        Collection col = await CreateCollectionAsync(userId);

        var result = await UpdateCollection.HandleAsync(
            col.Id.ToString(),
            new UpdateCollection.Request(null, "   ", null),
            DbContext,
            UserContext(userId).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
        result.Value.Description.Should().BeNull();
    }

    [Fact]
    public async Task HandleAsync_ReturnsNotFound_WhenCollectionDoesNotExist()
    {
        var result = await UpdateCollection.HandleAsync(
            Guid.NewGuid().ToString(),
            new UpdateCollection.Request("Name", null, null),
            DbContext,
            UserContext(Guid.NewGuid().ToString()).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        result.Error.Type.Should().Be(ErrorType.NotFound);
    }

    [Theory]
    [InlineData(false, "Collection.NotFound")]
    [InlineData(true, "Collection.Forbidden")]
    public async Task HandleAsync_NonOwner_ReturnsNotFoundForPrivate_ForbiddenForPublic(bool isPublic, string code)
    {
        string ownerId = Guid.NewGuid().ToString();
        Collection col = await CreateCollectionAsync(ownerId, isPublic: isPublic);

        var result = await UpdateCollection.HandleAsync(
            col.Id.ToString(),
            new UpdateCollection.Request("Hijacked Name", null, null),
            DbContext,
            UserContext(Guid.NewGuid().ToString()).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be(code);
        DbContext.Entry(col).Reload();
        col.Name.Should().Be("Original Name");
    }

    [Theory]
    [InlineData(null, false, "Collection.NotFound")]
    [InlineData("", false, "Collection.NotFound")]
    [InlineData(null, true, "Collection.Forbidden")]
    [InlineData("", true, "Collection.Forbidden")]
    public async Task HandleAsync_NullOrEmptyUserId_IsNonOwner(string? userId, bool isPublic, string code)
    {
        Collection col = await CreateCollectionAsync(string.Empty, isPublic: isPublic);
        Mock<IUserContext> ctx = new();
        ctx.SetupGet(x => x.UserId).Returns(userId);
        ctx.SetupGet(x => x.IsAuthenticated).Returns(true);

        var result = await UpdateCollection.HandleAsync(
            col.Id.ToString(), new UpdateCollection.Request("Hijacked Name", null, null), DbContext, ctx.Object, FakeTextModeration.Instance, CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be(code);
    }

    [Fact]
    public async Task HandleAsync_ReturnsValidation_WhenIdIsNotGuid()
    {
        var result = await UpdateCollection.HandleAsync(
            "not-a-guid",
            new UpdateCollection.Request("Name", null, null),
            DbContext,
            UserContext(Guid.NewGuid().ToString()).Object,
            FakeTextModeration.Instance,
            CancellationToken.None);

        result.IsFailure.Should().BeTrue();
        result.Error.Code.Should().Be("Collection.InvalidId");
    }

    [Fact]
    public async Task Validator_FailsForEmptyName()
    {
        UpdateCollection.Validator validator = new();
        var vr = await validator.ValidateAsync(new UpdateCollection.Request("", null, null));
        vr.IsValid.Should().BeFalse();
    }

    [Fact]
    public async Task Validator_PassesWhenNameIsNull()
    {
        UpdateCollection.Validator validator = new();
        var vr = await validator.ValidateAsync(new UpdateCollection.Request(null, null, null));
        vr.IsValid.Should().BeTrue();
    }

    [Fact]
    public async Task Validator_FailsForDescriptionExceeding2000Characters()
    {
        UpdateCollection.Validator validator = new();
        var vr = await validator.ValidateAsync(new UpdateCollection.Request(null, new string('a', 2001), null));
        vr.IsValid.Should().BeFalse();
    }
}
