using Harborline.UIAdapters.Blazor.Components.Forms;

namespace Harborline.UIAdapters.Blazor.Components.Layout;

/// <summary>
/// T-1317 G1 (ADR-0092 decision 4, DES-0052): the content a capture surface is bound to. <paramref name="Revision"/>
/// is the store's expected revision, carried byte-exactly as a canonical decimal Int64 string and never placed in
/// <paramref name="Values"/>.
/// </summary>
public sealed record CaptureDraft(string Identity, string? Revision, IReadOnlyDictionary<string, object?> Values);

/// <summary>What the surface reports after a local edit, on Discard, and with each submit or intent; <paramref name="Generation"/> is local and never compared with the revision.</summary>
public sealed record CaptureChange(string Identity, string? Revision, int Generation, IReadOnlyDictionary<string, object?> Values);

/// <summary>Refusals the host holds for one write, shown only while identity, revision and generation match the surface.</summary>
public sealed record CaptureValidation(string Identity, string? Revision, int Generation, SchemaFormValidationResult Result);

/// <summary>The host's explicit write outcome, with validation reasons when refused.</summary>
public sealed record CaptureSubmitOutcome(string Status, SchemaFormValidationResult? Reasons = null);

/// <summary>An intent action the surface hands to the host, with the draft it applies to.</summary>
public sealed record CaptureIntent(SchemaFormAction Action, CaptureChange Change);

/// <summary>How a replacement lands on an edited surface.</summary>
public enum CaptureBinding
{
    /// <summary>A record: local edits are kept and the replacement is not offered.</summary>
    Record,
    /// <summary>A definition: the replacement waits behind Keep edits or Discard edits.</summary>
    Definition,
}

/// <summary>The fixed text a capture surface shows.</summary>
public sealed record CaptureSurfaceStrings
{
    /// <summary>Shown while a replacement is held behind Keep or Discard.</summary>
    public string Held { get; init; } = "A newer revision arrived while you were editing.";
    /// <summary>Label of the button that keeps local edits.</summary>
    public string Keep { get; init; } = "Keep edits";
    /// <summary>Label of the button that takes the newer revision.</summary>
    public string Discard { get; init; } = "Discard edits";
    /// <summary>Shown when the host supplied a revision that is not canonical.</summary>
    public string RevisionRejected { get; init; } = "The host supplied a revision that is not canonical; it was not loaded.";
}

/// <summary>The revision grammar the capture surface accepts.</summary>
public static class CaptureRevision
{
    private const string MaxRevision = "9223372036854775807";

    /// <summary>Absent, or a canonical ASCII decimal Int64 string: no sign, no leading zero, at most Int64.MaxValue.</summary>
    public static bool IsCanonical(string? revision)
    {
        if (revision is null) return true;
        if (revision.Length == 0 || revision.Length > MaxRevision.Length || (revision.Length > 1 && revision[0] == '0')) return false;
        foreach (var character in revision) if (character is < '0' or > '9') return false;
        return revision.Length < MaxRevision.Length || string.CompareOrdinal(revision, MaxRevision) <= 0;
    }
}
