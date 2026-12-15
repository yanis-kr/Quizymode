using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Kernel;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;
using Daily = Quizymode.Api.Features.DailyQuiz.DailyQuiz;

namespace Quizymode.Api.Tests.Features.LearningLoop;

public sealed class DailyQuizTests : DatabaseTestFixture
{
    private static readonly DateTime Now = new(2026, 10, 18, 15, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = DateOnly.FromDateTime(Now);

    private async Task<List<Item>> SeedPublicItemsAsync(int count)
    {
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        List<Item> items = new();
        for (int i = 0; i < count; i++)
        {
            items.Add(await LearningLoopTestData.AddItemAsync(DbContext, category));
        }
        return items;
    }

    private Task<Daily.DailyQuizResponse> GetAsync(string? userId = null, DateTime? now = null) =>
        Daily.GetAsync(DbContext, LearningLoopTestData.User(userId), now ?? Now, CancellationToken.None);

    [Fact]
    public async Task Get_PicksFiveEligibleItems_DeterministicallyBySeed()
    {
        List<Item> items = await SeedPublicItemsAsync(12);

        Daily.DailyQuizResponse first = await GetAsync();
        Daily.DailyQuizResponse again = await GetAsync("user-a");

        first.Date.Should().Be("2026-10-18");
        first.Items.Should().HaveCount(Daily.SetSize);
        again.Items.Select(i => i.Id).Should().Equal(first.Items.Select(i => i.Id));
        List<string> expected = items
            .Select(i => i.Id)
            .OrderBy(id => Daily.SeedRank("2026-10-18", id)).ThenBy(id => id)
            .Take(Daily.SetSize)
            .Select(id => id.ToString())
            .ToList();
        first.Items.Select(i => i.Id).Should().Equal(expected);
        DbContext.DailyQuizSets.Count().Should().Be(1);
    }

    [Fact]
    public async Task Get_NeverIncludesImageReview_EvenForAnApprovedPictureItem()
    {
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        Item item = await LearningLoopTestData.AddItemAsync(DbContext, category);
        item.ImageReviewState = ItemImageReviewState.Approved;
        item.ImageRevision = 1;
        await DbContext.SaveChangesAsync();

        Daily.DailyQuizResponse response = await GetAsync();

        response.Items.Should().ContainSingle().Which.ImageReview.Should().BeNull();
    }

    [Fact]
    public async Task Get_ExcludesPrivateItems_PrivateCategories_AndItemsWithoutWrongAnswers()
    {
        Category publicCategory = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        Category privateCategory = await LearningLoopTestData.AddCategoryAsync(DbContext, "mine", isPrivate: true);
        Item eligible = await LearningLoopTestData.AddItemAsync(DbContext, publicCategory);
        await LearningLoopTestData.AddItemAsync(DbContext, publicCategory, isPrivate: true);
        await LearningLoopTestData.AddItemAsync(DbContext, privateCategory);
        await LearningLoopTestData.AddItemAsync(DbContext, publicCategory, incorrect: new List<string>());
        await LearningLoopTestData.AddItemAsync(DbContext, null);

        Daily.DailyQuizResponse response = await GetAsync();

        response.Items.Select(i => i.Id).Should().Equal(eligible.Id.ToString());
    }

    [Fact]
    public async Task Get_ExcludesItemsWithOnlyBlankOrCorrectEquivalentWrongAnswers()
    {
        Category category = await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia");
        Item eligible = await LearningLoopTestData.AddItemAsync(DbContext, category);
        await LearningLoopTestData.AddItemAsync(DbContext, category, incorrect: new List<string> { "  ", "" });
        await LearningLoopTestData.AddItemAsync(DbContext, category, incorrect: new List<string> { "right" });

        Daily.DailyQuizResponse response = await GetAsync();

        response.Items.Select(i => i.Id).Should().Equal(eligible.Id.ToString());
    }

    [Fact]
    public async Task Get_DoesNotRepeatItemsUsedWithin30Days()
    {
        List<Item> items = await SeedPublicItemsAsync(10);
        Daily.DailyQuizResponse yesterday = await GetAsync(now: Now.AddDays(-1));

        Daily.DailyQuizResponse today = await GetAsync();

        today.Items.Select(i => i.Id).Should().NotIntersectWith(yesterday.Items.Select(i => i.Id));
        today.Items.Should().HaveCount(5);
    }

    [Fact]
    public async Task Get_WithNothingEligible_StoresEmptyHeader_AndReturnsNoItems()
    {
        Daily.DailyQuizResponse response = await GetAsync();
        await LearningLoopTestData.AddItemAsync(DbContext, await LearningLoopTestData.AddCategoryAsync(DbContext, "trivia"));
        Daily.DailyQuizResponse later = await GetAsync();

        response.Items.Should().BeEmpty();
        later.Items.Should().BeEmpty("the day's set is fixed once created");
        DbContext.DailyQuizSets.Count().Should().Be(1);
    }

    private static readonly DateTime ArchiveNow = new(2026, 11, 20, 15, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Archive_ServesOnlyStoredDaysFromLastSevenDays_AndCreatesNothing()
    {
        await SeedPublicItemsAsync(40);
        await GetAsync(now: ArchiveNow.AddDays(-2));
        int setsBefore = DbContext.DailyQuizSets.Count();

        Result<Daily.DailyQuizResponse> stored = await Daily.GetArchiveDayAsync("2026-11-18", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);
        Result<Daily.DailyQuizResponse> notStored = await Daily.GetArchiveDayAsync("2026-11-17", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);
        Result<Daily.DailyQuizResponse> today = await Daily.GetArchiveDayAsync("2026-11-20", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);
        Result<Daily.DailyQuizResponse> future = await Daily.GetArchiveDayAsync("2026-11-21", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);
        Result<Daily.DailyQuizResponse> tooOld = await Daily.GetArchiveDayAsync("2026-11-12", DbContext, LearningLoopTestData.User(null), ArchiveNow.AddDays(3), CancellationToken.None);
        Result<Daily.DailyQuizResponse> garbage = await Daily.GetArchiveDayAsync("nope", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);

        stored.IsSuccess.Should().BeTrue();
        stored.Value.Items.Should().HaveCount(Daily.SetSize);
        notStored.Error.Type.Should().Be(ErrorType.NotFound);
        today.Error.Type.Should().Be(ErrorType.Validation);
        future.Error.Type.Should().Be(ErrorType.Validation);
        tooOld.Error.Type.Should().Be(ErrorType.Validation);
        garbage.Error.Type.Should().Be(ErrorType.Validation);
        DbContext.DailyQuizSets.Count().Should().Be(setsBefore, "the archive never creates a set");
        DbContext.DailyQuizCompletions.Count().Should().Be(0, "serving an archive day never writes a completion");
    }

    [Fact]
    public async Task ArchiveList_ShowsStoredSetsNewestFirst_WithCompletionForSignedInCallers_AndHidesPreStartDates()
    {
        await SeedPublicItemsAsync(60);
        await GetAsync(now: new DateTime(2026, 11, 14, 9, 0, 0, DateTimeKind.Utc));
        await GetAsync(now: new DateTime(2026, 11, 16, 9, 0, 0, DateTimeKind.Utc));
        await GetAsync(now: new DateTime(2026, 11, 18, 9, 0, 0, DateTimeKind.Utc));
        DbContext.DailyQuizCompletions.Add(new DailyQuizCompletion { UserId = "user-a", Date = new DateOnly(2026, 11, 16), Correct = 3, Total = 5 });
        await DbContext.SaveChangesAsync();
        DateTime now = new(2026, 11, 20, 9, 0, 0, DateTimeKind.Utc);

        Daily.ArchiveResponse anonymous = await Daily.ListArchiveAsync(DbContext, LearningLoopTestData.User(null), now, CancellationToken.None);
        Daily.ArchiveResponse signedIn = await Daily.ListArchiveAsync(DbContext, LearningLoopTestData.User("user-a"), now, CancellationToken.None);
        Daily.ArchiveResponse beforeStart = await Daily.ListArchiveAsync(DbContext, LearningLoopTestData.User(null), new DateTime(2026, 11, 15, 9, 0, 0, DateTimeKind.Utc), CancellationToken.None);

        anonymous.Days.Select(d => d.Date).Should().Equal("2026-11-18", "2026-11-16");
        anonymous.Days.Should().OnlyContain(d => d.Completion == null && d.Total == Daily.SetSize);
        signedIn.Days.Single(d => d.Date == "2026-11-16").Completion!.Correct.Should().Be(3);
        signedIn.Days.Single(d => d.Date == "2026-11-18").Completion.Should().BeNull();
        beforeStart.Days.Should().BeEmpty("2026-11-14 is before the curated start and the window ends yesterday");
    }

    [Fact]
    public async Task ArchiveList_CountsOnlyPublicEligibleItems_AndOmitsDaysWithNothingPlayable()
    {
        await SeedPublicItemsAsync(60);
        Daily.DailyQuizResponse partial = await GetAsync(now: new DateTime(2026, 11, 16, 9, 0, 0, DateTimeKind.Utc));
        Daily.DailyQuizResponse emptied = await GetAsync(now: new DateTime(2026, 11, 18, 9, 0, 0, DateTimeKind.Utc));
        // One item of the first day went private; every item of the second day did.
        List<Guid> hidden = emptied.Items.Select(i => Guid.Parse(i.Id)).Append(Guid.Parse(partial.Items[0].Id)).ToList();
        List<Item> toHide = DbContext.Items.Where(i => hidden.Contains(i.Id)).ToList();
        foreach (Item item in toHide) item.IsPrivate = true;
        await DbContext.SaveChangesAsync();
        DateTime now = new(2026, 11, 20, 9, 0, 0, DateTimeKind.Utc);

        Daily.ArchiveResponse archive = await Daily.ListArchiveAsync(DbContext, LearningLoopTestData.User(null), now, CancellationToken.None);

        int expectedPartial = partial.Items.Count(i => !emptied.Items.Any(e => e.Id == i.Id)) - 1;
        archive.Days.Select(d => d.Date).Should().Equal("2026-11-16");
        archive.Days.Single().Total.Should().Be(expectedPartial);
    }

    [Fact]
    public async Task Archive_KeepsExcludedItemsExcluded()
    {
        await SeedPublicItemsAsync(40);
        Daily.DailyQuizResponse day = await GetAsync(now: ArchiveNow.AddDays(-2));
        Guid removed = Guid.Parse(day.Items[1].Id);
        await Daily.ExcludeAsync("2026-11-18", removed, DbContext, "admin-1", ArchiveNow.AddDays(-2), CancellationToken.None);

        Result<Daily.DailyQuizResponse> archived = await Daily.GetArchiveDayAsync("2026-11-18", DbContext, LearningLoopTestData.User(null), ArchiveNow, CancellationToken.None);

        archived.Value.Items.Select(i => i.Id).Should().NotContain(removed.ToString());
    }

    [Fact]
    public async Task Complete_IsIdempotent_AndStreakCountsConsecutiveDays()
    {
        await SeedPublicItemsAsync(30);
        await GetAsync(now: Now.AddDays(-1));
        await GetAsync();
        DbContext.DailyQuizCompletions.Add(new DailyQuizCompletion { UserId = "user-a", Date = Today.AddDays(-1), Correct = 3, Total = 5 });
        DbContext.DailyQuizCompletions.Add(new DailyQuizCompletion { UserId = "user-a", Date = Today.AddDays(-3), Correct = 3, Total = 5 });
        await DbContext.SaveChangesAsync();

        Result<Daily.CompleteResponse> first = await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-18", 4, 5), DbContext, "user-a", Now, CancellationToken.None);
        Result<Daily.CompleteResponse> retry = await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-18", 1, 5), DbContext, "user-a", Now, CancellationToken.None);

        first.Value.Created.Should().BeTrue();
        first.Value.Streak.Should().Be(2);
        retry.Value.Created.Should().BeFalse();
        retry.Value.Completion.Correct.Should().Be(4, "the first stored result wins");

        Daily.DailyQuizResponse view = await GetAsync("user-a");
        view.Completion!.Correct.Should().Be(4);
        view.Streak.Should().Be(2);
        (await GetAsync()).Streak.Should().BeNull("anonymous callers keep their streak in the browser");
    }

    [Fact]
    public async Task Complete_WithSkipped_StoresItAndReturnsItOnTheCompletion()
    {
        await SeedPublicItemsAsync(10);
        await GetAsync();

        Result<Daily.CompleteResponse> result = await Daily.CompleteAsync(
            new Daily.CompleteRequest("2026-10-18", 2, 5, 2), DbContext, "user-a", Now, CancellationToken.None);

        result.Value.Completion.Should().Match<Daily.CompletionDto>(c => c.Correct == 2 && c.Total == 5 && c.Skipped == 2);
        (await GetAsync("user-a")).Completion!.Skipped.Should().Be(2);
        (await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-18", 0, 5, 5), DbContext, "user-b", Now, CancellationToken.None))
            .Value.Completion.Skipped.Should().Be(5, "an all-skipped run still records the completion");
    }

    [Theory]
    [InlineData(4, 5, 2, false)]
    [InlineData(3, 5, 2, true)]
    [InlineData(0, 5, 5, true)]
    [InlineData(0, 5, 6, false)]
    [InlineData(0, 5, -1, false)]
    [InlineData(5, 5, 0, true)]
    public void CompleteValidator_EnforcesSkippedBounds(int correct, int total, int skipped, bool valid) =>
        new Daily.CompleteValidator().Validate(new Daily.CompleteRequest("2026-10-18", correct, total, skipped)).IsValid.Should().Be(valid);

    [Fact]
    public void CompleteRequest_WithoutSkipped_DefaultsToZero() =>
        new Daily.CompleteRequest("2026-10-18", 3, 5).Skipped.Should().Be(0);

    [Fact]
    public async Task Complete_RejectsDaysOutsideWindow_DaysWithoutQuiz_AndWrongTotals()
    {
        await SeedPublicItemsAsync(10);
        await GetAsync();

        (await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-16", 1, 5), DbContext, "u", Now, CancellationToken.None)).IsFailure.Should().BeTrue();
        (await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-19", 1, 5), DbContext, "u", Now, CancellationToken.None)).IsFailure.Should().BeTrue();
        (await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-17", 1, 5), DbContext, "u", Now, CancellationToken.None)).IsFailure.Should().BeTrue("no set exists for that day");
        (await Daily.CompleteAsync(new Daily.CompleteRequest("2026-10-18", 1, 3), DbContext, "u", Now, CancellationToken.None)).IsFailure.Should().BeTrue();
        DbContext.DailyQuizCompletions.Count().Should().Be(0);
    }

    [Fact]
    public async Task Exclude_ReplacesItemInSameSlot_WithNextSeedCandidate()
    {
        await SeedPublicItemsAsync(10);
        Daily.DailyQuizResponse before = await GetAsync();
        Guid removed = Guid.Parse(before.Items[2].Id);
        List<Guid> ranked = DbContext.Items.AsNoTracking().Select(i => i.Id).ToList()
            .OrderBy(id => Daily.SeedRank("2026-10-18", id)).ThenBy(id => id).ToList();

        Result<Daily.AdminDayResponse> result = await Daily.ExcludeAsync("2026-10-18", removed, DbContext, "admin-1", Now, CancellationToken.None);
        Daily.DailyQuizResponse after = await GetAsync();

        result.IsSuccess.Should().BeTrue();
        after.Items.Should().HaveCount(5);
        after.Items[2].Id.Should().Be(ranked[5].ToString());
        after.Items.Select(i => i.Id).Should().NotContain(removed.ToString());
        result.Value.Items.Should().ContainSingle(i => i.Excluded && i.ItemId == removed);
        (await Daily.ExcludeAsync("2026-10-18", removed, DbContext, "admin-1", Now, CancellationToken.None)).IsFailure.Should().BeTrue();
    }

    [Fact]
    public async Task AdminGetAndExclude_ReturnQuestionImage_AndNullForPlainOrDeletedItems()
    {
        await SeedPublicItemsAsync(10);
        Daily.DailyQuizResponse set = await GetAsync();
        Guid withPicture = Guid.Parse(set.Items[0].Id);
        Guid deleted = Guid.Parse(set.Items[1].Id);
        Guid removed = Guid.Parse(set.Items[2].Id);
        Item pictureItem = await DbContext.Items.SingleAsync(i => i.Id == withPicture);
        pictureItem.QuestionImageKey = "curated:flags/fr";
        pictureItem.QuestionImageAlt = "Three vertical bands";
        DbContext.Items.Remove(await DbContext.Items.SingleAsync(i => i.Id == deleted));
        await DbContext.SaveChangesAsync();

        Daily.AdminDayResponse got = (await Daily.AdminGetAsync("2026-10-18", DbContext, Now, CancellationToken.None)).Value;
        Daily.AdminDayResponse excluded = (await Daily.ExcludeAsync("2026-10-18", removed, DbContext, "admin-1", Now, CancellationToken.None)).Value;

        foreach (Daily.AdminDayResponse day in new[] { got, excluded })
        {
            day.Items.Single(i => i.ItemId == withPicture).QuestionImage
                .Should().Be(new ItemImageReference("curated:flags/fr", "Three vertical bands"));
            Daily.AdminItemDto placeholder = day.Items.Single(i => i.ItemId == deleted);
            placeholder.Question.Should().Be("(item no longer exists)");
            placeholder.QuestionImage.Should().BeNull();
            day.Items.Where(i => i.ItemId != withPicture && i.ItemId != deleted).Should().OnlyContain(i => i.QuestionImage == null);
        }
    }

    [Fact]
    public async Task AdminGet_AllowsTodayThroughSevenDaysAhead_Only()
    {
        await SeedPublicItemsAsync(40);

        (await Daily.AdminGetAsync(null, DbContext, Now, CancellationToken.None)).Value.Date.Should().Be("2026-10-18");
        (await Daily.AdminGetAsync("2026-10-25", DbContext, Now, CancellationToken.None)).IsSuccess.Should().BeTrue();
        (await Daily.AdminGetAsync("2026-10-26", DbContext, Now, CancellationToken.None)).IsFailure.Should().BeTrue();
        (await Daily.AdminGetAsync("2026-10-17", DbContext, Now, CancellationToken.None)).IsFailure.Should().BeTrue();
        (await Daily.AdminGetAsync("not-a-date", DbContext, Now, CancellationToken.None)).IsFailure.Should().BeTrue();
    }

    [Fact]
    public async Task FutureSetCreatedFirst_IsStillExcludedFromEarlierDays()
    {
        await SeedPublicItemsAsync(40);
        Daily.AdminDayResponse future = (await Daily.AdminGetAsync("2026-10-25", DbContext, Now, CancellationToken.None)).Value;

        Daily.DailyQuizResponse today = await GetAsync();

        today.Items.Select(i => Guid.Parse(i.Id)).Should().NotIntersectWith(future.Items.Select(i => i.ItemId));
    }

    [Theory]
    [InlineData(new[] { 0, -1, -2 }, 3)]
    [InlineData(new[] { -1, -2 }, 2)]
    [InlineData(new[] { -2, -3 }, 0)]
    [InlineData(new int[0], 0)]
    public void Streak_EndsTodayOrYesterday(int[] offsets, int expected)
    {
        DailyStreak.ComputeStreak(offsets.Select(o => Today.AddDays(o)), Today).Should().Be(expected);
    }
}
