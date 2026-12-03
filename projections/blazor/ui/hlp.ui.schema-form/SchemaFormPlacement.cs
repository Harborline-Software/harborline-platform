using System.Collections;
using System.Text.RegularExpressions;

namespace Harborline.UIAdapters.Blazor.Components.Forms;

/// <summary>
/// Where each refusal of a validation result shows (T-1317 G3): at the deepest rendered field or
/// collection row whose path prefixes its JSON Pointer, otherwise in the summary or, for a
/// non-blocking note, in the notes region.
/// </summary>
internal sealed partial class SchemaFormPlacement
{
    public static SchemaFormPlacement Empty { get; } = new(new Dictionary<string, Entry>(StringComparer.Ordinal), [], []);

    private readonly IReadOnlyDictionary<string, Entry> byTarget;

    private SchemaFormPlacement(IReadOnlyDictionary<string, Entry> byTarget, IReadOnlyList<string> summary, IReadOnlyList<SchemaFormValidationError> unplacedNotes)
    {
        this.byTarget = byTarget;
        Summary = summary;
        UnplacedNotes = unplacedNotes;
    }

    public IReadOnlyList<string> Summary { get; }
    public IReadOnlyList<SchemaFormValidationError> UnplacedNotes { get; }

    public string? ErrorAt(IReadOnlyList<object> path) => byTarget.TryGetValue(PointerOf(path), out var entry) ? entry.Error : null;

    public IReadOnlyList<SchemaFormValidationError> NotesAt(IReadOnlyList<object> path) =>
        byTarget.TryGetValue(PointerOf(path), out var entry) ? entry.Notes : [];

    /// <summary>Absent or <c>error</c> blocks; <c>warn</c> and <c>info</c> do not; a severity outside the contract fails closed and blocks.</summary>
    public static bool IsBlocking(SchemaFormValidationError error) => error.Severity is not ("warn" or "info");

    public static SchemaFormValidationResult? Merge(SchemaFormValidationResult? left, SchemaFormValidationResult? right) =>
        right is null ? left : left is null ? right : new(left.IsValid && right.IsValid, [.. left.Errors, .. right.Errors]);

    public static string PointerOf(IReadOnlyList<object> path) => string.Concat(path.Select(segment => "/" + Convert.ToString(segment, System.Globalization.CultureInfo.InvariantCulture)!
        .Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal)));

    /// <summary>
    /// Blocking refusals show only while the result is invalid: the first per target inline and the
    /// rest, with unplaced ones, in the summary. Non-blocking notes always show.
    /// </summary>
    public static SchemaFormPlacement Place(IReadOnlyList<SchemaFormSection> sections, SchemaFormValidationResult? result, SchemaFormValueStore values)
    {
        // Nothing to place (no result, or a valid one with no notes): a keystroke pays nothing for placement.
        if (result is null || result.Errors.Count == 0 || result.IsValid && result.Errors.All(IsBlocking)) return Empty;
        var byTarget = new Dictionary<string, Entry>(StringComparer.Ordinal);
        var formLevel = new List<string>();
        var inline = new List<string>();
        var unplacedNotes = new List<SchemaFormValidationError>();
        foreach (var error in result.Errors)
        {
            var blocking = IsBlocking(error);
            if (blocking && result.IsValid) continue;
            var target = PlaceError(sections, error.JsonPointer, values);
            if (target is null)
            {
                if (blocking) formLevel.Add(error.Message);
                else unplacedNotes.Add(error);
                continue;
            }

            if (!byTarget.TryGetValue(target, out var entry)) byTarget[target] = entry = new();
            if (!blocking) entry.Notes.Add(error);
            else if (entry.Error is null)
            {
                entry.Error = error.Message;
                inline.Add(error.Message);
            }
            else formLevel.Add(error.Message);
        }

        return new(byTarget, formLevel.Count > 0 ? formLevel : inline, unplacedNotes);
    }

    private static string? PlaceError(IReadOnlyList<SchemaFormSection> sections, string pointer, SchemaFormValueStore values)
    {
        if (pointer.Length == 0 || pointer[0] != '/') return null;
        var tokens = pointer[1..].Split('/')
            .Select(token => token.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal)).ToArray();
        foreach (var section in sections)
        {
            IReadOnlyList<object>? placed = section.Items is { Count: > 0 } items
                ? PlaceTokens(items, tokens, [], values)
                : section.Fields.Any(field => field.Name == tokens[0] && ShowsNotes(field)) ? [tokens[0]] : null;
            if (placed is not null) return PointerOf(placed);
        }

        return null;
    }

    private static IReadOnlyList<object>? PlaceTokens(IReadOnlyList<SchemaFormItem> items, ReadOnlySpan<string> tokens, IReadOnlyList<object> path, SchemaFormValueStore values)
    {
        if (tokens.Length == 0) return null;
        var head = tokens[0];
        foreach (var item in items)
        {
            switch (item)
            {
                case SchemaFormFieldItem field when field.Field.Name == head:
                    return ShowsNotes(field.Field) ? [.. path, head] : null;
                case SchemaFormGroupItem group when group.Key == head:
                    return PlaceTokens(group.Items, tokens[1..], [.. path, head], values);
                case SchemaFormCollectionItem collection when collection.Key == head:
                    if (tokens.Length < 2 || !ArrayIndex().IsMatch(tokens[1])
                        || !int.TryParse(tokens[1], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var index)
                        || values.Get([.. path, head]) is not IList rows || index >= rows.Count)
                    {
                        return null;
                    }

                    IReadOnlyList<object> row = [.. path, head, index];
                    return PlaceTokens(collection.Items, tokens[2..], row, values) ?? row;
            }
        }

        return null;
    }

    /// <summary>A hidden, sensitive or unreadable field renders no labelled control, so it cannot carry a refusal.</summary>
    private static bool ShowsNotes(SchemaFormField field) =>
        field.IsReadable && !field.IsSensitive && !string.Equals(field.ControlHint ?? "text", "hidden", StringComparison.OrdinalIgnoreCase);

    /// <summary>Whether two placements show the same thing, so an unchanged one keeps its identity and fields do not re-render.</summary>
    public bool SameAs(SchemaFormPlacement other) =>
        Summary.SequenceEqual(other.Summary) && UnplacedNotes.SequenceEqual(other.UnplacedNotes)
        && byTarget.Count == other.byTarget.Count
        && byTarget.All(pair => other.byTarget.TryGetValue(pair.Key, out var entry)
            && entry.Error == pair.Value.Error && entry.Notes.SequenceEqual(pair.Value.Notes));

    [GeneratedRegex("^(0|[1-9][0-9]*)$")]
    private static partial Regex ArrayIndex();

    private sealed class Entry
    {
        public string? Error { get; set; }
        public List<SchemaFormValidationError> Notes { get; } = [];
    }
}
