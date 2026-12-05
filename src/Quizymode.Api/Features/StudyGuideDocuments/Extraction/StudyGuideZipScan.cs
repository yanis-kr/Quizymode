using System.Buffers.Binary;
using System.IO.Compression;

namespace Quizymode.Api.Features.StudyGuideDocuments.Extraction;

/// <summary>
/// Reads the compressed entry streams directly so the preflight counts actual output independently of declared
/// uncompressed lengths. ZIP64 metadata is supported within the existing upload and entry-count limits.
/// </summary>
internal static class StudyGuideZipScan
{
    private const int BufferBytes = 81_920;

    internal static long CountInflatedBytes(byte[] content, int entryCount, long limit, CancellationToken cancellationToken)
    {
        int directory = FindDirectory(content, entryCount);
        int position = directory;
        byte[] buffer = new byte[BufferBytes];
        long total = 0;
        for (int index = 0; index < entryCount; index++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            RequireHeader(content, position, 46, 0x02014b50);
            ushort flags = UInt16(content, position + 8);
            ushort method = UInt16(content, position + 10);
            long compressed = UInt32(content, position + 20);
            long uncompressed = UInt32(content, position + 24);
            long localOffset = UInt32(content, position + 42);
            int nameLength = UInt16(content, position + 28);
            int extraLength = UInt16(content, position + 30);
            int commentLength = UInt16(content, position + 32);
            ushort disk = UInt16(content, position + 34);
            int extraStart = checked(position + 46 + nameLength);
            RequireRange(content, extraStart, extraLength + commentLength);
            ReadZip64Entry(content, extraStart, extraLength, ref uncompressed, ref compressed, ref localOffset, disk);
            position = checked(extraStart + extraLength + commentLength);

            int local = checked((int)localOffset);
            RequireHeader(content, local, 30, 0x04034b50);
            if ((flags & 0x41) != 0 || (UInt16(content, local + 6) & 0x41) != 0 || UInt16(content, local + 8) != method)
            {
                throw new InvalidDataException("Unsupported ZIP entry.");
            }

            int dataStart = checked(local + 30 + UInt16(content, local + 26) + UInt16(content, local + 28));
            int dataLength = checked((int)compressed);
            RequireRange(content, dataStart, dataLength);
            if (dataStart > directory || dataLength > directory - dataStart)
            {
                throw new InvalidDataException("Invalid ZIP entry range.");
            }

            using MemoryStream compressedStream = new(content, dataStart, dataLength, writable: false);
            using Stream input = method switch
            {
                0 => compressedStream,
                8 => new DeflateStream(compressedStream, CompressionMode.Decompress),
                _ => throw new InvalidDataException("Unsupported ZIP compression.")
            };
            long entryBytes = 0;
            while (true)
            {
                cancellationToken.ThrowIfCancellationRequested();
                int readLimit = (int)Math.Min(buffer.Length, Math.Max(1, limit - total + 1));
                int read = input.Read(buffer, 0, readLimit);
                if (read == 0)
                {
                    break;
                }

                total += read;
                entryBytes += read;
                if (total > limit)
                {
                    return total;
                }
            }

            if (entryBytes != uncompressed)
            {
                throw new InvalidDataException("Invalid ZIP entry length.");
            }
        }

        return total;
    }

    private static int FindDirectory(byte[] content, int entryCount)
    {
        int last = content.Length - 22;
        for (int end = last; end >= Math.Max(0, last - ushort.MaxValue); end--)
        {
            if (UInt32(content, end) != 0x06054b50)
            {
                continue;
            }

            // Use the same final directory record as ZipArchive. Reject an inconsistent record rather than
            // searching for another directory that the Office parser would not use.
            if (end + 22 + UInt16(content, end + 20) != content.Length)
            {
                throw new InvalidDataException("Invalid ZIP directory record.");
            }

            if (UInt16(content, end + 4) != 0 || UInt16(content, end + 6) != 0)
            {
                throw new InvalidDataException("Multi-disk ZIP is unsupported.");
            }

            ushort directoryEntries = UInt16(content, end + 10);
            uint offset = UInt32(content, end + 16);
            if (offset != uint.MaxValue && directoryEntries != ushort.MaxValue)
            {
                if (directoryEntries != entryCount || UInt16(content, end + 8) != entryCount)
                {
                    throw new InvalidDataException("Invalid ZIP directory entry count.");
                }

                return checked((int)offset);
            }

            RequireHeader(content, end - 20, 20, 0x07064b50);
            int zip64 = checked((int)UInt64(content, end - 12));
            RequireHeader(content, zip64, 56, 0x06064b50);
            if (UInt32(content, zip64 + 16) != 0 || UInt32(content, zip64 + 20) != 0)
            {
                throw new InvalidDataException("Multi-disk ZIP is unsupported.");
            }

            if (UInt64(content, zip64 + 24) != (ulong)entryCount || UInt64(content, zip64 + 32) != (ulong)entryCount)
            {
                throw new InvalidDataException("Invalid ZIP64 directory entry count.");
            }

            return checked((int)UInt64(content, zip64 + 48));
        }

        throw new InvalidDataException("Missing ZIP directory.");
    }

    private static void ReadZip64Entry(byte[] content, int start, int length, ref long uncompressed, ref long compressed, ref long offset, ushort disk)
    {
        if (disk != 0 && disk != ushort.MaxValue)
        {
            throw new InvalidDataException("Multi-disk ZIP is unsupported.");
        }

        if (uncompressed != uint.MaxValue && compressed != uint.MaxValue && offset != uint.MaxValue && disk == 0)
        {
            return;
        }

        int end = start + length;
        for (int field = start; field + 4 <= end;)
        {
            int size = UInt16(content, field + 2);
            int data = field + 4;
            if (size > end - data)
            {
                throw new InvalidDataException("Invalid ZIP extra field.");
            }

            if (UInt16(content, field) == 1)
            {
                int values = (uncompressed == uint.MaxValue ? 1 : 0) + (compressed == uint.MaxValue ? 1 : 0) + (offset == uint.MaxValue ? 1 : 0);
                if (size != values * sizeof(ulong) + (disk == ushort.MaxValue ? sizeof(uint) : 0))
                {
                    throw new InvalidDataException("Invalid ZIP64 entry metadata length.");
                }

                int remaining = size;
                uncompressed = ReadZip64Value(content, ref data, ref remaining, uncompressed);
                compressed = ReadZip64Value(content, ref data, ref remaining, compressed);
                offset = ReadZip64Value(content, ref data, ref remaining, offset);
                if (disk == ushort.MaxValue && UInt32(content, data) != 0)
                {
                    throw new InvalidDataException("Multi-disk ZIP is unsupported.");
                }
                return;
            }

            field = data + size;
        }

        throw new InvalidDataException("Missing ZIP64 entry metadata.");
    }

    private static long ReadZip64Value(byte[] content, ref int position, ref int remaining, long value)
    {
        if (value != uint.MaxValue)
        {
            return value;
        }

        if (remaining < 8)
        {
            throw new InvalidDataException("Incomplete ZIP64 entry metadata.");
        }

        long result = checked((long)UInt64(content, position));
        position += 8;
        remaining -= 8;
        return result;
    }

    private static void RequireHeader(byte[] content, int offset, int length, uint signature)
    {
        RequireRange(content, offset, length);
        if (UInt32(content, offset) != signature)
        {
            throw new InvalidDataException("Invalid ZIP header.");
        }
    }

    private static void RequireRange(byte[] content, int offset, int length)
    {
        if (offset < 0 || length < 0 || offset > content.Length - length)
        {
            throw new InvalidDataException("Invalid ZIP range.");
        }
    }

    private static ushort UInt16(byte[] content, int offset) => BinaryPrimitives.ReadUInt16LittleEndian(content.AsSpan(offset, 2));
    private static uint UInt32(byte[] content, int offset) => BinaryPrimitives.ReadUInt32LittleEndian(content.AsSpan(offset, 4));
    private static ulong UInt64(byte[] content, int offset) => BinaryPrimitives.ReadUInt64LittleEndian(content.AsSpan(offset, 8));
}
