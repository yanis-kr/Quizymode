using System.IO.Compression;
using System.Xml;

namespace Quizymode.Api.Features.StudyGuideDocuments.Extraction;

/// <summary>
/// Streams every XML entry of an Office package and refuses nesting, element counts or XML sizes far beyond what a
/// real document has, before the Open XML SDK turns the parts into an in-memory tree. Binary entries are skipped.
/// Call after <see cref="StudyGuideZipScan"/> has bounded the inflated size.
/// </summary>
internal static class StudyGuideXmlScan
{
    internal const int MaxDepth = 256;
    internal const int MaxElements = 500_000;
    internal const long MaxXmlBytes = 32L * 1024 * 1024;

    internal static void EnsureWithinLimits(byte[] content, CancellationToken cancellationToken)
    {
        using MemoryStream zipStream = new(content, writable: false);
        using ZipArchive archive = new(zipStream, ZipArchiveMode.Read);
        XmlReaderSettings settings = new() { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
        int elements = 0;
        long xmlBytes = 0;
        foreach (ZipArchiveEntry entry in archive.Entries)
        {
            cancellationToken.ThrowIfCancellationRequested();
            using Stream stream = entry.Open();
            using XmlReader reader = XmlReader.Create(stream, settings);
            bool isXml = false;
            try
            {
                while (reader.Read())
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (reader.NodeType != XmlNodeType.Element)
                    {
                        continue;
                    }

                    if (!isXml)
                    {
                        isXml = true;
                        xmlBytes += entry.Length;
                    }

                    if (reader.Depth >= MaxDepth || ++elements > MaxElements || xmlBytes > MaxXmlBytes)
                    {
                        throw new InvalidDataException("The document structure is too large.");
                    }
                }
            }
            catch (XmlException)
            {
                // Not XML (an image or other binary part). The SDK cannot build a tree from it either.
            }
        }
    }
}
