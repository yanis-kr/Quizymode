namespace Quizymode.Api.Features.Starter;

/// <summary>Allowed values of the seed-managed <c>starterWorld</c> item field (#462). Checked by seed sync.</summary>
public static class StarterWorlds
{
    public const int MaxWorldLength = 24;
    public const int MaxWowLineLength = 140;

    public static readonly IReadOnlyList<string> All =
    [
        "flags", "genai", "space", "animals", "food", "time", "body", "places"
    ];

    public static bool IsValid(string? world) =>
        world is not null && All.Contains(world, StringComparer.Ordinal);
}
