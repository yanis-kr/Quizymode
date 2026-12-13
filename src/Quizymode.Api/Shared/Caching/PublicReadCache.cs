using Microsoft.Extensions.Caching.Memory;

namespace Quizymode.Api.Shared.Caching;

/// <summary>
/// #1005: per-process cache of the near-static public reads (anonymous GET /categories without search, anonymous
/// GET /taxonomy, GET /featured, GET /home/recently-added). Entries expire <see cref="Ttl"/> after they are written; admin category and featured
/// writes, the Games startup change and a seed-sync apply drop them at once. Only successful responses are stored, and
/// a cached response is shared by every caller, so callers must not mutate it.
/// </summary>
internal static class PublicReadCache
{
    internal const string CategoriesAnon = "public-read:categories:anon";
    internal const string TaxonomyAnon = "public-read:taxonomy:anon";
    internal const string Featured = "public-read:featured";
    internal const string RecentlyAdded = "public-read:recently-added";

    internal static readonly TimeSpan Ttl = TimeSpan.FromSeconds(60);

    internal static bool TryGet<T>(IMemoryCache cache, string key, out T value) where T : class
    {
        if (cache.TryGetValue(key, out T? cached) && cached is not null)
        {
            value = cached;
            return true;
        }

        value = null!;
        return false;
    }

    internal static void Set<T>(IMemoryCache cache, string key, T value) where T : class =>
        cache.Set(key, value, Ttl);

    internal static void InvalidateAll(IMemoryCache cache)
    {
        cache.Remove(CategoriesAnon);
        cache.Remove(TaxonomyAnon);
        cache.Remove(Featured);
        cache.Remove(RecentlyAdded);
    }
}
