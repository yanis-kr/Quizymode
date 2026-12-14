using System.Net;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Collections;
using Quizymode.Api.Features.Comments;
using Quizymode.Api.Features.Items.Update;
using Quizymode.Api.Features.Items.UpdateCategories;
using Quizymode.Api.Services;
using Quizymode.Api.Services.Taxonomy;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Shared.Options;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Collections;

/// <summary>#944: every refused write answers 400 with the failing fields and never repeats the matched term.</summary>
public sealed class BlockedContentHttpTests : ItemTestFixture, IAsyncLifetime
{
    private const string Bad = ModeratedItemFields.Bad;

    private JwtHttpTestHost _host = null!;
    private Item _published = null!;
    private Item _blocked = null!;
    private Collection _collection = null!;
    private Comment _comment = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddMemoryCache();
                services.AddScoped<IValidator<AddCollection.Request>, AddCollection.Validator>();
                services.AddScoped<IValidator<UpdateCollection.Request>, UpdateCollection.Validator>();
                services.AddScoped<IValidator<CollectionItems.AddRequest>, CollectionItems.AddRequestValidator>();
                services.AddScoped<IValidator<CollectionItems.BulkAddRequest>, CollectionItems.BulkAddRequestValidator>();
                services.AddScoped<IValidator<UpdateItem.Request>, UpdateItem.Validator>();
                services.AddScoped<IValidator<UpdateItemCategories.Request>, UpdateItemCategories.Validator>();
                services.AddScoped<IValidator<AddComment.Request>, AddComment.Validator>();
                services.AddScoped<IValidator<UpdateComment.Request>, UpdateComment.Validator>();
                services.Configure<QuotaSettings>(_ => { });
                services.AddSingleton<ISimHashService>(SimHashService);
                services.AddSingleton(TaxonomyRegistry);
                services.AddScoped<ITaxonomyItemCategoryResolver>(sp =>
                    new TaxonomyItemCategoryResolver(sp.GetRequiredService<ApplicationDbContext>(), TaxonomyRegistry));
                services.AddScoped<ICategoryResolver, CategoryResolver>();
            },
            app =>
            {
                new AddCollection.Endpoint().MapEndpoint(app);
                new UpdateCollection.Endpoint().MapEndpoint(app);
                new CollectionItems.Endpoint().MapEndpoint(app);
                new UpdateItem.Endpoint().MapEndpoint(app);
                new UpdateItemCategories.Endpoint().MapEndpoint(app);
                new AddComment.Endpoint().MapEndpoint(app);
                new UpdateComment.Endpoint().MapEndpoint(app);
            },
            useRateLimiting: true);

        // The row the host's upsert stand-in maps the token to.
        User owner = new() { Id = Guid.NewGuid(), Subject = "owner-sub", Email = "owner@example.com", Name = "owner" };
        DbContext.Users.Add(owner);
        await DbContext.SaveChangesAsync();
        string ownerId = owner.Id.ToString();
        await EnsureGeographyPublicWithNavAsync(ownerId);
        _published = await CreateItemWithCategoryAsync("geography", "Capital of France?", "Paris", ["Lyon"], "Because", false, ownerId);
        _blocked = await CreateItemWithCategoryAsync("geography", Bad, "Paris", ["Lyon"], "Because", true, ownerId);
        _collection = new() { Id = Guid.NewGuid(), Name = "Shared", CreatedBy = ownerId, CreatedAt = DateTime.UtcNow, IsPublic = true };
        _comment = new() { Id = Guid.NewGuid(), ItemId = _published.Id, Text = "Earlier", CreatedBy = ownerId, CreatedAt = DateTime.UtcNow };
        DbContext.Collections.Add(_collection);
        DbContext.Comments.Add(_comment);
        await DbContext.SaveChangesAsync();
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Theory]
    [InlineData("create collection", "name")]
    [InlineData("update collection", "description")]
    [InlineData("add item", "question")]
    [InlineData("bulk add", "question")]
    [InlineData("update item", "explanation")]
    [InlineData("update category", "category")]
    [InlineData("add comment", "text")]
    [InlineData("edit comment", "text")]
    public async Task BlockedWrite_Returns400WithFieldsAndWithoutTheTerm(string write, string field)
    {
        (HttpMethod method, string path, object body) = write switch
        {
            "create collection" => (HttpMethod.Post, "collections", (object)new { name = Bad, isPublic = true }),
            "update collection" => (HttpMethod.Put, $"collections/{_collection.Id}", new { description = Bad }),
            "add item" => (HttpMethod.Post, $"collections/{_collection.Id}/items", new { itemId = _blocked.Id }),
            "bulk add" => (HttpMethod.Post, $"collections/{_collection.Id}/items/bulk", new { itemIds = new[] { _blocked.Id } }),
            "update item" => (HttpMethod.Put, $"items/{_published.Id}", new
            {
                category = "geography",
                navigationKeyword1 = "capitals",
                navigationKeyword2 = "europe",
                question = _published.Question,
                correctAnswer = "Paris",
                incorrectAnswers = new[] { "Lyon" },
                explanation = Bad,
                isPrivate = false
            }),
            "update category" => (HttpMethod.Put, $"items/{_published.Id}/category", new { categoryName = Bad, isPrivate = true }),
            "add comment" => (HttpMethod.Post, "comments", new { itemId = _published.Id, text = Bad }),
            _ => (HttpMethod.Put, $"comments/{_comment.Id}", new { text = Bad })
        };
        StringContent content = new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        using HttpResponseMessage response = await _host.Client.SendAsync(
            JwtHttpTestHost.Request(method, path, _host.CreateToken("owner-sub", "owner@example.com"), content));
        string json = await response.Content.ReadAsStringAsync();

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest, json);
        json.Should().NotContainEquivalentOf(FakeTextModeration.BlockedTerm);
        using JsonDocument document = JsonDocument.Parse(json);
        document.RootElement.GetProperty("title").GetString().Should().Be("Content.Blocked");
        document.RootElement.GetProperty("detail").GetString().Should().StartWith("Blocked language found.");
        JsonElement entry = document.RootElement.GetProperty("blockedContent").EnumerateArray().Single();
        entry.GetProperty("field").GetString().Should().Be(field);
        entry.TryGetProperty("candidateId", out _).Should().BeFalse();
        if (write is "add item" or "bulk add")
        {
            entry.GetProperty("itemId").GetGuid().Should().Be(_blocked.Id);
        }
        else
        {
            entry.TryGetProperty("itemId", out _).Should().BeFalse();
        }

        (await DbContext.CollectionItems.CountAsync()).Should().Be(0);
        (await DbContext.Collections.CountAsync()).Should().Be(1);
        (await DbContext.Comments.AsNoTracking().SingleAsync()).Text.Should().Be("Earlier");
    }
}
