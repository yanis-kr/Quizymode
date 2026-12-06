using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using FluentValidation;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Quizymode.Api.Data;
using Quizymode.Api.Features.Personalization;
using Quizymode.Api.Shared.Models;
using Quizymode.Api.Tests.TestFixtures;
using Xunit;

namespace Quizymode.Api.Tests.Features.LearningLoop;

/// <summary>#1016: GET/PUT users/me/favorite-collections status codes with real JWT validation.</summary>
public sealed class FavoriteCollectionsHttpTests : DatabaseTestFixture, IAsyncLifetime
{
    private JwtHttpTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await JwtHttpTestHost.StartAsync(
            CreateDbContext,
            services => services.AddScoped<IValidator<FavoriteCollections.UpdateFavoriteCollectionsRequest>, FavoriteCollections.UpdateValidator>(),
            app => new FavoriteCollections.Endpoint().MapEndpoint(app));
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<(HttpStatusCode Status, List<Guid>? Ids)> SendAsync(HttpMethod method, string? token, object? body = null)
    {
        using HttpRequestMessage request = JwtHttpTestHost.Request(method, "/users/me/favorite-collections", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        using HttpResponseMessage response = await _host.Client.SendAsync(request);
        if (response.StatusCode != HttpStatusCode.OK) return (response.StatusCode, null);
        FavoriteCollections.FavoriteCollectionsResponse? payload =
            await response.Content.ReadFromJsonAsync<FavoriteCollections.FavoriteCollectionsResponse>();
        return (response.StatusCode, payload!.CollectionIds);
    }

    private async Task<Collection> AddCollectionAsync(string name, bool isPublic = true, string createdBy = "owner")
    {
        Collection collection = new() { Id = Guid.NewGuid(), Name = name, IsPublic = isPublic, CreatedBy = createdBy };
        await using ApplicationDbContext db = CreateDbContext();
        db.Collections.Add(collection);
        await db.SaveChangesAsync();
        return collection;
    }

    private async Task SetPublicAsync(Guid id, bool isPublic)
    {
        await using ApplicationDbContext db = CreateDbContext();
        Collection collection = await db.Collections.SingleAsync(c => c.Id == id);
        collection.IsPublic = isPublic;
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task Anonymous_Gets401_OnGetAndPut()
    {
        (await SendAsync(HttpMethod.Get, null)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await SendAsync(HttpMethod.Put, null, new { collectionIds = Array.Empty<Guid>() })).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Put_Returns400ForInvalidLists_200ForValid_AndGetReturnsSavedOrderPerUser()
    {
        string member = _host.CreateToken("member", "member@example.com");
        string other = _host.CreateToken("other", "other@example.com");
        (await SendAsync(HttpMethod.Get, member)).Ids.Should().BeEmpty();
        string memberId = (await CreateDbContext().Users.SingleAsync(u => u.Subject == "member")).Id.ToString();

        Collection a = await AddCollectionAsync("A");
        Collection b = await AddCollectionAsync("B");
        Collection ownPrivate = await AddCollectionAsync("Own", isPublic: false, createdBy: memberId);
        Collection foreignPrivate = await AddCollectionAsync("Foreign", isPublic: false, createdBy: "someone-else");
        Guid[] eleven = Enumerable.Range(0, 11).Select(_ => Guid.NewGuid()).ToArray();

        (await SendAsync(HttpMethod.Put, member, new { collectionIds = eleven })).Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Put, member, new { collectionIds = new[] { a.Id, a.Id } })).Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Put, member, new { collectionIds = new[] { Guid.NewGuid() } })).Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Put, member, new { collectionIds = new[] { foreignPrivate.Id } })).Status.Should().Be(HttpStatusCode.BadRequest);

        (HttpStatusCode status, List<Guid>? saved) = await SendAsync(HttpMethod.Put, member, new { collectionIds = new[] { b.Id, ownPrivate.Id, a.Id } });
        status.Should().Be(HttpStatusCode.OK);
        saved.Should().Equal(b.Id, ownPrivate.Id, a.Id);
        (await SendAsync(HttpMethod.Get, member)).Ids.Should().Equal(b.Id, ownPrivate.Id, a.Id);
        (await SendAsync(HttpMethod.Get, other)).Ids.Should().BeEmpty("one user cannot read another user's list");
    }

    [Fact]
    public async Task Get_OmitsDeletedOrPrivateCollections_AndReturnsThemWhenVisibleAgain()
    {
        string member = _host.CreateToken("member", "member@example.com");
        Collection a = await AddCollectionAsync("A");
        Collection b = await AddCollectionAsync("B");
        Collection c = await AddCollectionAsync("C");
        (await SendAsync(HttpMethod.Put, member, new { collectionIds = new[] { a.Id, b.Id, c.Id } })).Status.Should().Be(HttpStatusCode.OK);

        await SetPublicAsync(b.Id, false);
        (await SendAsync(HttpMethod.Get, member)).Ids.Should().Equal(a.Id, c.Id);
        await SetPublicAsync(b.Id, true);
        (await SendAsync(HttpMethod.Get, member)).Ids.Should().Equal(a.Id, b.Id, c.Id);

        await using (ApplicationDbContext db = CreateDbContext())
        {
            db.Collections.Remove(await db.Collections.SingleAsync(x => x.Id == c.Id));
            await db.SaveChangesAsync();
        }
        (await SendAsync(HttpMethod.Get, member)).Ids.Should().Equal(a.Id, b.Id);
    }
}
