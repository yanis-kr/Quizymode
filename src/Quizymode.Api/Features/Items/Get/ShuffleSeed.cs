using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Quizymode.Api.Features.Items.Get;

/// <summary>
/// The optional <c>shuffleSeed</c> of GET /items (#996): a seed reproduces one shuffled order of the whole
/// filtered set, so paging and shared links stay stable. The sort key is <c>md5(seed || Id::text)</c>,
/// compared byte-wise (<c>COLLATE "C"</c>), with the Id as tiebreaker.
/// </summary>
internal static partial class ShuffleSeed
{
    public const string Pattern = "^[A-Za-z0-9]{6,32}$";

    [GeneratedRegex(Pattern, RegexOptions.CultureInvariant)]
    private static partial Regex SeedRegex();

    public static bool IsValid(string seed) => SeedRegex().IsMatch(seed);

    /// <summary>The in-memory equivalent of the SQL key: lowercase hex MD5 of seed + the hyphenated lowercase Id.</summary>
    public static string SortKey(string seed, Guid id) =>
        Convert.ToHexStringLower(MD5.HashData(Encoding.UTF8.GetBytes(seed + id.ToString("D"))));
}
