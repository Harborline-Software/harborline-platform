using System.Text.Json;
using Harborline.Contracts.Authorization;
using Harborline.Contracts.Forms;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms.Models;

namespace Harborline.Foundation.Forms.Engine;

/// <summary>Identifies the operation whose authorization context is required by the engine.</summary>
public enum FormEngineAction
{
    /// <summary>Reads a form.</summary>
    Read,
    /// <summary>Validates a candidate.</summary>
    Validate,
    /// <summary>Submits a candidate.</summary>
    Submit,
    /// <summary>Recovers undelivered projections.</summary>
    RecoverProjections
}

/// <summary>Captures the tenant, party, actor, and role context used for one engine operation.</summary>
public sealed record FormExecutionScope(
    TenantId Tenant,
    Guid PartyId,
    string ActorId,
    IReadOnlyList<string> Roles,
    RoleVocabulary? RoleVocabulary = null,
    HeldRoleSet? HeldRoles = null);

/// <summary>Supplies the required execution scope for a requested engine action.</summary>
public interface IFormExecutionContextProvider
{
    /// <summary>Returns the tenant, party, actor and role scope for the action, failing when none is established.</summary>
    ValueTask<FormExecutionScope> GetRequiredAsync(FormEngineAction action, CancellationToken cancellationToken = default);
}

/// <summary>
/// DES-0016 forms-eng-2 — the host decides whether the submitter satisfies the form's own submit gate
/// (role, standing or capability, forms-ck-4). A form that declares a gate with no port is refused.
/// </summary>
public interface IFormSubmitGateAccess
{
    /// <summary>Returns whether the submitter in the scope meets the form's submit gate.</summary>
    ValueTask<bool> SatisfiesAsync(FormExecutionScope scope, Harborline.Foundation.Forms.Models.FormDefinition definition, SubmitGate gate, CancellationToken cancellationToken = default);

    /// <summary>
    /// Decides the gate for one intended write and returns the host decider's own evidence (decision D3). The engine
    /// calls this member. The default answers from <see cref="SatisfiesAsync"/> with no evidence, which a form with a
    /// record type target refuses; <see cref="AccessProviderFormSubmitGateAccess"/> returns the decider's evidence.
    /// </summary>
    async ValueTask<FormSubmitGateDecision> DecideAsync(FormSubmitGateRequest request, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var satisfied = await SatisfiesAsync(request.Scope, request.Definition, request.Gate, cancellationToken).ConfigureAwait(false);
        return new FormSubmitGateDecision(request.Intent, satisfied, null);
    }
}

/// <summary>Carries an idempotent candidate submission and its tenant-visible correlation data.</summary>
public sealed record FormSubmitRequest(
    FormDefinitionId FormId,
    JsonDocument Candidate,
    string IdempotencyKey,
    string? CaseReference = null)
{
    /// <summary>An optional capture instant carried as evidence, never as the submission clock.</summary>
    public DateTimeOffset? CapturedAt { get; init; }
}

/// <summary>Describes whether the post-submit projection is still pending or has completed.</summary>
public enum FormProjectionStatus
{
    /// <summary>Projection delivery remains outstanding.</summary>
    Pending,
    /// <summary>Projection delivery completed.</summary>
    Complete,
    /// <summary>The submission's accepted Records command was refused terminally at execution (ADR-0110 decision 2).</summary>
    Refused,
    /// <summary>The submission's accepted Records command was cancelled before execution (ADR-0110 decision 5).</summary>
    Cancelled,
}

/// <summary>Records a projection item that could not be delivered and why.</summary>
public sealed record FormProjectionSkip(string Reason, string FieldPointer, string? Target = null);

/// <summary>Returns the created or replayed instance together with projection delivery outcomes.</summary>
/// <param name="InstanceId">The created or replayed form instance.</param>
/// <param name="SubmittedAt">The engine submit instant.</param>
/// <param name="ProjectionStatus">Whether projection delivery is pending or complete.</param>
/// <param name="ProjectionSkips">Typed projection skips.</param>
/// <param name="Authorization">The submit-gate evidence bound to this write (D3), present when the gate's decider
/// returned evidence; absent for an ungated form or a verdict-only port on a form without a record type target.
/// Returned to the caller only; the stored receipt never carries it.</param>
public sealed record FormSubmitReceipt(
    EntityId InstanceId,
    DateTimeOffset SubmittedAt,
    FormProjectionStatus ProjectionStatus,
    IReadOnlyList<FormProjectionSkip> ProjectionSkips,
    FormSubmitAuthorization? Authorization = null)
{
    /// <summary>The committed capture evidence, or the submission instant when none was supplied.</summary>
    public DateTimeOffset CapturedAt { get; init; } = SubmittedAt;
}

/// <summary>Reports the number of projection deliveries attempted, completed, and left pending.</summary>
public sealed record FormProjectionRecoveryResult(int Attempted, int Completed, int Pending)
{
    /// <summary>
    /// Accepted commands this run settled without completing them: refused terminally, or found cancelled or already
    /// settled at the claim. They are neither completed nor pending; zero for ordinary projections.
    /// </summary>
    public int Settled { get; init; }
}

/// <summary>Exposes the public render, validation, submission, and projection-recovery operations.</summary>
public interface IFormEngine
{
    /// <summary>Renders the published form, prefilled and readable-projected when an instance is given.</summary>
    ValueTask<FormView> RenderAsync(FormDefinitionId formId, EntityId? instanceId, CancellationToken cancellationToken = default);
    /// <summary>Validates a candidate against the effective form definition without persisting it.</summary>
    ValueTask<ValidationResult> ValidateAsync(FormDefinitionId formId, JsonDocument candidate, CancellationToken cancellationToken = default);
    /// <summary>Validates, protects and commits the candidate once per idempotency key, then delivers its projection.</summary>
    ValueTask<FormSubmitReceipt> SubmitAsync(FormSubmitRequest request, CancellationToken cancellationToken = default);
    /// <summary>Redelivers up to the given number of pending projections left by earlier submissions.</summary>
    ValueTask<FormProjectionRecoveryResult> RecoverProjectionsAsync(int maximumDeliveries, CancellationToken cancellationToken = default);
}

/// <summary>
/// T-1317 G4: the engine's accepted candidate for a write that is not a submission (a definition draft). The engine
/// applies write authorization, materializes computed values and prunes rule-hidden values exactly as a submission
/// would, so a host never writes a value the form hides.
/// </summary>
public interface IFormCandidateAcceptance
{
    /// <summary>Evaluates the candidate against the effective form and returns the pruned candidate with its validation.</summary>
    ValueTask<FormCandidateAcceptance> AcceptAsync(FormDefinitionId formId, JsonDocument candidate, CancellationToken cancellationToken = default);
}

/// <summary>The pruned candidate and its validation; the candidate is the input unchanged when the form was not found.</summary>
public sealed class FormCandidateAcceptance(JsonDocument candidate, ValidationResult validation) : IDisposable
{
    /// <summary>The candidate with rule-hidden values removed and computed values materialized.</summary>
    public JsonDocument Candidate { get; } = candidate ?? throw new ArgumentNullException(nameof(candidate));

    /// <summary>Whether the candidate passed, and the located refusals when it did not.</summary>
    public ValidationResult Validation { get; } = validation ?? throw new ArgumentNullException(nameof(validation));

    /// <inheritdoc />
    public void Dispose() => Candidate.Dispose();
}
