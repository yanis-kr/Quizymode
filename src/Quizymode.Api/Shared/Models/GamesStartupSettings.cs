namespace Quizymode.Api.Shared.Models;

/// <summary>
/// #1013: the admin-chosen public collection that first-time Games visitors play. A single row (<see cref="SingletonId"/>),
/// created on the first save. Deleting the collection sets <see cref="CollectionId"/> to null (FK ON DELETE SET NULL).
/// </summary>
public sealed class GamesStartupSettings
{
    public const int SingletonId = 1;

    public int Id { get; set; } = SingletonId;

    public Guid? CollectionId { get; set; }

    public DateTime UpdatedUtc { get; set; }
}
