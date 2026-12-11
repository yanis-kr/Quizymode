using System.IO.Compression;
using System.Text;
using FluentAssertions;
using FluentValidation.Results;
using Moq;
using Quizymode.Api.Features.Analytics;
using Quizymode.Api.Features.Items.AddBulk;
using Quizymode.Api.Features.Items.UploadToCollection;
using Quizymode.Api.Features.Personalization;
using Quizymode.Api.Features.StudyGuideDocuments;
using Quizymode.Api.Features.StudyGuideDocuments.Extraction;
using Quizymode.Api.Features.Users;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Tests.Features.StudyGuideDocuments;
using Xunit;

namespace Quizymode.Api.Tests.Features;

/// <summary>Oversized input is refused by one list-level rule, without validating or processing every entry.</summary>
public sealed class RequestLimitTests
{
    [Fact]
    public void Analytics_OversizedBatch_ReportsOnlyTheSizeError()
    {
        List<TrackAnalyticsEvents.EventRequest> events =
            [.. Enumerable.Repeat(new TrackAnalyticsEvents.EventRequest(null!, null!), 10_000)];

        ValidationResult result = new TrackAnalyticsEvents.Validator()
            .Validate(new TrackAnalyticsEvents.Request("session", events));

        result.Errors.Should().ContainSingle().Which.PropertyName.Should().Be("Events");
    }

    [Fact]
    public void Interests_OversizedList_ReportsOnlyTheSizeError()
    {
        ValidationResult result = new Personalization.UpdateValidator()
            .Validate(new Personalization.UpdateInterestsRequest([.. Enumerable.Repeat(string.Empty, 10_000)]));

        result.Errors.Should().ContainSingle().Which.ErrorMessage.Should().StartWith("Choose at most");
    }

    [Fact]
    public void PolicyAcceptances_OversizedList_ReportsOnlyTheSizeError()
    {
        List<RecordPolicyAcceptances.PolicyAcceptanceItem> items =
            [.. Enumerable.Range(0, 10_000).Select(i => new RecordPolicyAcceptances.PolicyAcceptanceItem("x", $"{i}", default))];

        ValidationResult result = new RecordPolicyAcceptances.Validator().Validate(new RecordPolicyAcceptances.Request(items));

        result.Errors.Should().ContainSingle().Which.PropertyName.Should().Be("Acceptances");
    }

    [Fact]
    public void Upload_OversizedListsAndText_ReportOneErrorEach()
    {
        Mock<IUserContext> user = new();
        UploadItemsToCollection.Request request = new(
            Category: "science",
            Keyword1: "biology",
            Keyword2: "cells",
            Keywords: [.. Enumerable.Repeat(new AddItemsBulk.KeywordRequest(string.Empty, true), 10_000)],
            Items: [.. Enumerable.Repeat(new AddItemsBulk.ItemRequest(string.Empty, string.Empty, [], string.Empty), 10_000)],
            InputText: new string('a', 1_000_001));

        ValidationResult result = new UploadItemsToCollection.Validator(user.Object).Validate(request);

        result.Errors.Select(error => error.PropertyName).Should().BeEquivalentTo("Keywords", "Items", "InputText");
    }

    [Theory]
    [InlineData(100_000, 1)]
    [InlineData(1, 600_000)]
    public async Task Docx_ExcessiveXmlStructure_IsUnreadable(int depth, int siblings)
    {
        StringBuilder body = new();
        for (int i = 0; i < siblings; i++) body.Append("<w:p/>");
        for (int i = 0; i < depth; i++) body.Append("<w:p>");
        for (int i = 0; i < depth; i++) body.Append("</w:p>");

        using MemoryStream stream = new();
        using (ZipArchive archive = new(stream, ZipArchiveMode.Create, leaveOpen: true))
        {
            using StreamWriter writer = new(archive.CreateEntry("word/document.xml").Open());
            writer.Write("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>");
            writer.Write(body.ToString());
            writer.Write("</w:body></w:document>");
        }

        Result<ExtractedDocument> result = await StudyGuideTestData.Extractor().ExtractAsync(stream.ToArray(), CancellationToken.None);

        result.Error.Should().Be(StudyGuideDocumentErrors.Unreadable);
    }

    [Fact]
    public void PageNumberFilter_LongWhitespaceRun_FinishesAndKeepsTheLine()
    {
        string line = "1" + new string(' ', 100_000) + "x";

        List<ExtractedPage> pages = StudyGuideTextExtractor.StripHeadersAndFooters([new ExtractedPage(1, line + "\n 12 \nbody")]);

        pages[0].Text.Should().Contain("x").And.Contain("body").And.NotContain("12");
    }
}
