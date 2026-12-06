namespace Quizymode.Api.Data;

/// <summary>
/// PostgreSQL built-in functions mapped for LINQ translation in <see cref="ApplicationDbContext"/>.
/// The bodies only run if a query is evaluated outside the database, which the mapping prevents.
/// </summary>
public static class PostgresFunctions
{
    /// <summary>PostgreSQL <c>md5(text)</c>: lowercase hexadecimal MD5 digest of the input (#996 seeded shuffle).</summary>
    public static string Md5(string input) =>
        throw new NotSupportedException($"{nameof(Md5)} is translated to SQL and cannot be called directly.");
}
