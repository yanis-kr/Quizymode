using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Moq;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Features.Feedback;
using Quizymode.Api.Migrations;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Feedback;

/// <summary>Collection reports through the feedback pipeline (#945).</summary>
public sealed class CollectionReportTests : DatabaseTestFixture
{
    private const string OwnerId = "6f1d3a52-0c1e-4d55-9a53-1f0d9c0f9a11";

    private async Task<Collection> SeedCollectionAsync(bool isPublic, bool isDiscoverable = false)
    {
        Collection collection = new()
        {
            Id = Guid.NewGuid(),
            Name = "Reported set",
            CreatedBy = OwnerId,
            IsPublic = isPublic,
            IsDiscoverable = isDiscoverable,
            CreatedAt = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc)
        };
        DbContext.Collections.Add(collection);
        await DbContext.SaveChangesAsync();
        return collection;
    }

    private static Mock<IUserContext> Caller(string? userId)
    {
        Mock<IUserContext> userContext = new();
        userContext.Setup(x => x.IsAuthenticated).Returns(userId is not null);
        userContext.Setup(x => x.UserId).Returns(userId);
        return userContext;
    }

    private static CreateFeedbackSubmission.Request Report(
        string? collectionId,
        string type = CreateFeedbackSubmission.ReportCollectionType,
        string details = "  This set copies a paid exam.  ") => new()
        {
            Type = type,
            CurrentUrl = "https://www.quizymode.com/collections/abc?from=mail#top",
            Details = details,
            CollectionId = collectionId
        };

    private Task<Result<CreateFeedbackSubmission.Response>> SubmitAsync(
        CreateFeedbackSubmission.Request request, string? userId = null) =>
        CreateFeedbackSubmission.HandleAsync(
            request, DbContext, Caller(userId).Object, new DefaultHttpContext(), CancellationToken.None);

    [Theory]
    [InlineData(null)]
    [InlineData("b2c4f0e8-7a31-4a9a-8d37-3f4c6b1d2e90")]
    public async Task AC_4_8_12_PublicCollection_StoresOneReport(string? userId)
    {
        Collection collection = await SeedCollectionAsync(isPublic: true, isDiscoverable: true);
        DateTime before = DateTime.UtcNow;

        Result<CreateFeedbackSubmission.Response> result = await SubmitAsync(Report(collection.Id.ToString()), userId);

        result.IsSuccess.Should().BeTrue();
        result.Value.CollectionId.Should().Be(collection.Id.ToString());
        using ApplicationDbContext fresh = CreateDbContext();
        FeedbackSubmission stored = fresh.FeedbackSubmissions.Should().ContainSingle().Which;
        stored.Type.Should().Be("reportCollection");
        stored.CollectionId.Should().Be(collection.Id);
        stored.PageUrl.Should().Be("https://www.quizymode.com/collections/abc");
        stored.Details.Should().Be("This set copies a paid exam.");
        stored.CreatedAt.Should().BeOnOrAfter(before).And.BeOnOrBefore(DateTime.UtcNow);
        stored.UserId.Should().Be(userId is null ? null : Guid.Parse(userId));
        stored.Status.Should().Be(FeedbackStatus.New);

        Collection unchanged = fresh.Collections.Single();
        unchanged.IsPublic.Should().BeTrue();
        unchanged.IsDiscoverable.Should().BeTrue();
        unchanged.UpdatedAt.Should().BeNull();
    }

    [Fact]
    public async Task AC_4_8_12_OwnerReportAndMixedCaseType_AreAcceptedLikeAnyOther()
    {
        Collection collection = await SeedCollectionAsync(isPublic: true, isDiscoverable: false);

        Result<CreateFeedbackSubmission.Response> result = await SubmitAsync(
            Report(collection.Id.ToString(), type: "REPORTcollection"), OwnerId);

        result.IsSuccess.Should().BeTrue();
        result.Value.Type.Should().Be("reportCollection");
        FeedbackSubmission stored = DbContext.FeedbackSubmissions.Single();
        stored.CollectionId.Should().Be(collection.Id);
        stored.UserId.Should().Be(Guid.Parse(OwnerId));
    }

    [Fact]
    public void AC_4_8_12_CollectionId_HasNoForeignKeyOrIndex()
    {
        IEntityType entity = DbContext.Model.FindEntityType(typeof(FeedbackSubmission))!;
        IProperty property = entity.FindProperty(nameof(FeedbackSubmission.CollectionId))!;

        property.IsNullable.Should().BeTrue();
        entity.GetForeignKeys().Should().NotContain(key => key.Properties.Contains(property));
        entity.GetIndexes().Should().NotContain(index => index.Properties.Contains(property));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("abc")]
    [InlineData("1234")]
    public void AC_4_8_13_MissingOrInvalidCollectionId_FailsValidation(string? collectionId)
    {
        FluentValidation.Results.ValidationResult result =
            new CreateFeedbackSubmission.Validator().Validate(Report(collectionId, type: "ReportCollection"));

        result.IsValid.Should().BeFalse();
        result.Errors.Should().ContainSingle().Which.PropertyName.Should().Be("CollectionId");
    }

    [Theory]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData("x", true)]
    public void AC_4_8_13_ReasonIsRequired(string reason, bool valid)
    {
        new CreateFeedbackSubmission.Validator()
            .Validate(Report(Guid.NewGuid().ToString(), details: reason))
            .IsValid.Should().Be(valid);
    }

    [Theory]
    [InlineData(4000, true)]
    [InlineData(4001, false)]
    public void AC_4_8_13_ReasonIsAtMost4000Characters(int length, bool valid)
    {
        new CreateFeedbackSubmission.Validator()
            .Validate(Report(Guid.NewGuid().ToString(), details: new string('a', length)))
            .IsValid.Should().Be(valid);
    }

    [Fact]
    public async Task AC_4_8_13_UnknownAndPrivateCollections_GiveTheSameNotFound_AndStoreNothing()
    {
        Collection hidden = await SeedCollectionAsync(isPublic: false);

        Result<CreateFeedbackSubmission.Response> unknown = await SubmitAsync(Report(Guid.NewGuid().ToString()));
        Result<CreateFeedbackSubmission.Response> empty = await SubmitAsync(Report(Guid.Empty.ToString()));
        Result<CreateFeedbackSubmission.Response> privateToVisitor = await SubmitAsync(Report(hidden.Id.ToString()));
        Result<CreateFeedbackSubmission.Response> privateToOwner = await SubmitAsync(Report(hidden.Id.ToString()), OwnerId);

        foreach (Result<CreateFeedbackSubmission.Response> result in new[] { unknown, empty, privateToVisitor, privateToOwner })
        {
            result.IsFailure.Should().BeTrue();
            result.Error.Type.Should().Be(ErrorType.NotFound);
            result.Error.Should().Be(unknown.Error);
        }

        DbContext.FeedbackSubmissions.Should().BeEmpty();
    }

    [Theory]
    [InlineData(CreateFeedbackSubmission.ReportIssueType)]
    [InlineData(CreateFeedbackSubmission.RequestItemsType)]
    [InlineData(CreateFeedbackSubmission.GeneralFeedbackType)]
    public async Task AC_4_8_15_OtherTypes_IgnoreAnyCollectionId(string type)
    {
        Collection hidden = await SeedCollectionAsync(isPublic: false);
        string?[] values = [null, "not-a-guid", Guid.NewGuid().ToString(), hidden.Id.ToString()];

        foreach (string? value in values)
        {
            CreateFeedbackSubmission.Request request = Report(value, type);
            new CreateFeedbackSubmission.Validator().Validate(request).IsValid.Should().BeTrue();

            Result<CreateFeedbackSubmission.Response> result = await SubmitAsync(request);

            result.IsSuccess.Should().BeTrue();
            result.Value.Type.Should().Be(type);
            result.Value.CollectionId.Should().BeNull();
        }

        DbContext.FeedbackSubmissions.Should().HaveCount(values.Length)
            .And.OnlyContain(row => row.CollectionId == null && row.Type == type);
    }

    [Fact]
    public void AC_4_8_15_Migration_OnlyAddsOneNullableColumn()
    {
        AddFeedbackCollectionId migration = new();

        AddColumnOperation column = migration.UpOperations.Should().ContainSingle()
            .Which.Should().BeOfType<AddColumnOperation>().Which;
        column.Table.Should().Be("FeedbackSubmissions");
        column.Name.Should().Be("CollectionId");
        column.ClrType.Should().Be(typeof(Guid));
        column.IsNullable.Should().BeTrue();
        column.DefaultValue.Should().BeNull();
        column.DefaultValueSql.Should().BeNull();
    }

    [Fact]
    public async Task AC_4_8_15_ExistingRowsWithoutACollectionId_StillListInTheInbox()
    {
        DbContext.FeedbackSubmissions.Add(new FeedbackSubmission
        {
            Id = Guid.NewGuid(),
            Type = CreateFeedbackSubmission.ReportIssueType,
            PageUrl = "https://www.quizymode.com/quiz",
            Details = "old row",
            CreatedAt = DateTime.UtcNow
        });
        await DbContext.SaveChangesAsync();

        Result<AdminFeedback.ListResponse> list = await AdminFeedback.ListAsync(
            new AdminFeedback.ListQuery(), DbContext, CancellationToken.None);

        AdminFeedback.FeedbackResponse item = list.Value.Items.Should().ContainSingle().Which;
        item.CollectionId.Should().BeNull();
        item.UserId.Should().BeNull();
    }

    [Fact]
    public async Task AC_4_8_16_DeletingTheCollection_KeepsTheReportAndItsCollectionId()
    {
        Collection collection = await SeedCollectionAsync(isPublic: true);
        Guid reporter = Guid.NewGuid();
        Result<CreateFeedbackSubmission.Response> report = await SubmitAsync(
            Report(collection.Id.ToString()), reporter.ToString());
        report.IsSuccess.Should().BeTrue();

        Result deleted = await DeleteCollection.HandleAsync(
            collection.Id.ToString(), DbContext, Caller(OwnerId).Object, CancellationToken.None);

        deleted.IsSuccess.Should().BeTrue();
        using ApplicationDbContext fresh = CreateDbContext();
        fresh.Collections.Should().BeEmpty();
        fresh.FeedbackSubmissions.Single().CollectionId.Should().Be(collection.Id);

        AdminFeedback.ListResponse list = (await AdminFeedback.ListAsync(
            new AdminFeedback.ListQuery(Type: "reportCollection"), fresh, CancellationToken.None)).Value;
        AdminFeedback.FeedbackResponse listed = list.Items.Should().ContainSingle().Which;
        listed.CollectionId.Should().Be(collection.Id);
        listed.UserId.Should().Be(reporter);

        AdminFeedback.FeedbackResponse single = (await AdminFeedback.GetAsync(
            listed.Id, fresh, CancellationToken.None)).Value;
        single.CollectionId.Should().Be(collection.Id);
        single.Details.Should().Be("This set copies a paid exam.");
    }
}
