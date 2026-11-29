using System.Text.Json;
using System.Text.Json.Serialization;

namespace Quizymode.Api.Features.Feedback;

/// <summary>
/// Reads a JSON string and treats every other JSON value (number, boolean, object, array) as missing, so a field that
/// only some requests use cannot fail the binding of the requests that ignore it.
/// </summary>
internal sealed class LenientStringJsonConverter : JsonConverter<string?>
{
    public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.String)
        {
            return reader.GetString();
        }

        // Consumes a whole object or array; a number or boolean is a single token and is already consumed.
        reader.Skip();
        return null;
    }

    public override void Write(Utf8JsonWriter writer, string? value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value);
}
