using System.Buffers.Binary;
using System.Buffers.Text;
using System.Globalization;

namespace Quizymode.Api.Features.Starter;

/// <summary>
/// #1109: the compact id history of GET /daily-questions. An id is reduced to the last 8 hex digits of its canonical
/// form (4 bytes, big-endian); a list is those suffixes, oldest first, as unpadded Base64URL.
/// </summary>
internal static class DailyQuestionHistory
{
    /// <summary>The most ids one list can carry.</summary>
    public const int MaxIds = 200;

    /// <summary>Characters of an unpadded Base64URL list of <see cref="MaxIds"/> suffixes: ceil(800 * 4 / 3).</summary>
    public const int MaxChars = 1067;

    public static uint SuffixOf(Guid id) =>
        uint.Parse(id.ToString("N")[24..], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);

    public static string Encode(IEnumerable<Guid> ids)
    {
        List<uint> suffixes = ids.Select(SuffixOf).ToList();
        byte[] bytes = new byte[suffixes.Count * 4];
        for (int index = 0; index < suffixes.Count; index++)
        {
            BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(index * 4), suffixes[index]);
        }

        return Base64Url.EncodeToString(bytes);
    }

    /// <summary>
    /// The suffixes of a list, oldest first, at most the newest <see cref="MaxIds"/>. A malformed value (a character
    /// outside the Base64URL alphabet, padding or whitespace included, or a decoded length not divisible by 4) is an
    /// empty list, never an error.
    /// </summary>
    public static List<uint> Parse(string? value)
    {
        if (string.IsNullOrEmpty(value) || !value.All(IsAlphabet))
        {
            return [];
        }

        byte[] bytes;
        try
        {
            bytes = Base64Url.DecodeFromChars(value);
        }
        catch (FormatException)
        {
            return [];
        }

        if (bytes.Length % 4 != 0)
        {
            return [];
        }

        List<uint> suffixes = [];
        for (int offset = 0; offset < bytes.Length; offset += 4)
        {
            suffixes.Add(BinaryPrimitives.ReadUInt32BigEndian(bytes.AsSpan(offset, 4)));
        }

        return suffixes.TakeLast(MaxIds).ToList();
    }

    private static bool IsAlphabet(char c) => char.IsAsciiLetterOrDigit(c) || c is '-' or '_';
}
