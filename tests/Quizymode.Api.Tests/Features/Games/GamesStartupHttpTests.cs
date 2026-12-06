using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Admin;
using Quizymode.Api.Features.Games.GetStartup;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.Games;

/// <summary>#1013: admin GET/PUT admin/games-startup and anonymous GET games/startup with real JWT validation.</summary>
public sealed class GamesStartupHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services =>
            {
                services.AddMemoryCache();
                services.AddScoped<IValidator<AdminGamesStartup.UpdateRequest>, AdminGamesStartup.UpdateValidator>();
            },
            app =>
            {
                new AdminGamesStartup.Endpoint().MapEndpoint(app);
                new GetGamesStartup.Endpoint().MapEndpoint(app);
            });
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private string Admin() => _host.CreateToken("admin", "admin@example.com", ["Admins"]);

    private string Member() => _host.CreateToken("member", "member@example.com");

    private async Task<(HttpStatusCode Status, string Body)> SendAsync(HttpMethod method, string path, string? token, object? body = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, path, token);
        if (body is not null) request.Content = JsonContent.Create(body);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private async Task<Collection> AddCollectionAsync(string name, bool isPublic = true, int items = 0)
    {
        Collection collection = new() { Id = Guid.NewGuid(), Name = name, IsPublic = isPublic, CreatedBy = "owner" };
        await using ApplicationDbContext db = CreateDbContext();
        db.Collections.Add(collection);
        for (int index = 0; index < items; index++)
        {
            db.CollectionItems.Add(new CollectionItem { Id = Guid.NewGuid(), CollectionId = collection.Id, ItemId = Guid.NewGuid() });
        }

        await db.SaveChangesAsync();
        return collection;
    }

    private static JsonElement Json(string body) => JsonDocument.Parse(body).RootElement;

    [Fact]
    public async Task AdminEndpoints_Startup_Return401ForAnonymous_And403ForNonAdmin()
    {
        (await SendAsync(HttpMethod.Get, "/admin/games-startup", null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", null, new { collectionId = (Guid?)null })).Status
            .Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Get, "/admin/games-startup", Member())).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Member(), new { collectionId = (Guid?)null })).Status
            .Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task PublicStartup_ReturnsNull_WhenNothingIsSet()
    {
        (HttpStatusCode status, string body) = await SendAsync(HttpMethod.Get, "/games/startup", null);
        status.Should().Be(HttpStatusCode.OK);
        Json(body).ValueKind.Should().Be(JsonValueKind.Null);

        (HttpStatusCode adminStatus, string adminBody) = await SendAsync(HttpMethod.Get, "/admin/games-startup", Admin());
        adminStatus.Should().Be(HttpStatusCode.OK);
        Json(adminBody).GetProperty("collectionId").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task PutPublicCollection_Startup_Returns200_AndAnonymousGetReturnsIdAndName()
    {
        Collection collection = await AddCollectionAsync("Starter mix", items: 4);

        (HttpStatusCode status, string body) = await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = collection.Id });
        status.Should().Be(HttpStatusCode.OK);
        JsonElement saved = Json(body);
        saved.GetProperty("collectionId").GetGuid().Should().Be(collection.Id);
        saved.GetProperty("name").GetString().Should().Be("Starter mix");
        saved.GetProperty("itemCount").GetInt32().Should().Be(4);
        saved.GetProperty("isPublic").GetBoolean().Should().BeTrue();

        (HttpStatusCode publicStatus, string publicBody) = await SendAsync(HttpMethod.Get, "/games/startup", null);
        publicStatus.Should().Be(HttpStatusCode.OK);
        Json(publicBody).GetProperty("collectionId").GetGuid().Should().Be(collection.Id);
        Json(publicBody).GetProperty("name").GetString().Should().Be("Starter mix");
    }

    [Fact]
    public async Task PutPrivateMissingOrEmptyId_Startup_Returns400()
    {
        Collection privateCollection = await AddCollectionAsync("Private", isPublic: false);

        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = privateCollection.Id })).Status
            .Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = Guid.NewGuid() })).Status
            .Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = Guid.Empty })).Status
            .Should().Be(HttpStatusCode.BadRequest);

        await using ApplicationDbContext db = CreateDbContext();
        (await db.GamesStartupSettings.AnyAsync()).Should().BeFalse();
    }

    [Fact]
    public async Task PutNull_Startup_ClearsSetting_AndBustsPublicCache()
    {
        Collection collection = await AddCollectionAsync("Mix", items: 3);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = collection.Id })).Status
            .Should().Be(HttpStatusCode.OK);
        Json((await SendAsync(HttpMethod.Get, "/games/startup", null)).Body).ValueKind.Should().Be(JsonValueKind.Object);

        (HttpStatusCode status, string body) = await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = (Guid?)null });
        status.Should().Be(HttpStatusCode.OK);
        Json(body).GetProperty("collectionId").ValueKind.Should().Be(JsonValueKind.Null);
        Json((await SendAsync(HttpMethod.Get, "/games/startup", null)).Body).ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task SelectedCollectionTurnedPrivate_Startup_AdminSeesIsPublicFalse()
    {
        Collection collection = await AddCollectionAsync("Mix", items: 2);
        (await SendAsync(HttpMethod.Put, "/admin/games-startup", Admin(), new { collectionId = collection.Id })).Status
            .Should().Be(HttpStatusCode.OK);

        await using (ApplicationDbContext db = CreateDbContext())
        {
            Collection stored = await db.Collections.SingleAsync(c => c.Id == collection.Id);
            stored.IsPublic = false;
            await db.SaveChangesAsync();
        }

        JsonElement admin = Json((await SendAsync(HttpMethod.Get, "/admin/games-startup", Admin())).Body);
        admin.GetProperty("collectionId").GetGuid().Should().Be(collection.Id);
        admin.GetProperty("isPublic").GetBoolean().Should().BeFalse();
        admin.GetProperty("itemCount").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task PublicStartup_ReturnsNull_WhenSelectedCollectionIsNotPublic()
    {
        Collection collection = await AddCollectionAsync("Gone private", isPublic: false);
        await using (ApplicationDbContext db = CreateDbContext())
        {
            db.GamesStartupSettings.Add(new GamesStartupSettings { CollectionId = collection.Id, UpdatedUtc = DateTime.UtcNow });
            await db.SaveChangesAsync();
        }

        Json((await SendAsync(HttpMethod.Get, "/games/startup", null)).Body).ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task DeletingSelectedCollection_Startup_SetsCollectionIdToNull()
    {
        Collection collection = await AddCollectionAsync("To delete");
        await using (ApplicationDbContext db = CreateDbContext())
        {
            db.GamesStartupSettings.Add(new GamesStartupSettings { CollectionId = collection.Id, UpdatedUtc = DateTime.UtcNow });
            await db.SaveChangesAsync();
        }

        await using (ApplicationDbContext db = CreateDbContext())
        {
            // Only the collection is tracked, so the database FK (ON DELETE SET NULL) does the work.
            db.Collections.Remove(await db.Collections.SingleAsync(c => c.Id == collection.Id));
            await db.SaveChangesAsync();
        }

        await using ApplicationDbContext verify = CreateDbContext();
        GamesStartupSettings settings = await verify.GamesStartupSettings.SingleAsync();
        settings.CollectionId.Should().BeNull();
        JsonElement admin = Json((await SendAsync(HttpMethod.Get, "/admin/games-startup", Admin())).Body);
        admin.GetProperty("collectionId").ValueKind.Should().Be(JsonValueKind.Null);
    }
}
