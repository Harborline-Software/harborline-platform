namespace Harborline.UIAdapters.Blazor.Components.Forms;

/// <summary>The host's create verdict and localized names for a reference target kind.</summary>
public sealed record RecordCreateCapability(string TargetKind, string DisplayName, string IndefiniteName, bool CanCreate);

/// <summary>A request to open the target's form; it does not select or save a value.</summary>
public sealed record RecordCreateRequest(string FieldName, string TargetKind, string Text);

/// <summary>How the host's target form ended (ADR-0176 decisions 7 and 8).</summary>
public enum RecordCreateStatus
{
    /// <summary>The target was saved; the form selects it.</summary>
    Created,
    /// <summary>The person left the target form; nothing is selected.</summary>
    Cancelled,
    /// <summary>The target was not saved; nothing is selected.</summary>
    Failed,
}

/// <summary>The host's outcome for a <see cref="RecordCreateRequest"/>: a created target's id and display text, or none.</summary>
public sealed record RecordCreateOutcome
{
    private RecordCreateOutcome(RecordCreateStatus status, string? id, string? displayText)
        => (Status, Id, DisplayText) = (status, id, displayText);
    /// <summary>How the target form ended.</summary>
    public RecordCreateStatus Status { get; }
    /// <summary>The created target's id, when <see cref="Status"/> is Created.</summary>
    public string? Id { get; }
    /// <summary>The created target's display text, when <see cref="Status"/> is Created.</summary>
    public string? DisplayText { get; }
    /// <summary>The target was saved with this id and display text.</summary>
    public static RecordCreateOutcome Created(string id, string displayText) => new(RecordCreateStatus.Created, id, displayText);
    /// <summary>The person cancelled the target form.</summary>
    public static RecordCreateOutcome Cancelled { get; } = new(RecordCreateStatus.Cancelled, null, null);
    /// <summary>The target was not saved.</summary>
    public static RecordCreateOutcome Failed { get; } = new(RecordCreateStatus.Failed, null, null);
}

/// <summary>A target created from a field, kept so the field shows it before the host lists it.</summary>
internal enum CreatedTargetSaveStatus { Unsubmitted, Failed, Saved }

internal sealed record CreatedRecordTarget(
    string Id, string DisplayText, string KindName, IReadOnlyList<object> InstancePath, CreatedTargetSaveStatus SaveStatus);
