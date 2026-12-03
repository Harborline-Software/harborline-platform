using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Contracts.Forms;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.Forms.Engine;
using Harborline.Foundation.Forms.Models;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>
/// One definition kind's draft write: its admission and its store, under an expected revision. The kind refuses
/// with <see cref="DefinitionRefusalException"/>; a stale expected revision is a refusal like any other.
/// </summary>
public interface IDefinitionDraftStore
{
    /// <summary>The definition kind this store admits, for example <c>booking.resource</c>.</summary>
    string Kind { get; }

    /// <summary>Admits and stores the draft body under the expected revision and returns the new revision.</summary>
    ValueTask<string> WriteDraftAsync(string id, string? expectedRevision, JsonElement body, CancellationToken cancellationToken = default);
}

/// <summary>
/// A capture surface's draft write: the kind and id, the expected revision as the surface carried it (a canonical
/// decimal Int64 string, or absent for a new draft), the form the candidate was captured with, and the candidate.
/// </summary>
public sealed record DefinitionDraftWriteRequest(string Kind, string Id, string? ExpectedRevision, FormDefinitionId Form, JsonDocument Candidate);

/// <summary>The write's outcome: refusals as a ValidationResult, and the new revision when the draft was stored.</summary>
public sealed record DefinitionDraftWriteResult(ValidationResult Validation, string? Revision);

/// <summary>Refusal codes the draft write raises before the kind is asked.</summary>
public static class DefinitionDraftWriteCodes
{
    /// <summary>No store admits the requested kind.</summary>
    public const string KindUnknown = "definition.draft.kind_unknown";

    /// <summary>The expected revision is present but not a canonical decimal Int64 string.</summary>
    public const string RevisionNotCanonical = "definition.draft.revision_not_canonical";
}

/// <summary>
/// T-1317 G4: the definition-draft write a capture surface submits to. The form engine prunes rule-hidden values
/// from the candidate, the kind admits and stores what remains under the expected revision, and every refusal comes
/// back as a <see cref="ValidationResult"/> located by its JSON Pointer, so the surface places it like any other.
/// </summary>
public sealed class DefinitionDraftWrite
{
    private const string MaxRevision = "9223372036854775807";
    private readonly IFormCandidateAcceptance forms;
    private readonly IReadOnlyDictionary<string, IDefinitionDraftStore> stores;

    /// <summary>Creates the write over the form engine and one store per definition kind.</summary>
    public DefinitionDraftWrite(IFormCandidateAcceptance forms, IEnumerable<IDefinitionDraftStore> stores)
    {
        this.forms = forms ?? throw new ArgumentNullException(nameof(forms));
        ArgumentNullException.ThrowIfNull(stores);
        this.stores = stores.ToDictionary(store => store.Kind, StringComparer.Ordinal);
    }

    /// <summary>Prunes, admits and stores the draft, or returns why not.</summary>
    public async ValueTask<DefinitionDraftWriteResult> WriteAsync(DefinitionDraftWriteRequest request, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (!stores.TryGetValue(request.Kind, out var store))
            return Refused("/kind", DefinitionDraftWriteCodes.KindUnknown);
        if (!IsCanonicalRevision(request.ExpectedRevision))
            return Refused("/expectedRevision", DefinitionDraftWriteCodes.RevisionNotCanonical);

        using var accepted = await forms.AcceptAsync(request.Form, request.Candidate, cancellationToken).ConfigureAwait(false);
        if (!accepted.Validation.IsValid) return new(accepted.Validation, null);
        try
        {
            var revision = await store.WriteDraftAsync(request.Id, request.ExpectedRevision, accepted.Candidate.RootElement, cancellationToken).ConfigureAwait(false);
            return new(new ValidationResult { IsValid = true, Errors = [] }, revision);
        }
        catch (DefinitionRefusalException refused)
        {
            return new(ToValidationResult(refused.Stage, refused.Refusals), null);
        }
    }

    /// <summary>
    /// Maps the DES-0006 refusal envelope to a ValidationResult: the pointer stays, the code is both code and
    /// fallback message (a client localizes by code), the stage and the scalar detail values ride in params, and
    /// the target, when the platform revealed one, is the error's target.
    /// </summary>
    public static ValidationResult ToValidationResult(DefinitionAdmissionPhase stage, IEnumerable<DefinitionRefusal> refusals)
    {
        ArgumentNullException.ThrowIfNull(refusals);
        var stageName = stage.ToString().ToLowerInvariant();
        var errors = refusals.Select(refusal => new ValidationError
        {
            JsonPointer = refusal.Pointer,
            Message = refusal.Code,
            Kind = ValidationErrorKind.Schema,
            Code = refusal.Code,
            Params = Params(stageName, refusal.Detail),
            Target = refusal.Target is null ? default(Harborline.Contracts.Serialization.Optional<string>) : refusal.Target,
        }).ToArray();
        return new ValidationResult { IsValid = errors.Length == 0, Errors = errors };
    }

    private static Dictionary<string, string> Params(string stage, JsonObject? detail)
    {
        var values = new Dictionary<string, string>(StringComparer.Ordinal) { ["stage"] = stage };
        if (detail is null) return values;
        foreach (var (key, value) in detail)
        {
            if (value is JsonValue scalar && key != "stage")
                values[key] = scalar.TryGetValue<string>(out var text) ? text : scalar.ToJsonString();
        }
        return values;
    }

    private static DefinitionDraftWriteResult Refused(string pointer, string code) =>
        new(ToValidationResult(DefinitionAdmissionPhase.Author, [new DefinitionRefusal(code, pointer)]), null);

    private static bool IsCanonicalRevision(string? revision)
    {
        if (revision is null) return true;
        if (revision.Length == 0 || revision.Length > MaxRevision.Length || (revision.Length > 1 && revision[0] == '0')) return false;
        foreach (var character in revision) if (character is < '0' or > '9') return false;
        return revision.Length < MaxRevision.Length || string.CompareOrdinal(revision, MaxRevision) <= 0;
    }
}
