namespace Quizymode.Api.Shared.Models;

/// <summary>
/// #1083: the collection that supplies one question position of the starter quiz. A collection holds at most one slot
/// and cannot be deleted while it does (FK ON DELETE RESTRICT).
/// </summary>
public sealed class StarterSlot
{
    public const int Count = 5;

    public int Slot { get; set; }

    public Guid CollectionId { get; set; }

    public DateTime UpdatedUtc { get; set; }
}
