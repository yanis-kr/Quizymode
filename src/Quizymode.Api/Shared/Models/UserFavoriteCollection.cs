namespace Quizymode.Api.Shared.Models;

/// <summary>
/// #1016: one of a signed-in user's favorite collections (at most 10), kept separate from bookmarks.
/// A row whose collection turned private stays in place and is skipped on read; deleting the collection removes it.
/// </summary>
public sealed class UserFavoriteCollection
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public string UserId { get; set; } = string.Empty;

    public Guid CollectionId { get; set; }

    /// <summary>Order the user listed the collection in.</summary>
    public int SortOrder { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
