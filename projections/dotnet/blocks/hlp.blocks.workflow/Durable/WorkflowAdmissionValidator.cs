using System.Text.Json;

using Harborline.Contracts.Authorization;
using Harborline.Contracts.Workflow;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.RuleEngine.Environments;

namespace Harborline.Blocks.Workflow.Durable;

// ─────────────────────────────────────────────────────────────────────────────
//  WF-KEY — the WORKFLOW ADMISSION VALIDATOR (ADR 0140 / ADR 0135 A1 R-1, made
//  authoring-time). The security keystone of WF-KEY: a fail-closed, structural,
//  re-run-on-every-D7-re-pin gate that REFUSES to admit a WorkflowDefinition that
//  would let an autonomous trigger reach an unclassified or un-gated CP action.
//
//  This is the .NET load-time face of the gate the ADR 0135 Amendment 2026-06-24
//  named R-1 — the invariant that lets the declarative definition be authored/stored
//  WITHOUT dismantling the engine's CP-safety fence (the general A1 interpreter stays
//  deferred). The Harborline App builder (apps/carrier/src/workflows/builder/admission.ts) is
//  a faithful TS port that surfaces the SAME refusals at design time, in the canvas.
//
//  Structural, not semantic: it reasons over the state/transition/trigger/action graph,
//  never over runtime data. Two invariants are load-bearing and fail-closed:
//    (1) An action that is NOT explicitly CP or AP ⇒ refuse (never default-allow; this
//        also fail-closes an out-of-range enum value, matching the TS gate's
//        `!== 'CP' && !== 'AP'`).
//    (2) A CP action must be HUMAN-GATED AT THE POINT OF FIRING — it may fire ONLY on a
//        HumanAction transition, OR on entering a non-initial state whose EVERY incoming
//        transition is a HumanAction. (The invoice approve→post-JE pattern: the human
//        approve IS the gating transition the CP post fires on.) This is STRICTER than
//        "a human is somewhere upstream on the path": a single upstream approval does NOT
//        license a later AUTONOMOUS (Schedule/Event/DependencyComplete) tick — nor an
//        autonomous back-edge re-entry — to fire the CP without a human gating that firing.
//  Plus reachability + referential integrity (mirrors the form/0135 BFS-throw-at-load).
// ─────────────────────────────────────────────────────────────────────────────

/// <summary>Stable, locale-independent admission-violation codes (a client localizes off these).</summary>
public static class WorkflowAdmissionCodes
{
    /// <summary>The definition version does not match canonical SemVer 2.0.0.</summary>
    public const string InvalidDefinitionVersion = "workflow.admission.invalid_definition_version";

    /// <summary>An action declared no CP/AP classification (fail-closed refusal).</summary>
    public const string ActionUnclassified = "workflow.admission.action_unclassified";

    /// <summary>
    /// An action's CapabilityRef does not resolve against the installed pack's action catalogue (the
    /// effect catalog the broker reads, DES-0019 workflows-bound-1) — refused, never silently derived
    /// to CP and admitted (ADR 0143).
    /// </summary>
    public const string UnknownCapability = "workflow.admission.unknown_capability";

    /// <summary>
    /// An action's author-declared classification does NOT match the class DERIVED from the canonical
    /// capability→authority registry (ADR 0143 — a CP capability cannot be laundered to AP; an unknown
    /// capability derives to CP). Fail-closed refusal.
    /// </summary>
    public const string ClassificationMismatch = "workflow.admission.classification_mismatch";

    /// <summary>A CP action is reachable from an autonomous trigger with no interposed human-task.</summary>
    public const string CpReachableWithoutHumanTask = "workflow.admission.cp_reachable_without_human_task";

    /// <summary>The declared initial state is not one of the definition's states.</summary>
    public const string InitialStateMissing = "workflow.admission.initial_state_missing";

    /// <summary>A reachable non-terminal state has no outgoing transition (a dead end).</summary>
    public const string DeadEndState = "workflow.admission.dead_end_state";

    /// <summary>A Terminal state has an outgoing transition (the Terminal contract is "no outgoing").</summary>
    public const string TerminalHasOutgoing = "workflow.admission.terminal_has_outgoing";

    /// <summary>A defined state is not reachable from the initial state.</summary>
    public const string UnreachableState = "workflow.admission.unreachable_state";

    /// <summary>A transition/action/initial references a state/trigger/guard that does not exist.</summary>
    public const string DanglingReference = "workflow.admission.dangling_reference";

    /// <summary>An action binding does not name exactly one of OnState / OnTransition.</summary>
    public const string ActionBindingInvalid = "workflow.admission.action_binding_invalid";

    /// <summary>Duplicate id within states / transitions / triggers / actions.</summary>
    public const string DuplicateId = "workflow.admission.duplicate_id";

    /// <summary>A required role is outside the three vocabularies, unsealed in sys.roles, or unresolved (ADR 0041).</summary>
    public const string UnknownRoleReference = "workflow.admission.unknown_role_reference";

    /// <summary>A required standing is not a bare name, so it could state something other than a narrowing.</summary>
    public const string InvalidStanding = "workflow.admission.invalid_standing";

    /// <summary>A contract window is composed and the revision carries no envelope.</summary>
    public const string EnvelopeRequired = "workflow.admission.envelope_required";

    /// <summary>The envelope's identity, version or tenant does not name this revision.</summary>
    public const string EnvelopeMismatch = "workflow.admission.envelope_mismatch";

    /// <summary>The envelope's provenance, retention class or requirements are malformed.</summary>
    public const string EnvelopeInvalid = "workflow.admission.envelope_invalid";

    /// <summary>
    /// A transition with no human actor, or an action that fires without a HumanAction gating it, declares a required
    /// role or standing (T-1176 Q1, owner ruling 2026-11-07). The engine principal holds no role or standing
    /// (ADR-0051), so such a gate could never pass; it is refused when the definition is written.
    /// </summary>
    public const string GateOnAutonomousStep = "workflow.admission.gate_on_autonomous_step";
}

/// <summary>A single admission failure — a stable code + a human-readable message + the offending locator.</summary>
/// <param name="Code">A <see cref="WorkflowAdmissionCodes"/> value.</param>
/// <param name="Message">A human-readable English fallback (a localizing client keys off <paramref name="Code"/>).</param>
/// <param name="Locator">The offending id (state/transition/action id) for diagnostics; may be empty.</param>
public readonly record struct WorkflowAdmissionViolation(string Code, string Message, string Locator);

/// <summary>The outcome of admission — valid, or the surviving violations.</summary>
public sealed class WorkflowAdmissionResult
{
    /// <summary>True iff there are no violations.</summary>
    public bool IsValid => Violations.Count == 0;

    /// <summary>Every violation found, in detection order; empty when the definition is admissible.</summary>
    public required IReadOnlyList<WorkflowAdmissionViolation> Violations { get; init; }

    /// <summary>The shared admissible result, with no violations.</summary>
    public static WorkflowAdmissionResult Valid { get; } =
        new() { Violations = Array.Empty<WorkflowAdmissionViolation>() };
}

/// <summary>Thrown by <see cref="IWorkflowAdmissionValidator.EnsureAdmissible"/> when a definition is refused.</summary>
public sealed class WorkflowAdmissionException(WorkflowAdmissionResult result)
    : InvalidOperationException(
        "WorkflowDefinition refused at admission: " +
        string.Join("; ", result.Violations.Select(v => $"[{v.Code}] {v.Message}")))
{
    /// <summary>The refused admission result, carrying every violation.</summary>
    public WorkflowAdmissionResult Result { get; } = result;
}

/// <summary>
/// The authoring/publish-time CP-reachability gate (ADR 0135 A1 R-1, made structural + fail-closed).
/// </summary>
public interface IWorkflowAdmissionValidator
{
    /// <summary>Validates a definition; returns the surviving violations (empty ⇒ admissible).</summary>
    WorkflowAdmissionResult Validate(WorkflowDefinition definition);

    /// <summary>Validates and THROWS <see cref="WorkflowAdmissionException"/> if not admissible (fail-closed).</summary>
    void EnsureAdmissible(WorkflowDefinition definition);
}

/// <summary>The default validator. Structural BFS — no runtime data, deterministic, idempotent.</summary>
/// <remarks>
/// The one non-structural input is the canonical capability→authority registry (ADR 0143): the
/// validator DERIVES each action's CP/AP class from it and treats the author-declared
/// <see cref="WorkflowActionBindingDef.Classification"/> as a non-authoritative assertion that must
/// MATCH the derived class. The registry is a deterministic, immutable lookup, so the validator stays
/// deterministic + idempotent (safe to re-run at admission AND at load — wf-key §3.6).
/// </remarks>
public sealed class WorkflowAdmissionValidator : IWorkflowAdmissionValidator
{
    private readonly ICapabilityAuthorityRegistry _registry;
    private readonly IWorkflowEffectCatalog? _effectCatalog;
    private readonly RoleVocabulary? _roleVocabulary;
    private readonly DefinitionContractWindow? _contractWindow;
    private readonly AdmittedEnvironment? _environment;

    /// <summary>Constructs the validator over the CANONICAL capability→authority registry (ADR 0143).</summary>
    public WorkflowAdmissionValidator()
        : this(CapabilityAuthorityRegistry.Canonical)
    {
    }

    /// <summary>
    /// Constructs the validator over an explicit capability→authority registry (test/DI seam). The
    /// registry is the source of truth for an action's CP/AP class; the authored label must match it.
    /// </summary>
    public WorkflowAdmissionValidator(ICapabilityAuthorityRegistry registry)
        : this(registry, null)
    {
    }

    /// <summary>
    /// Constructs the validator over an explicit registry AND effect catalogue. The effect catalogue is
    /// the installed pack's action catalogue (DES-0019 workflows-bound-1) — a capability absent from it
    /// is refused outright. <paramref name="effectCatalog"/> is null in the two legacy overloads above
    /// (a caller that does not yet compose one; e.g. an isolated unit test or the package-consumer
    /// fixture) — a null catalogue makes the registry the catalogue of record, so a capability with no
    /// registry row is still refused (T-525 item 2). Production DI (see
    /// DurableWorkflowServiceCollectionExtensions) always supplies the real one.
    /// </summary>
    public WorkflowAdmissionValidator(ICapabilityAuthorityRegistry registry, IWorkflowEffectCatalog? effectCatalog)
        : this(registry, effectCatalog, null, null)
    {
    }

    /// <summary>
    /// Constructs the full gate. A composed <paramref name="roleVocabulary"/> resolves platform and domain roles, as
    /// Access owns them; sys.roles is sealed and checked either way. A composed <paramref name="contractWindow"/> makes
    /// the envelope and its Contract mandatory (T-572). Without it an envelope that is present is still checked for
    /// shape and identity, and a revision may declare none, which is what the lifecycle that stamps the contract relies on.
    /// </summary>
    public WorkflowAdmissionValidator(
        ICapabilityAuthorityRegistry registry,
        IWorkflowEffectCatalog? effectCatalog,
        RoleVocabulary? roleVocabulary,
        DefinitionContractWindow? contractWindow)
        : this(registry, effectCatalog, roleVocabulary, contractWindow, WorkflowsExpressionEnvironment.Admitted)
    {
    }

    /// <summary>
    /// Constructs the full gate over explicit expression-environment evidence (DES-0019 workflows-ck-29). Admission
    /// refuses with <c>rule.environment.not_admitted</c> unless <paramref name="environment"/> is the admitted
    /// <see cref="WorkflowsExpressionEnvironment"/>; the public overloads always present it.
    /// </summary>
    internal WorkflowAdmissionValidator(
        ICapabilityAuthorityRegistry registry,
        IWorkflowEffectCatalog? effectCatalog,
        RoleVocabulary? roleVocabulary,
        DefinitionContractWindow? contractWindow,
        AdmittedEnvironment? environment)
    {
        _registry = registry ?? throw new ArgumentNullException(nameof(registry));
        _effectCatalog = effectCatalog;
        _roleVocabulary = roleVocabulary;
        _contractWindow = contractWindow;
        _environment = environment;
    }

    /// <inheritdoc />
    public void EnsureAdmissible(WorkflowDefinition definition)
    {
        var result = Validate(definition);
        if (!result.IsValid)
            throw new WorkflowAdmissionException(result);
    }

    /// <inheritdoc />
    public WorkflowAdmissionResult Validate(WorkflowDefinition definition)
    {
        ArgumentNullException.ThrowIfNull(definition);
        // workflows-ck-29: admission requires evidence of the declared expression environment.
        WorkflowsExpressionEnvironment.Require(_environment);
        var v = new List<WorkflowAdmissionViolation>();
        if (!WorkflowLifecycleProjection.IsCanonicalDefinitionVersion(definition.Version))
            v.Add(new(WorkflowAdmissionCodes.InvalidDefinitionVersion, "The workflow definition version must be canonical SemVer 2.0.0.", "/version"));

        // ── Indices + duplicate-id detection ─────────────────────────────────
        var stateIds = BuildIdSet(definition.States.Select(s => s.Id), "state", v);
        var triggerById = BuildTriggerIndex(definition.Triggers, v);
        var transitionById = BuildIdMap(definition.Transitions.Select(t => (t.Id, t)), "transition", v);
        _ = BuildIdSet(definition.Actions.Select(a => a.Id), "action", v);
        var guardIds = new HashSet<string>(definition.GuardRuleIds);

        // ── Envelope and gate references (workflows-ck-2, ck-15, auth-10, auth-11) ──
        CheckEnvelope(definition, v);

        // ── Referential integrity ────────────────────────────────────────────
        if (!stateIds.Contains(definition.InitialState))
            v.Add(new(WorkflowAdmissionCodes.InitialStateMissing,
                $"initialState '{definition.InitialState}' is not a defined state.", definition.InitialState));

        foreach (var t in definition.Transitions)
        {
            if (!stateIds.Contains(t.From))
                v.Add(Dangling($"transition '{t.Id}' from-state '{t.From}'", t.Id));
            if (!stateIds.Contains(t.To))
                v.Add(Dangling($"transition '{t.Id}' to-state '{t.To}'", t.Id));
            if (!triggerById.ContainsKey(t.On))
                v.Add(Dangling($"transition '{t.Id}' trigger '{t.On}'", t.Id));
            if (t.Guard is { Length: > 0 } g && !guardIds.Contains(g))
                v.Add(Dangling($"transition '{t.Id}' guard '{g}'", t.Id));
            CheckGate($"transition '{t.Id}'", t.Id, t.RequiredRoles, t.RequiredStandings, v);
        }

        foreach (var state in definition.States)
        {
            if (state.Kind == WorkflowStateKind.Terminal && (state.FieldRequirements.Count > 0 || state.Locks is not null || state.Escalation is not null))
                v.Add(new("workflow.declaration_on_terminal", "Terminal state cannot carry state declarations.", state.Id));
            if (state.FieldRequirements.Any(f => f is null || string.IsNullOrWhiteSpace(f.Field) || string.IsNullOrWhiteSpace(f.Condition)))
                v.Add(new("workflow.invalid_field_requirement", "A field requirement must name a field and condition.", state.Id));
            if (state.Locks is { } lockScope && !Enum.IsDefined(lockScope))
                v.Add(new("workflow.invalid_field_lock", "A field lock must name a field.", state.Id));
            if (state.Escalation is { } escalation && string.IsNullOrWhiteSpace(escalation.Schedule))
                v.Add(new("workflow.invalid_escalation", "Escalation must name a schedule.", state.Id));
        }

        foreach (var a in definition.Actions)
        {
            if (a.Notification is { } notification && (a.Kind != WorkflowActionKind.Notify || string.IsNullOrWhiteSpace(notification.EventKey)
                || !Enum.IsDefined(notification.Tier)
                || (notification.BatchingWindow is { } window && (notification.Tier == Harborline.Contracts.Workflow.WorkflowNotificationTier.Decision || !System.Text.RegularExpressions.Regex.IsMatch(window, @"^P(?=[0-9]|T[0-9])(?:[0-9]+D)?(?:T(?=[0-9])(?:[0-9]+H)?(?:[0-9]+M)?(?:[0-9]+S)?)?\z")))))
                v.Add(new("workflow.invalid_notification", "Invalid notification declaration.", a.Id));
            bool hasState = a.OnState is { Length: > 0 };
            bool hasTransition = a.OnTransition is { Length: > 0 };
            if (hasState == hasTransition) // neither or both
                v.Add(new(WorkflowAdmissionCodes.ActionBindingInvalid,
                    $"action '{a.Id}' must name exactly one of OnState / OnTransition.", a.Id));
            if (hasState && !stateIds.Contains(a.OnState!))
                v.Add(Dangling($"action '{a.Id}' OnState '{a.OnState}'", a.Id));
            if (hasTransition && !transitionById.ContainsKey(a.OnTransition!))
                v.Add(Dangling($"action '{a.Id}' OnTransition '{a.OnTransition}'", a.Id));
            if (a.Condition is { Length: > 0 } c && !guardIds.Contains(c))
                v.Add(Dangling($"action '{a.Id}' condition '{c}'", a.Id));
            CheckGate($"action '{a.Id}'", a.Id, a.RequiredRoles, a.RequiredStandings, v);
        }

        // T-1176 Q1 (owner ruling 2026-11-07): a role or standing gate where no human acts is refused at admission.
        // The engine fires autonomous steps as a principal holding no grant (ADR-0051), so the gate could never pass.
        // "No human acts" is the CP fence's own test, so the two rules agree on what is autonomous.
        foreach (var t in definition.Transitions)
            if ((t.RequiredRoles.Count > 0 || t.RequiredStandings.Count > 0) && !IsHumanAction(t.On, triggerById))
                v.Add(new(WorkflowAdmissionCodes.GateOnAutonomousStep,
                    $"transition '{t.Id}' declares a required role or standing but its trigger '{t.On}' is not a " +
                    "HumanAction, so no person performs it and the engine holds no role or standing.", t.Id));
        foreach (var a in definition.Actions)
            if ((a.RequiredRoles.Count > 0 || a.RequiredStandings.Count > 0)
                && FiresWithoutHumanGate(a, definition, transitionById, triggerById))
                v.Add(new(WorkflowAdmissionCodes.GateOnAutonomousStep,
                    $"action '{a.Id}' declares a required role or standing but fires without a HumanAction gating " +
                    "its firing, so no person performs it and the engine holds no role or standing.", a.Id));

        // ── Reachability (only meaningful once the initial state is valid) ────
        if (stateIds.Contains(definition.InitialState))
        {
            var reachable = ReachableStates(definition);

            foreach (var s in definition.States)
            {
                if (!reachable.Contains(s.Id))
                {
                    v.Add(new(WorkflowAdmissionCodes.UnreachableState,
                        $"state '{s.Id}' is not reachable from the initial state '{definition.InitialState}'.", s.Id));
                    continue;
                }
                bool isTerminal = s.Kind == WorkflowStateKind.Terminal;
                bool hasOutgoing = definition.Transitions.Any(t => t.From == s.Id);
                if (!isTerminal && !hasOutgoing)
                    v.Add(new(WorkflowAdmissionCodes.DeadEndState,
                        $"state '{s.Id}' is reachable but is neither Terminal nor has any outgoing transition.", s.Id));
                if (isTerminal && hasOutgoing)
                    v.Add(new(WorkflowAdmissionCodes.TerminalHasOutgoing,
                        $"state '{s.Id}' is Terminal but has an outgoing transition (Terminal ⇒ no outgoing).", s.Id));
            }

            // ── The two load-bearing security invariants ─────────────────────
            foreach (var a in definition.Actions)
            {
                // (1) Not explicitly CP/AP ⇒ refuse (fail-closed; never default-allow). This refuses both
                //     the Unspecified default AND any out-of-range enum value (e.g. a numeric-deserialized
                //     `99`), matching the TS gate's `!== 'CP' && !== 'AP'`.
                if (a.Classification != ActionClassification.CP && a.Classification != ActionClassification.AP)
                {
                    v.Add(new(WorkflowAdmissionCodes.ActionUnclassified,
                        $"action '{a.Id}' ({a.Kind} via '{a.CapabilityRef}') declares no CP/AP classification.", a.Id));
                    continue;
                }

                // (2) The effect catalogue (DES-0019 workflows-bound-1 — the installed pack's action
                // catalogue, the same catalog the broker reads) is consulted BEFORE deriving CP/AP. A
                // capability absent from it is refused outright — it must never be silently derived to
                // CP via the registry fallback and admitted on a matching author label (ADR 0143).
                // Without a catalogue the registry is the catalogue of record, so an unregistered
                // capability is refused on every constructor (T-525 item 2).
                if (!(_effectCatalog?.IsEffectingCapability(a.CapabilityRef) ?? _registry.IsRegistered(a.CapabilityRef)))
                {
                    v.Add(new(WorkflowAdmissionCodes.UnknownCapability,
                        $"action '{a.Id}' names capability '{a.CapabilityRef}', which the installed " +
                        "pack's action catalogue does not recognize (no registered effect). An unknown " +
                        "capability is refused, never derived to CP.", a.Id));
                    continue;
                }

                // (3) Registry-DERIVED classification (ADR 0143, red-team Chain 1+5 / F2). The class is
                //     DERIVED from the canonical capability→authority registry (unknown ⇒ CP, fail-closed) —
                //     the SAME source the carrier-sdk `authorityOf` + the `.mjs` bridge use. The authored
                //     label is a NON-authoritative assertion that MUST equal the derived class: a mismatch is
                //     refused (a CP capability cannot be laundered to AP), and an unknown capability derives
                //     to CP so it cannot be smuggled past the human-gate as AP. The human-gate fence below
                //     keys off the DERIVED class, never the authored label.
                var derived = _registry.AuthorityOf(a.CapabilityRef);
                if (a.Classification != derived)
                {
                    v.Add(new(WorkflowAdmissionCodes.ClassificationMismatch,
                        $"action '{a.Id}' declares '{a.Classification}' but capability '{a.CapabilityRef}' " +
                        $"resolves to '{derived}' in the authority registry — the declared class MUST match " +
                        $"the derived class (an unknown capability derives to CP).", a.Id));
                    continue;
                }

                // (4) A CP action (by the DERIVED class) that is NOT human-gated at the point of firing ⇒ refuse.
                if (derived == ActionClassification.CP &&
                    FiresWithoutHumanGate(a, definition, transitionById, triggerById))
                {
                    v.Add(new(WorkflowAdmissionCodes.CpReachableWithoutHumanTask,
                        $"CP action '{a.Id}' ({a.Kind} via '{a.CapabilityRef}') can fire without a human-task " +
                        $"gating the firing. A CP action may fire ONLY on a HumanAction transition, or on entering " +
                        $"a non-initial state whose every incoming transition is a HumanAction.", a.Id));
                }
            }
        }

        return v.Count == 0 ? WorkflowAdmissionResult.Valid : new WorkflowAdmissionResult { Violations = v };
    }

    private void CheckEnvelope(WorkflowDefinition definition, List<WorkflowAdmissionViolation> v)
    {
        if (definition.Envelope is not { } envelope)
        {
            if (_contractWindow is not null)
                v.Add(new(WorkflowAdmissionCodes.EnvelopeRequired, "the definition carries no envelope.", "/envelope"));
            return;
        }

        if (envelope.Identity != definition.Key || envelope.Version != definition.Version || envelope.Tenant != definition.Tenant)
            v.Add(new(WorkflowAdmissionCodes.EnvelopeMismatch, "the envelope does not name this definition.", "/envelope"));
        if (envelope.Provenance is not { ValueKind: JsonValueKind.Object })
            v.Add(new(WorkflowAdmissionCodes.EnvelopeInvalid, "the envelope provenance is not an object.", "/envelope/provenance"));
        if (string.IsNullOrWhiteSpace(envelope.RetentionClass))
            v.Add(new(WorkflowAdmissionCodes.EnvelopeInvalid, "the envelope retention class is blank.", "/envelope/retentionClass"));
        if (envelope.Requires is null)
        {
            v.Add(new(WorkflowAdmissionCodes.EnvelopeInvalid, "the envelope requires list is missing.", "/envelope/requires"));
        }
        else
        {
            for (var index = 0; index < envelope.Requires.Count; index++)
            {
                if (string.IsNullOrWhiteSpace(envelope.Requires[index]?.Capability))
                    v.Add(new(WorkflowAdmissionCodes.EnvelopeInvalid, "the envelope requirement names no capability.", $"/envelope/requires/{index}"));
            }
        }

        if (_contractWindow?.Check(envelope.Contract, null) is { } refusal)
            v.Add(new(refusal.Code, "the envelope contract is absent or outside the window.", refusal.Pointer));
    }

    private void CheckGate(
        string owner,
        string locator,
        IReadOnlyList<RoleReference> roles,
        IReadOnlyList<RecordStandingReference> standings,
        List<WorkflowAdmissionViolation> v)
    {
        if (roles.Any(role => !RoleAdmits(role)))
            v.Add(new(WorkflowAdmissionCodes.UnknownRoleReference, $"{owner} requires an unknown role.", locator));
        if (standings.Any(standing => !WorkflowGateVocabulary.IsStandingName(standing?.Name)))
            v.Add(new(WorkflowAdmissionCodes.InvalidStanding, $"{owner} requires a malformed standing.", locator));
    }

    private bool RoleAdmits(RoleReference role) =>
        role is not null
        && WorkflowGateVocabulary.IsAdmissibleRole(role)
        && (role.Vocabulary == WorkflowGateVocabulary.SealedRoles || _roleVocabulary is null || _roleVocabulary.Resolve(role) is not null);

    /// <summary>
    /// Does this CP action's fire-point fail the "park before firing" property — i.e. can it fire WITHOUT
    /// a HumanAction immediately gating the firing? (true ⇒ refuse.) This is a LOCAL structural property of
    /// the fire-point, NOT a reachability search — it is strictly stronger than "a human is somewhere
    /// upstream on the path", and it closes the two holes the taint model admitted (a CP on an autonomous
    /// edge downstream of one approval, and an autonomous back-edge re-firing an on-enter CP).
    ///   - OnTransition T ⇒ SAFE only if T's OWN trigger is a HumanAction (the human IS the gate — the
    ///     approve→post-JE pattern). Any autonomous (Event/Schedule/DependencyComplete) — or unknown/dangling,
    ///     fail-closed — trigger fires the CP without a human gating THIS firing ⇒ unsafe.
    ///   - OnState S ⇒ SAFE only if S is NOT the initial state AND S has ≥1 incoming transition AND EVERY
    ///     incoming transition is a HumanAction (so the only way to ENTER S — and thus fire the on-enter CP —
    ///     is a human approval). The initial state is entered autonomously on instantiation; a state with any
    ///     autonomous incoming edge (including an autonomous back-edge) can be re-entered and re-fire the CP
    ///     with no further human ⇒ unsafe.
    /// </summary>
    private static bool FiresWithoutHumanGate(
        WorkflowActionBindingDef action,
        WorkflowDefinition definition,
        IReadOnlyDictionary<string, WorkflowTransitionDef> transitionById,
        IReadOnlyDictionary<string, WorkflowTriggerKind> triggerById)
    {
        if (action.OnTransition is { Length: > 0 } transitionId &&
            transitionById.TryGetValue(transitionId, out var t))
            // SAFE iff the firing transition itself is a HumanAction; otherwise it fires autonomously.
            return !IsHumanAction(t.On, triggerById);

        if (action.OnState is { Length: > 0 } stateId)
        {
            // The initial state is entered autonomously on instantiation ⇒ unsafe.
            if (stateId == definition.InitialState)
                return true;

            // SAFE iff there is ≥1 incoming edge AND every incoming edge is a HumanAction (the only way to
            // enter — and fire the on-enter CP — is a human approval). No incoming ⇒ no human-gated entry
            // exists (also unreachable ⇒ separately refused) ⇒ unsafe.
            var incoming = definition.Transitions.Where(tr => tr.To == stateId).ToList();
            return incoming.Count == 0 || incoming.Any(tr => !IsHumanAction(tr.On, triggerById));
        }

        // A malformed binding (already flagged by ActionBindingInvalid / DanglingReference) — treat as not
        // a CP-fence violation here; the definition is already refused.
        return false;
    }

    /// <summary>A trigger id resolves to a HumanAction (fail-closed: an unknown/dangling id is NOT human).</summary>
    private static bool IsHumanAction(
        string triggerId, IReadOnlyDictionary<string, WorkflowTriggerKind> triggerById)
        => triggerById.TryGetValue(triggerId, out var kind) && kind == WorkflowTriggerKind.HumanAction;

    /// <summary>
    /// BFS over the state graph from the initial state, traversing ALL transitions. The initial state is
    /// always included (a process can be instantiated and an autonomous trigger can fire its first step).
    /// </summary>
    private static HashSet<string> ReachableStates(WorkflowDefinition def)
    {
        var visited = new HashSet<string> { def.InitialState };
        var queue = new Queue<string>();
        queue.Enqueue(def.InitialState);

        while (queue.Count > 0)
        {
            var state = queue.Dequeue();
            foreach (var t in def.Transitions.Where(t => t.From == state))
                if (visited.Add(t.To))
                    queue.Enqueue(t.To);
        }
        return visited;
    }

    // ── small index helpers (with duplicate-id detection) ────────────────────

    private static HashSet<string> BuildIdSet(IEnumerable<string> ids, string kind, List<WorkflowAdmissionViolation> v)
    {
        var set = new HashSet<string>();
        foreach (var id in ids)
            if (!set.Add(id))
                v.Add(new(WorkflowAdmissionCodes.DuplicateId, $"duplicate {kind} id '{id}'.", id));
        return set;
    }

    private static Dictionary<string, T> BuildIdMap<T>(
        IEnumerable<(string Id, T Item)> items, string kind, List<WorkflowAdmissionViolation> v)
    {
        var map = new Dictionary<string, T>();
        foreach (var (id, item) in items)
            if (!map.TryAdd(id, item))
                v.Add(new(WorkflowAdmissionCodes.DuplicateId, $"duplicate {kind} id '{id}'.", id));
        return map;
    }

    private static Dictionary<string, WorkflowTriggerKind> BuildTriggerIndex(
        IEnumerable<WorkflowTriggerBindingDef> triggers, List<WorkflowAdmissionViolation> v)
    {
        var map = new Dictionary<string, WorkflowTriggerKind>();
        foreach (var t in triggers)
            if (!map.TryAdd(t.Id, t.Kind))
                v.Add(new(WorkflowAdmissionCodes.DuplicateId, $"duplicate trigger id '{t.Id}'.", t.Id));
        return map;
    }

    private static WorkflowAdmissionViolation Dangling(string what, string locator)
        => new(WorkflowAdmissionCodes.DanglingReference, $"{what} references something that does not exist.", locator);
}
