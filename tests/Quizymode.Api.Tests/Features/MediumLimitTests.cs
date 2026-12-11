using FluentAssertions;
using Moq;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Features.UserSettings;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features;

public sealed class MediumLimitTests : DatabaseTestFixture
{
    private static Mock<IUserContext> AuthenticatedUser(Guid userId)
    {
        Mock<IUserContext> ctx = new();
        ctx.SetupGet(x => x.IsAuthenticated).Returns(true);
        ctx.SetupGet(x => x.UserId).Returns(userId.ToString());
        return ctx;
    }

    [Fact]
    public async Task UpdateUserSetting_RefusesNewKey_WhenUserAlreadyHoldsMaximum()
    {
        Guid userId = Guid.NewGuid();
        DbContext.Users.Add(new Quizymode.Api.Shared.Models.User { Id = userId, Subject = "sub-ml1", Email = "ml1@example.com" });
        for (int i = 0; i < UpdateUserSetting.MaxSettingsPerUser; i++)
        {
            DbContext.UserSettings.Add(new UserSetting
            {
                Id = Guid.NewGuid(), UserId = userId, Key = $"Key{i}", Value = "v",
                CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
            });
        }

        await DbContext.SaveChangesAsync();

        var result = await UpdateUserSetting.HandleAsync(
            new UpdateUserSetting.Request("OneMore", "v"), DbContext, AuthenticatedUser(userId).Object, CancellationToken.None);

        result.IsSuccess.Should().BeFalse();
        result.Error.Code.Should().Be("UserSettings.TooMany");
    }

    [Fact]
    public async Task UpdateUserSetting_StillUpdatesExistingKey_WhenUserHoldsMaximum()
    {
        Guid userId = Guid.NewGuid();
        DbContext.Users.Add(new Quizymode.Api.Shared.Models.User { Id = userId, Subject = "sub-ml2", Email = "ml2@example.com" });
        for (int i = 0; i < UpdateUserSetting.MaxSettingsPerUser; i++)
        {
            DbContext.UserSettings.Add(new UserSetting
            {
                Id = Guid.NewGuid(), UserId = userId, Key = $"Key{i}", Value = "v",
                CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow
            });
        }

        await DbContext.SaveChangesAsync();

        var result = await UpdateUserSetting.HandleAsync(
            new UpdateUserSetting.Request("Key0", "changed"), DbContext, AuthenticatedUser(userId).Object, CancellationToken.None);

        result.IsSuccess.Should().BeTrue();
    }

    [Fact]
    public void BulkAddValidator_RejectsMoreItemIdsThanACollectionCanHold()
    {
        CollectionItems.BulkAddRequestValidator validator = new();
        List<Guid> ids = Enumerable.Range(0, CollectionMembers.MaxMembershipRows + 1).Select(_ => Guid.NewGuid()).ToList();

        validator.Validate(new CollectionItems.BulkAddRequest(ids)).IsValid.Should().BeFalse();
        validator.Validate(new CollectionItems.BulkAddRequest(ids.Take(5).ToList())).IsValid.Should().BeTrue();
    }
}
