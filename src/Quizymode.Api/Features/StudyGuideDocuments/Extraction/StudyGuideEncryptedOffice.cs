using System.Buffers.Binary;
using System.Text;

namespace Quizymode.Api.Features.StudyGuideDocuments.Extraction;

/// <summary>Recognizes the directory of an encrypted Open XML compound file without opening its streams.</summary>
internal static class StudyGuideEncryptedOffice
{
    private const int HeaderSize = 512;
    private const int EntrySize = 128;
    private const int HeaderFatSlots = 109;
    private const int NoStream = -1;
    private const int EndOfChain = -2;

    internal static bool IsEncryptedPackage(byte[] content, CancellationToken cancellationToken)
    {
        ReadOnlySpan<byte> header = content;
        if (header.Length < HeaderSize || BinaryPrimitives.ReadUInt64LittleEndian(header) != 0xe11ab1a1e011cfd0UL
            || BinaryPrimitives.ReadUInt16LittleEndian(header[28..]) != 0xfffe)
        {
            return false;
        }

        int version = BinaryPrimitives.ReadUInt16LittleEndian(header[26..]);
        int shift = BinaryPrimitives.ReadUInt16LittleEndian(header[30..]);
        int sectorSize = (version, shift) switch { (3, 9) => 512, (4, 12) => 4096, _ => 0 };
        if (sectorSize == 0 || content.Length < sectorSize * 2 || content.Length % sectorSize != 0)
        {
            return false;
        }

        int sectorCount = content.Length / sectorSize - 1;
        int entriesPerSector = sectorSize / sizeof(int);
        int fatCount = ReadInt(header, 44);
        if (fatCount <= 0 || fatCount > sectorCount || fatCount < (sectorCount + entriesPerSector - 1) / entriesPerSector)
        {
            return false;
        }

        int[] fat = new int[fatCount];
        int copied = Math.Min(fatCount, HeaderFatSlots);
        for (int i = 0; i < copied; i++)
        {
            fat[i] = ReadInt(header, 76 + i * sizeof(int));
        }

        int extension = ReadInt(header, 68);
        int extensionCount = ReadInt(header, 72);
        for (int i = 0; copied < fatCount && i < extensionCount && i < sectorCount; i++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if ((uint)extension >= (uint)sectorCount) return false;
            ReadOnlySpan<byte> difat = Sector(content, extension, sectorSize);
            for (int j = 0; j < entriesPerSector - 1 && copied < fatCount; j++)
            {
                fat[copied++] = ReadInt(difat, j * sizeof(int));
            }
            extension = ReadInt(difat, sectorSize - sizeof(int));
        }
        if (copied != fatCount) return false;

        List<int> directory = [];
        HashSet<int> seenSectors = [];
        for (int id = ReadInt(header, 48); id != EndOfChain;)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if ((uint)id >= (uint)sectorCount || !seenSectors.Add(id)) return false;
            directory.Add(id);
            int table = fat[id / entriesPerSector];
            if ((uint)table >= (uint)sectorCount) return false;
            id = ReadInt(Sector(content, table, sectorSize), id % entriesPerSector * sizeof(int));
        }
        if (directory.Count == 0) return false;

        ReadOnlySpan<byte> root = Sector(content, directory[0], sectorSize);
        if (root[66] != 5) return false;

        int entriesPerDirectorySector = sectorSize / EntrySize;
        int directoryEntries = directory.Count * entriesPerDirectorySector;
        Stack<int> pending = new();
        HashSet<int> visited = [];
        pending.Push(ReadInt(root, 76));
        bool hasInfo = false;
        bool hasPackage = false;
        while (pending.TryPop(out int id))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (id == NoStream) continue;
            if (id <= 0 || id >= directoryEntries || !visited.Add(id)) return false;
            ReadOnlySpan<byte> entry = Sector(content, directory[id / entriesPerDirectorySector], sectorSize)
                .Slice(id % entriesPerDirectorySector * EntrySize, EntrySize);
            if (entry[66] is not (1 or 2)) return false;
            pending.Push(ReadInt(entry, 68));
            pending.Push(ReadInt(entry, 72));

            int nameBytes = BinaryPrimitives.ReadUInt16LittleEndian(entry[64..]);
            if (nameBytes is < 2 or > 64 || nameBytes % 2 != 0 || entry[nameBytes - 2] != 0 || entry[nameBytes - 1] != 0)
            {
                return false;
            }
            if (entry[66] != 2) continue;

            long size = version == 3 ? BinaryPrimitives.ReadUInt32LittleEndian(entry[120..]) : BinaryPrimitives.ReadInt64LittleEndian(entry[120..]);
            if (size <= 8 || size > content.Length) continue;
            string name = Encoding.Unicode.GetString(entry[..(nameBytes - 2)]);
            hasInfo |= name.Equals("EncryptionInfo", StringComparison.OrdinalIgnoreCase);
            hasPackage |= name.Equals("EncryptedPackage", StringComparison.OrdinalIgnoreCase);
        }

        return hasInfo && hasPackage;
    }

    private static ReadOnlySpan<byte> Sector(byte[] content, int id, int size) => content.AsSpan((id + 1) * size, size);

    private static int ReadInt(ReadOnlySpan<byte> bytes, int offset) => BinaryPrimitives.ReadInt32LittleEndian(bytes[offset..]);
}
