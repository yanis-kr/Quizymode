using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Quizymode.Api.Features.Starter;
using Quizymode.Api.Services;
using Quizymode.Api.Shared.Helpers;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Services;

/// <summary>#1083: the Development starter slot fixture and its bootstrap, and the production setup list.</summary>
public sealed class StarterSlotBootstrapTests : DatabaseTestFixture
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    private sealed record SeedItem(
        Guid ItemId, string CorrectAnswer, List<string> IncorrectAnswers, JsonElement? QuestionImage);

    private static string RepoRoot()
    {
        DirectoryInfo? current = new(AppContext.BaseDirectory);
        while (current is not null && !Directory.Exists(Path.Combine(current.FullName, "data", "seed-source")))
        {
            current = current.Parent;
        }

        return current!.FullName;
    }

    private static string SeedRoot => Path.Combine(RepoRoot(), "data", "seed-dev");

    private static StarterSlotBootstrap.Fixture Load(params string[] path) =>
        JsonSerializer.Deserialize<StarterSlotBootstrap.Fixture>(
            File.ReadAllText(Path.Combine([RepoRoot(), .. path])), JsonOptions)!;

    private static Dictionary<Guid, SeedItem> SourceItems() =>
        Directory.GetFiles(Path.Combine(RepoRoot(), "data", "seed-source", "items"), "*.json", SearchOption.AllDirectories)
            .SelectMany(file => JsonSerializer.Deserialize<List<SeedItem>>(File.ReadAllText(file), JsonOptions)!)
            .ToDictionary(item => item.ItemId);

    [Fact]
    public void DevFixture_IsAPlayableSubsetOfTheDevSelection_WithDistinctAnswersAndAPictureFirst()
    {
        StarterSlotBootstrap.Fixture fixture = Load("data", "seed-dev", "starter-slots.json");
        HashSet<Guid> selected = JsonSerializer.Deserialize<SeedSelection>(
            File.ReadAllText(Path.Combine(SeedRoot, "selection.json")), JsonOptions)!.ItemIds.ToHashSet();
        Dictionary<Guid, SeedItem> source = SourceItems();

        fixture.Slots.Select(s => s.Slot).Should().Equal(1, 2, 3, 4, 5);
        fixture.Slots.SelectMany(s => s.ItemIds).Should().OnlyHaveUniqueItems().And.BeSubsetOf(selected);
        foreach (StarterSlotBootstrap.FixtureSlot slot in fixture.Slots)
        {
            slot.ItemIds.Should().Contain(id =>
                QuizPlayability.IsPlayable(source[id].CorrectAnswer, source[id].IncorrectAnswers));
        }

        List<HashSet<string>> answers = fixture.Slots
            .Select(s => s.ItemIds.Select(id => source[id].CorrectAnswer.Trim()).ToHashSet(StringComparer.OrdinalIgnoreCase))
            .ToList();
        answers.SelectMany(a => a).GroupBy(a => a, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1).Should().BeEmpty();
        fixture.Slots[0].ItemIds.Should().OnlyContain(id => source[id].QuestionImage != null);
    }

    [Fact]
    public void ProductionList_HasTenExistingItemsPerSlot()
    {
        StarterSlotBootstrap.Fixture fixture = Load("data", "starter-quiz", "initial-slots.json");
        Dictionary<Guid, SeedItem> source = SourceItems();

        fixture.Slots.Select(s => s.Slot).Should().Equal(1, 2, 3, 4, 5);
        fixture.Slots.Select(s => s.Name).Should().Equal(Enumerable.Range(1, 5).Select(n => $"Starter Question {n}"));
        fixture.Slots.Should().OnlyContain(s => s.ItemIds.Count == 10);
        fixture.Slots.SelectMany(s => s.ItemIds).Should().OnlyHaveUniqueItems().And.BeSubsetOf(source.Keys);
    }

    [Fact]
    public async Task EnsureAsync_ServesFiveQuestions_AndASecondRunChangesNothing()
    {
        await SeedFixtureItemsAsync();

        await RunAsync();
        (List<Guid> Slots, int Collections, int Members) first = await SnapshotAsync();
        await RunAsync();

        first.Slots.Should().HaveCount(5);
        first.Members.Should().Be(15);
        (await SnapshotAsync()).Should().BeEquivalentTo(first);
        (await DbContext.Collections.AllAsync(c => c.CreatedBy == "seeder" && !c.IsPublic && !c.IsRepoManaged))
            .Should().BeTrue();
        using MemoryCache cache = new(new MemoryCacheOptions());
        List<List<StarterSelector.Candidate>> candidates =
            await StarterQuizSource.LoadCandidatesAsync(DbContext, cache, CancellationToken.None);
        StarterSelector.Select(candidates, [], new Random(1)).ItemIds.Should().HaveCount(5);
    }

    [Fact]
    public async Task EnsureAsync_KeepsAnAssignedSlot_AndRefillsOnlyTheClearedOne()
    {
        await SeedFixtureItemsAsync();
        Collection own = new() { Id = Guid.NewGuid(), Name = "mine", CreatedBy = "developer" };
        DbContext.Collections.Add(own);
        DbContext.StarterSlots.Add(new StarterSlot { Slot = 2, CollectionId = own.Id, UpdatedUtc = DateTime.UtcNow });
        await DbContext.SaveChangesAsync();

        await RunAsync();
        DbContext.StarterSlots.Remove(await DbContext.StarterSlots.SingleAsync(s => s.Slot == 4));
        await DbContext.SaveChangesAsync();
        DbContext.ChangeTracker.Clear();
        int collections = await DbContext.Collections.CountAsync();
        await RunAsync();

        (await DbContext.StarterSlots.SingleAsync(s => s.Slot == 2)).CollectionId.Should().Be(own.Id);
        (await DbContext.StarterSlots.CountAsync()).Should().Be(5);
        (await DbContext.Collections.CountAsync()).Should().Be(collections, "the earlier dev collection is reused");
    }

    private Task RunAsync() =>
        StarterSlotBootstrap.EnsureAsync(DbContext, SeedRoot, NullLogger.Instance, CancellationToken.None);

    private async Task<(List<Guid> Slots, int Collections, int Members)> SnapshotAsync() => (
        await DbContext.StarterSlots.OrderBy(s => s.Slot).Select(s => s.CollectionId).ToListAsync(),
        await DbContext.Collections.CountAsync(),
        await DbContext.CollectionItems.CountAsync());

    private async Task SeedFixtureItemsAsync()
    {
        Dictionary<Guid, SeedItem> source = SourceItems();
        foreach (Guid id in Load("data", "seed-dev", "starter-slots.json").Slots.SelectMany(s => s.ItemIds))
        {
            DbContext.Items.Add(new Item
            {
                Id = id,
                Question = "q",
                CorrectAnswer = source[id].CorrectAnswer,
                IncorrectAnswers = source[id].IncorrectAnswers,
                FuzzySignature = "0",
                CreatedBy = "seeder",
            });
        }

        await DbContext.SaveChangesAsync();
    }
}
