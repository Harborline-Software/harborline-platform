namespace Harborline.Foundation.Forms;

/// <summary>
/// Stable, locale-independent diagnostic codes for form-definition authoring
/// rejections (ADR 0055 Rev 7). Codes are the cross-tier contract — the client
/// localizes off these (never off the exception's English prose), per the fleet's
/// "validation errors are codes+params, not English literals" rule. Carried on
/// <see cref="Exceptions.FormDefinitionValidationException.Code"/>.
/// </summary>
public static class FormDefinitionCodes
{
    /// <summary>The item tree nests deeper than <see cref="FormTreeLimits.MaxDepth"/>.</summary>
    public const string TreeDepthExceeded = "form.tree.depth_exceeded";

    /// <summary>The item tree has more nodes than <see cref="FormTreeLimits.MaxNodes"/>.</summary>
    public const string TreeTooManyNodes = "form.tree.too_many_nodes";

    /// <summary>A <c>Field</c> item's key is not declared in <see cref="Models.HarborlineOverlay.Fields"/>.</summary>
    public const string TreeUnknownField = "form.tree.unknown_field";

    /// <summary>A <c>Group</c> / <c>Collection</c> container carries no child items.</summary>
    public const string TreeEmptyContainer = "form.tree.empty_container";

    /// <summary>A <c>Field</c> item carries children (only containers may).</summary>
    public const string TreeFieldHasChildren = "form.tree.field_has_children";

    /// <summary>A <c>Collection</c> cardinality is invalid (min &lt; 0, max &lt; min, or max &gt; the cap).</summary>
    public const string TreeBadCardinality = "form.tree.bad_cardinality";

    /// <summary>Two sibling items share a key within the same container.</summary>
    public const string TreeDuplicateKey = "form.tree.duplicate_key";

    /// <summary>An item has an empty key.</summary>
    public const string TreeEmptyKey = "form.tree.empty_key";

    /// <summary>A <c>Reference</c> item (D4) carries no <see cref="Models.FormItem.Reference"/>.</summary>
    public const string TreeReferenceMissingRef = "form.tree.reference_missing_ref";

    /// <summary>A <c>Reference</c> item (D4) carries inline children (its subtree comes from
    /// the referenced unit, not inline).</summary>
    public const string TreeReferenceHasChildren = "form.tree.reference_has_children";

    /// <summary>A <c>Reference</c> item (D4) appears where references are not allowed —
    /// e.g. inside a reusable-unit body (unit-composing-unit is deferred in Phase 1).</summary>
    public const string TreeReferenceNotAllowed = "form.tree.reference_not_allowed";

    // ── Pages / wizard steps (F-14) — fail-closed page invariants ────────────────

    /// <summary>A page has an empty id.</summary>
    public const string PagesEmptyPageId = "form.pages.empty_page_id";

    /// <summary>Two pages share the same id.</summary>
    public const string PagesDuplicatePageId = "form.pages.duplicate_page_id";

    /// <summary>A page carries no sections.</summary>
    public const string PagesEmptyPage = "form.pages.empty_page";

    /// <summary>A page references a section id that is not declared in
    /// <see cref="Models.HarborlineOverlay.Sections"/>.</summary>
    public const string PagesUnknownSection = "form.pages.unknown_section";

    /// <summary>Pages are declared but a section is assigned to no page.</summary>
    public const string PagesUnassignedSection = "form.pages.unassigned_section";

    /// <summary>A section is assigned to more than one page.</summary>
    public const string PagesDuplicateSectionAssignment = "form.pages.duplicate_section_assignment";

    /// <summary>The definition declares more pages than <see cref="FormDefinitionValidation.MaxPages"/>.</summary>
    public const string PagesTooManyPages = "form.pages.too_many_pages";

    /// <summary>A page's <c>VisibleWhen</c> guard is present but empty/whitespace.</summary>
    public const string PagesEmptyVisibleWhen = "form.pages.empty_visible_when";

    /// <summary>A page's <c>VisibleWhen</c> guard is not parseable JSON (F-20 — a typo'd
    /// guard would otherwise admit and silently hide the page forever, fail-closed).</summary>
    public const string PagesInvalidVisibleWhen = "form.pages.invalid_visible_when";

    /// <summary>A page's <c>Checks</c> entry references a rule id that is not declared
    /// in <see cref="Models.HarborlineOverlay.Rules"/> (F-20).</summary>
    public const string PagesUnknownCheck = "form.pages.unknown_check";

    /// <summary>A page's <c>Checks</c> entry references a rule whose action is not
    /// <see cref="Models.RuleActionKind.Validate"/> (F-20 — only Validate rules gate).</summary>
    public const string PagesCheckNotValidate = "form.pages.check_not_validate";

    // ── Async validation checks (F-20) — fail-closed config invariants ───────────

    /// <summary>An async check has an empty id, or two checks share an id.</summary>
    public const string ChecksBadId = "form.checks.bad_id";

    /// <summary>An async check's connector registry key is empty.</summary>
    public const string ChecksEmptyConnector = "form.checks.empty_connector";

    /// <summary>An async check's fail code is empty.</summary>
    public const string ChecksEmptyFailCode = "form.checks.empty_fail_code";

    /// <summary>An async check names a field (target or input) that is not declared in
    /// <see cref="Models.HarborlineOverlay.Fields"/>.</summary>
    public const string ChecksUnknownField = "form.checks.unknown_field";

    /// <summary>The definition declares more async checks than
    /// <see cref="FormDefinitionValidation.MaxAsyncChecks"/>.</summary>
    public const string ChecksTooMany = "form.checks.too_many";

    /// <summary>An async check's debounce is negative or absurdly large (&gt; 60000 ms).</summary>
    public const string ChecksBadDebounce = "form.checks.bad_debounce";

    // ── Tier-2 rule-compile admission (F3 follow-up of the #1671 deep review) ────

    /// <summary>A Tier-2 rule expression fails to COMPILE on the node's rule compiler
    /// (bad grammar, cycle, exceeded static bound, unsupported tier). Rejected at
    /// definition-save: an admitted-but-uncompilable rule set would silently degrade
    /// the submit gate to schema-only while the client still prunes rule-hidden
    /// values — a form the user can render but never submit.</summary>
    public const string RulesUncompilable = "form.rules.uncompilable";

    /// <summary>A page's <c>VisibleWhen</c> guard is parseable JSON but fails to
    /// COMPILE on the node's rule compiler. Rejected at definition-save for the same
    /// reason as <see cref="RulesUncompilable"/> (an erroring guard fail-closes to
    /// hidden at render AND at submit — an uncompilable guard would hide its page
    /// forever).</summary>
    public const string RulesGuardUncompilable = "form.rules.guard_uncompilable";

    /// <summary>A rule declares a tier the platform rule compiler cannot evaluate for its action: any
    /// tier other than JsonLogic, except the JsonSchema tier on <c>Validate</c>. Refused at
    /// validate so the rule is never admitted and then silently skipped (DES-0016 forms-eng-4 and
    /// forms-eng-16; ledger L368).</summary>
    public const string RulesTierUnsupported = "form.rules.tier_unsupported";

    // ── Content / action blocks (F-23) — fail-closed block invariants ────────────

    /// <summary>A <c>Content</c> item carries no content nodes.</summary>
    public const string BlocksContentMissingNodes = "form.blocks.content_missing_nodes";

    /// <summary>A <c>Content</c> item declares more nodes than
    /// <see cref="FormDefinitionValidation.MaxContentNodes"/>.</summary>
    public const string BlocksContentTooManyNodes = "form.blocks.content_too_many_nodes";

    /// <summary>A content node's kind is outside the closed
    /// <see cref="Models.ContentNodeKinds"/> set (fail-closed — e.g. an <c>html</c> node
    /// would be a markup-injection channel).</summary>
    public const string BlocksContentUnknownNodeKind = "form.blocks.content_unknown_node_kind";

    /// <summary>A content node carries no text (no default-locale value).</summary>
    public const string BlocksContentEmptyText = "form.blocks.content_empty_text";

    /// <summary>A heading node's level is outside 1–6.</summary>
    public const string BlocksContentBadHeadingLevel = "form.blocks.content_bad_heading_level";

    /// <summary>A <c>Content</c> / <c>Action</c> block carries child items (blocks are leaves).</summary>
    public const string BlocksBlockHasChildren = "form.blocks.block_has_children";

    /// <summary>A <c>Content</c> item carries no <see cref="Models.FormItem.Content"/> payload,
    /// or an <c>Action</c> item carries no <see cref="Models.FormItem.Action"/> payload.</summary>
    public const string BlocksMissingPayload = "form.blocks.missing_payload";

    /// <summary>An action block's kind is outside the closed
    /// <see cref="Models.FormActionKinds"/> set (the bounded, analyzable v1 vocabulary).</summary>
    public const string BlocksActionUnknownKind = "form.blocks.action_unknown_kind";

    /// <summary>An action block's label is empty (no default-locale value).</summary>
    public const string BlocksActionEmptyLabel = "form.blocks.action_empty_label";

    /// <summary>An <c>open-url</c> action's URL is missing, relative, or not http(s) —
    /// fail-closed against <c>javascript:</c> / <c>data:</c> payloads.</summary>
    public const string BlocksActionBadUrl = "form.blocks.action_bad_url";

    /// <summary>A <c>scroll-to-section</c> action targets a section id that is not declared
    /// in <see cref="Models.HarborlineOverlay.Sections"/> (or is missing entirely).</summary>
    public const string BlocksActionUnknownSection = "form.blocks.action_unknown_section";

    /// <summary>An <c>intent</c> action names no host intent (T-1317, forms contract revision 10).</summary>
    public const string BlocksActionMissingIntent = "form.blocks.action_missing_intent";

    // ── Layout intents (F-23) — fail-closed zone/intent invariants ───────────────

    /// <summary>A layout's <c>CollapseBelow</c> token is outside
    /// <see cref="Models.LayoutIntents.Breakpoints"/>.</summary>
    public const string LayoutUnknownBreakpoint = "form.layout.unknown_breakpoint";

    /// <summary>A layout's <c>Density</c> token is outside
    /// <see cref="Models.LayoutIntents.Densities"/>.</summary>
    public const string LayoutUnknownDensity = "form.layout.unknown_density";

    /// <summary>A layout's / placement's <c>Align</c> token is outside
    /// <see cref="Models.LayoutIntents.Aligns"/>.</summary>
    public const string LayoutUnknownAlign = "form.layout.unknown_align";

    /// <summary>A placement's <c>Width</c> token is outside
    /// <see cref="Models.LayoutIntents.Widths"/>.</summary>
    public const string LayoutUnknownWidth = "form.layout.unknown_width";

    /// <summary>A numeric placement member is outside the shared Layout schema range.</summary>
    public const string LayoutNumericOutOfRange = "form.layout.numeric_out_of_range";

    /// <summary>A zone layout / placement is declared on a non-<c>Group</c> item (a
    /// collection's tabular presentation is the separate grid work; fields/blocks carry
    /// placement on their PARENT, not themselves).</summary>
    public const string LayoutZoneNotGroup = "form.layout.zone_not_group";

    // ── Global key uniqueness (item 4 — cross-scope collision) ────────────────────

    /// <summary>An item key (field / block / container) collides with another item key
    /// somewhere ELSE in the definition's item forest. Sibling-uniqueness (<see
    /// cref="TreeDuplicateKey"/>) alone misses a cross-section collision: two sections
    /// each contributing a top-level key <c>notes</c> clash in the ONE candidate object.
    /// The key namespace of a form definition is GLOBAL, so keys must be globally unique.</summary>
    public const string TreeGlobalDuplicateKey = "form.tree.global_duplicate_key";

    // ── Collection tabular presentation (F-24 — grid/table input, item 5) ─────────

    /// <summary>A <see cref="Models.CollectionTableConfig"/> is declared on a non-<c>Collection</c>
    /// item — tabular presentation only applies to a repeatable collection (fail-closed).</summary>
    public const string CollectionTableNotCollection = "form.collection.table_not_collection";

    /// <summary>A collection table's <c>totals</c> names a key that is not a <c>field</c> item in
    /// the collection's row template (a total over a missing / non-field column is meaningless).</summary>
    public const string CollectionTotalUnknownField = "form.collection.total_unknown_field";

    /// <summary>A collection table's <c>columns</c> map names a key that is not a <c>field</c> item
    /// in the collection's row template.</summary>
    public const string CollectionColumnUnknownField = "form.collection.column_unknown_field";

    // ── Mutually-exclusive block target (F-23 tighten — #1679 review F3) ──────────

    /// <summary>An action block carries a target field for the WRONG kind — an <c>open-url</c>
    /// carrying a <c>sectionId</c>, or a <c>scroll-to-section</c> carrying a <c>url</c>. Inert at
    /// render, but a config the admission tolerates silently is a footgun; fail-closed instead.</summary>
    public const string BlocksActionExtraneousTarget = "form.blocks.action_extraneous_target";

    // ── Submit gate (DES-0016 forms-ck-4, forms-auth-16; T-724 ruling 77) ─────────

    /// <summary>A submit gate names none, or more than one, of role, standing and capability.</summary>
    public const string SubmitGateFormInvalid = "form.submit_gate.form_invalid";

    /// <summary>A submit gate names a capability Access's register does not declare: a form cannot
    /// declare an authorization capability of its own (forms-auth-16, T-747).</summary>
    public const string SubmitGateCapabilityUnknown = "form.submit_gate.capability_unknown";

    /// <summary>A submit gate names a role Access's role vocabulary does not declare, or a definition reaching Published
    /// names a role with no role vocabulary supplied (forms-auth-11, L356; Layout's layout-auth-23 rule for the same
    /// gate). Pointer <c>/submit_gate/role</c>.</summary>
    public const string SubmitGateRoleUnknown = "form.submit_gate.role_unknown";

    /// <summary>A submit gate names a standing no installed standing rule declares, or a definition reaching Published
    /// names a standing with no standing set supplied (forms-auth-11, L356; layout-auth-23). Pointer
    /// <c>/submit_gate/standing/name</c>.</summary>
    public const string SubmitGateStandingUnknown = "form.submit_gate.standing_unknown";

    /// <summary>A definition reaching Published status does not declare a submit gate. A definition whose
    /// <c>record_type_id</c> target is <c>form_only</c> is refused with this code too (D3, T-485).</summary>
    public const string SubmitGateRequired = "form.submit_gate.required";

    /// <summary>
    /// A revision reaching Published targets a Record Type (<c>record_type_id</c>) and names a standing as its submit
    /// gate. Standing is computed over an existing record, and the record does not exist at submit, so a form that
    /// creates Records gates on a role or an authorization capability instead (owner ruling 2026-10-28, clause 3;
    /// DES-0016 §2 "Declared record-creation targets"). Pointer <c>/submit_gate/standing</c>.
    /// </summary>
    public const string SubmitGateStandingOnRecordCreation = "form.submit_gate.standing_on_record_creation";

    // ── Record type target (DES-0016 forms-ck-3, ADR 0099 decision 7; T-485; decision D3) ──

    /// <summary>A definition declares a <c>record_type_id</c> target with an empty or whitespace value. A
    /// definition with no target is unaffected.</summary>
    public const string RecordTypeRequired = "form.record_type.required";

    /// <summary>A definition reaching Published status targets a record type whose creation gate is
    /// <c>engine</c>: only the engine creates records of that type, so no form may target it.</summary>
    public const string RecordTypeNotFormCreatable = "form.record_type.not_form_creatable";

    /// <summary>A definition reaching Published status names a record type the tenant does not have, as reported by
    /// the host's creation-policy reader.</summary>
    public const string RecordTypeUnknown = "form.record_type.unknown";

    /// <summary>A definition reaching Published status has a <c>record_type_id</c> target but its creation policy
    /// cannot be resolved: no host reader is configured, the reader failed, or it reported a value outside
    /// form_only, role and engine. Forms never defaults a policy (K6).</summary>
    public const string RecordTypePolicyUnavailable = "form.record_type.policy_unavailable";

    /// <summary>A definition reaching Published status changes or removes the record type a Published, Deprecated or
    /// Withdrawn revision of the same definition id already captured (ADR 0099 decision 7: a captured record-type change
    /// is blocked; withdrawal is not a migration decision). Adding a target where no such revision has one is allowed.</summary>
    public const string RecordTypeChanged = "form.record_type.changed";

    // ── Declared record creation (K9, approved 2026-10-10) ──────────────────────

    /// <summary>A definition reaching Published status has no <c>record_type_id</c> target, but the host's submission producers
    /// declare that its submissions create records of a Record Type. Missing target metadata never exempts a form that
    /// creates Records; a new revision must state the target.</summary>
    public const string RecordTypeTargetRequired = "form.record_type.target_required";

    /// <summary>A definition reaching Published status targets one Record Type while the host's submission producers declare
    /// that its submissions create another.</summary>
    public const string RecordTypeTargetMismatch = "form.record_type.target_mismatch";

    /// <summary>The host's submission producers declare more than one Record Type for one form id. A form captures one type
    /// (ADR 0099 decision 7), so there is no unambiguous target to publish or map to.</summary>
    public const string RecordTypeTargetAmbiguous = "form.record_type.target_ambiguous";
}
