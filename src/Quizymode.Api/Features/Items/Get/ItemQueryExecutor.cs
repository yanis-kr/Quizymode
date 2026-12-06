using Microsoft.EntityFrameworkCore;
using Quizymode.Api.Data;
using Quizymode.Api.Shared.Models;

namespace Quizymode.Api.Features.Items.Get;

internal sealed class ItemQueryExecutor
{
    private readonly ApplicationDbContext _db;
    private readonly CancellationToken _cancellationToken;

    public ItemQueryExecutor(
        ApplicationDbContext db,
        CancellationToken cancellationToken)
    {
        _db = db;
        _cancellationToken = cancellationToken;
    }

    public async Task<(int TotalCount, List<Item> Items)> ExecuteQueryAsync(
        IQueryable<Item> query,
        GetItems.QueryRequest request)
    {
        bool isRandom = request.IsRandom == true;
        // isRandom wins over a seed (#996).
        string? shuffleSeed = isRandom ? null : request.ShuffleSeed;

        // md5 and COLLATE "C" are PostgreSQL-only; other providers (tests) use the same key in memory.
        if (shuffleSeed is not null && !_db.Database.IsNpgsql())
        {
            return await ExecuteQueryInMemoryAsync(query, request, isRandom, shuffleSeed);
        }

        try
        {
            int totalCount = await query.CountAsync(_cancellationToken);

            List<Item> items;
            if (isRandom)
            {
                items = await ExecuteRandomQueryAsync(query, request);
            }
            else if (shuffleSeed is not null)
            {
                items = await ExecuteSeededQueryAsync(query, request, shuffleSeed);
            }
            else
            {
                items = await ExecutePagedQueryAsync(query, request);
            }

            return (totalCount, items);
        }
        catch (Exception ex) when ((ex is NotSupportedException || ex is InvalidOperationException) && !string.IsNullOrEmpty(request.Category))
        {
            return await ExecuteQueryInMemoryAsync(query, request, isRandom, shuffleSeed);
        }
    }

    private async Task<List<Item>> ExecuteRandomQueryAsync(
        IQueryable<Item> query,
        GetItems.QueryRequest request)
    {
        // Pick the random ids in the database, then load only those rows with their keywords;
        // loading the whole scope first took ~5 s for the unscoped pool in production.
        List<Guid> ids = await query
            .AsNoTracking()
            .OrderBy(_ => EF.Functions.Random())
            .Select(i => i.Id)
            .Take(request.PageSize)
            .ToListAsync(_cancellationToken);

        return await LoadInOrderAsync(ids);
    }

    private async Task<List<Item>> ExecuteSeededQueryAsync(
        IQueryable<Item> query,
        GetItems.QueryRequest request,
        string shuffleSeed)
    {
        // A seeded shuffle of the whole filtered set (#996): order the ids by md5(seed || Id::text) byte-wise, page them,
        // then load only those rows with their keywords, like the random path.
        List<Guid> ids = await query
            .AsNoTracking()
            .OrderBy(i => EF.Functions.Collate(PostgresFunctions.Md5(shuffleSeed + i.Id.ToString()), "C"))
            .ThenBy(i => i.Id)
            .Select(i => i.Id)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .ToListAsync(_cancellationToken);

        return await LoadInOrderAsync(ids);
    }

    private async Task<List<Item>> LoadInOrderAsync(List<Guid> ids)
    {
        List<Item> items = await _db.Items
            .AsNoTracking()
            .Where(i => ids.Contains(i.Id))
            .Include(i => i.ItemKeywords)
                .ThenInclude(ik => ik.Keyword)
            .Include(i => i.Category)
            .AsSplitQuery()
            .ToListAsync(_cancellationToken);

        Dictionary<Guid, int> order = ids.Select((id, index) => (id, index)).ToDictionary(x => x.id, x => x.index);
        return items.OrderBy(i => order[i.Id]).ToList();
    }

    private async Task<List<Item>> ExecutePagedQueryAsync(
        IQueryable<Item> query,
        GetItems.QueryRequest request)
    {
        return await query
            .AsNoTracking()
            .Include(i => i.ItemKeywords)
                .ThenInclude(ik => ik.Keyword)
            .Include(i => i.Category)
            // Deterministic paging: creation order with an Id tiebreaker (#490).
            .OrderBy(i => i.CreatedAt)
            .ThenBy(i => i.Id)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .ToListAsync(_cancellationToken);
    }

    private async Task<(int TotalCount, List<Item> Items)> ExecuteQueryInMemoryAsync(
        IQueryable<Item> query,
        GetItems.QueryRequest request,
        bool isRandom,
        string? shuffleSeed)
    {
        List<Item> allItems = await query
            .AsNoTracking()
            .Include(i => i.ItemKeywords)
                .ThenInclude(ik => ik.Keyword)
            .Include(i => i.Category)
            .ToListAsync(_cancellationToken);

        int totalCount = allItems.Count;

        List<Item> items;
        if (isRandom)
        {
            Random random = new Random();
            items = allItems
                .OrderBy(_ => random.Next())
                .Take(request.PageSize)
                .ToList();
        }
        else
        {
            // The same orders as the SQL paths: a seeded shuffle (#996) or creation order with an Id tiebreaker (#490).
            IOrderedEnumerable<Item> ordered = shuffleSeed is not null
                ? allItems.OrderBy(i => ShuffleSeed.SortKey(shuffleSeed, i.Id), StringComparer.Ordinal).ThenBy(i => i.Id)
                : allItems.OrderBy(i => i.CreatedAt).ThenBy(i => i.Id);
            items = ordered
                .Skip((request.Page - 1) * request.PageSize)
                .Take(request.PageSize)
                .ToList();
        }

        return (totalCount, items);
    }
}
