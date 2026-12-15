using System.Buffers;
using System.Collections.ObjectModel;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Harborline.Contracts.Fields;
using Harborline.Contracts.Rules;
using Harborline.Foundation.ContentStore;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.RuleEngine.Records;
using Harborline.Foundation.RuleEngine.References;
using Harborline.Kernel.Core;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>A transaction participant declined a write while preparing its contribution.</summary>
/// <remarks>Records rechecks the scoped operation receipt after rollback before propagating this refusal.</remarks>
public class RecordWriteParticipantRefusalException(string message) : Exception(message);

/// <summary>The ambient scope a host supplies for one write (DES-0015 records-eng-28): never read from the body.</summary>
/// <param name="Tenant">The host's tenant binding.</param>
/// <param name="ActorId">The authenticated caller; the gate decides for it, the audit carries it, and it scopes the operation id.</param>
/// <remarks>A scope is a principal's direct create. It names no form or engine origin, so it never creates a record of a
/// <c>form_only</c> or <c>engine</c> Record Type (records-ck-22, K9).</remarks>
public sealed record RecordWriteScope(string Tenant, string ActorId);

/// <summary>One record create: the Record Type it instantiates, the caller's stable operation id, the body and an optional pin.</summary>
/// <param name="RecordTypeId">The Record Type to instantiate.</param>
/// <param name="OperationId">The stable <c>operation_id</c> a retry repeats (records-run-3); the wire member is
/// <c>operation_id</c>. It is not a record id. It is taken exactly as sent: nonempty, at most 255 UTF-8 bytes, compared
/// ordinally and never trimmed or normalized; anything else refuses <c>records.write.operation_id_invalid</c> at
/// <c>/operation_id</c>.</param>
/// <param name="Body">The record fields as submitted; the operation mints the record id.</param>
/// <param name="Version">An explicit published version to bind, or null to bind the published head at first commit.</param>
public sealed record RecordCreateRequest(string RecordTypeId, string OperationId, JsonObject Body, string? Version = null);

/// <summary>
/// The lookup scope of a committed operation: ambient tenant, the operation's originator and its stable operation id.
/// Another originator or tenant is another scope and never sees this scope's receipt. The originator is never the executor
/// of a recovery (K5, plan W8): for a direct create it is the authenticated caller, and for an accepted command it is the
/// submitter, so a delegate or a second worker recovering the original operation finds the same receipt and never inserts
/// twice.
/// </summary>
/// <param name="Tenant">The ambient tenant.</param>
/// <param name="CallerId">The originator: the authenticated caller of a direct create, or an accepted command's submitter.</param>
/// <param name="OperationId">The originator's stable operation id.</param>
public sealed record RecordWriteOperationKey(string Tenant, string CallerId, string OperationId)
{
    /// <summary>
    /// The origin of the operation, or null for a principal's direct create. An accepted command's key carries
    /// <see cref="AcceptedCommandOrigin"/>, so its operation id never shares a scope with a direct create the same principal
    /// chose (an accepted command's operation id is server-derived; a direct create's is the caller's). Joined booking creates use the
    /// booking-allocation origin, separate from direct creates, accepted commands and reactions.
    /// </summary>
    public string? Origin { get; init; }

    /// <summary>The origin of a durably accepted command's key (ADR-0110, plan W8).</summary>
    public const string AcceptedCommandOrigin = "accepted-command";

    /// <summary>
    /// The kernel idempotency key: each member length-framed in UTF-16 code units, so no two scopes share one. A key without
    /// an origin is the three frames it always was, so every direct-create key is byte-unchanged; an origin is a fourth
    /// frame, and a framed sequence parses one way only, so no three-frame key equals a four-frame key.
    /// </summary>
    public string IdempotencyKey => Framed(Tenant) + Framed(CallerId) + Framed(OperationId) + (Origin is null ? string.Empty : Framed(Origin));

    internal static string Framed(string value) => value.Length.ToString(CultureInfo.InvariantCulture) + ":" + value;
}

/// <summary>The record row the operation stages into the host's transaction, exactly as it was validated.</summary>
/// <param name="Tenant">The ambient tenant.</param>
/// <param name="RecordId">The opaque record id: a node-minted UUIDv7 or an admitted host's exact authoritative id
/// (ADR 0111 and ADR 0219).</param>
/// <param name="RecordTypeId">The bound Record Type.</param>
/// <param name="Version">The published version the write was bound to.</param>
/// <param name="DefinitionDigest">The catalogue digest of that published body.</param>
/// <param name="Schema">The registered schema the body was validated against.</param>
/// <param name="ActorId">The executor when present; otherwise the caller the gate decided for.</param>
/// <param name="OperationId">The caller's stable operation id.</param>
/// <param name="RequestedVersion">The explicit pin the caller sent, or null for an unpinned request.</param>
/// <param name="IntentEncodingVersion">The <see cref="RecordWriteIntent.EncodingVersion"/> the intent digest was computed under.</param>
/// <param name="IntentDigest">The digest of the request's semantic intent (<see cref="RecordWriteIntent"/>).</param>
/// <param name="Body">The submitted body with members in ordinal key order, every number in its submitted text and every
/// other value equal to the submitted one (the JSON writer may re-escape strings). The validator judged exactly these bytes
/// and the host stores exactly these bytes.</param>
/// <param name="RecordedAt">The act instant the gate decided at.</param>
public sealed record RecordWriteRow(
    string Tenant,
    string RecordId,
    string RecordTypeId,
    string Version,
    string DefinitionDigest,
    SchemaId Schema,
    string ActorId,
    string OperationId,
    string? RequestedVersion,
    string IntentEncodingVersion,
    string IntentDigest,
    ReadOnlyMemory<byte> Body,
    DateTimeOffset RecordedAt)
{
    /// <summary>The admitted immutable publication identity for a bound journal row; null for a genuine legacy row.</summary>
    public string? PublicationVersionId { get; init; }

    /// <summary>The authoritative source persisted with this row's tenant, type and id on host provisioning.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? HostIdentitySource { get; init; }

    /// <summary>
    /// The submitter for a completed accepted command or its reaction (provenance only); <see cref="ActorId"/> is the
    /// source worker. Null for a direct create or a reaction without a source executor. The audit carries the same value
    /// as <see cref="KernelAuditEvidence.OriginatorId"/>.
    /// </summary>
    public string? OriginatorId { get; init; }

    /// <summary>The delegated workflow actor, recorded as provenance only.</summary>
    public KernelDelegatedActor? DelegatedActor { get; init; }

    /// <summary>For a completed accepted command, the accepting store's command id the record was created from; else null.</summary>
    public string? AcceptedCommandId { get; init; }

    /// <summary>
    /// For a completed accepted command, the id of the acceptance audit committed with the command in the accepting store
    /// (review L7, plan B3): the link from the materialization's audit and row back to the acceptance. Null for a direct create.
    /// </summary>
    public string? AcceptanceAuditId { get; init; }
}

/// <summary>What a committed create reports, with its original binding. A replay returns it unchanged.</summary>
public sealed record RecordWriteReceipt(
    string RecordId,
    string OperationId,
    string RecordTypeId,
    string Version,
    string DefinitionDigest,
    SchemaId Schema,
    DateTimeOffset RecordedAt);

/// <summary>A committed operation as the host stored it atomically with its record and audit.</summary>
/// <param name="IntentEncodingVersion">The encoding version the stored digest was computed under.</param>
/// <param name="IntentDigest">The stored intent digest.</param>
/// <param name="Receipt">The original receipt.</param>
public sealed record RecordWriteCommittedOperation(string IntentEncodingVersion, string IntentDigest, RecordWriteReceipt? Receipt);

/// <summary>
/// A second store joined to one Records create (T-606; ADR-0195): it stages inside the same kernel execution and wraps the
/// one commit, so its state and the record publish together or not at all. See
/// <see cref="RecordWriteOperation.CreateJoinedAsync(RecordWriteScope, RecordCreateRequest, IRecordWriteParticipant, string, CancellationToken)"/>.
/// </summary>
public interface IRecordWriteParticipant
{
    /// <summary>
    /// Called inside the open kernel execution once the row is built and bound to its publication, before the record's own
    /// operation, record and audit are staged. A participant joins that execution here (for example with
    /// <see cref="KernelTransactionBoundary.JoinAsync{TRecord}"/>); an exception rolls the write back. A
    /// <see cref="RecordWriteParticipantRefusalException"/> first triggers a scoped receipt recheck and may settle a
    /// matching concurrent replay; otherwise the exception propagates and nothing staged is published.
    /// </summary>
    ValueTask StageAsync(RecordWriteRow row, CancellationToken cancellationToken);

    /// <summary>
    /// Wraps the host's one commit. The participant runs <paramref name="commit"/> exactly once and publishes its own
    /// staged state only when that commit created the record; throwing instead, before or after it, rolls the host
    /// transaction back if it has not committed.
    /// </summary>
    ValueTask<RecordWriteCommit> CommitAsync(Func<CancellationToken, ValueTask<RecordWriteCommit>> commit, CancellationToken cancellationToken);
}

/// <summary>
/// The host's read of committed operations, in the same store its transaction port commits to. It answers only the
/// exact scope it is asked for: tenant, originator, operation id and origin, as <see cref="RecordWriteOperationKey.IdempotencyKey"/>
/// frames them. The atomic stage of the operation identity remains the arbiter between concurrent writers.
/// </summary>
/// <remarks>
/// Null means only that no operation is accepted under the key: a lookup miss, after which the request proceeds as a
/// first-seen operation. An accepted operation whose receipt is missing or unreadable is still returned, with what was
/// stored (a null <see cref="RecordWriteCommittedOperation.Receipt"/>, or the stored encoding version and digest), so it
/// refuses <c>records.write.receipt_unsupported</c> and is never written again.
/// </remarks>
public interface IRecordWriteReceiptReader
{
    /// <summary>Returns the operation accepted under <paramref name="key"/>, readable or not, or null when none is.</summary>
    ValueTask<RecordWriteCommittedOperation?> FindAsync(RecordWriteOperationKey key, CancellationToken cancellationToken = default);
}

/// <summary>
/// How the host's transaction settled the staged operation identity. A host keys committed operations by
/// <see cref="RecordWriteOperationKey.IdempotencyKey"/> under a uniqueness constraint enforced inside the commit, and
/// compares intent digests: the same digest is <see cref="RecordWriteCommitDisposition.Replayed"/>, any other (or one it
/// cannot compare) is <see cref="RecordWriteCommitDisposition.Conflict"/>. Either way the commit publishes no record, audit or authority snapshot.
/// </summary>
public enum RecordWriteCommitDisposition
{
    /// <summary>The record, its operation identity and its audit committed together. <see cref="RecordWriteCommit.Receipt"/>
    /// is the new receipt; one that is missing or names another operation id refuses
    /// <c>records.write.receipt_unsupported</c>.</summary>
    Created,
    /// <summary>The operation was already accepted under the key; nothing new was written. The host returns what it stored
    /// as <see cref="RecordWriteCommit.Stored"/>, which settles exactly as a lookup hit does.</summary>
    Replayed,
    /// <summary>The operation was already accepted under the key with another intent digest; nothing was written. The host
    /// returns what it stored as <see cref="RecordWriteCommit.Stored"/>, which settles exactly as a lookup hit does.</summary>
    Conflict,
}

/// <summary>The host transaction's result.</summary>
/// <param name="Disposition">How the staged operation identity settled.</param>
/// <param name="Receipt">The new receipt for <see cref="RecordWriteCommitDisposition.Created"/>. For a replay or a conflict
/// the operation reads <see cref="RecordWriteCommit.Stored"/> instead.</param>
public sealed record RecordWriteCommit(RecordWriteCommitDisposition Disposition, RecordWriteReceipt? Receipt)
{
    /// <summary>
    /// For <see cref="RecordWriteCommitDisposition.Replayed"/> and <see cref="RecordWriteCommitDisposition.Conflict"/>, the
    /// operation already accepted under the key exactly as stored, readable or not (the value
    /// <see cref="IRecordWriteReceiptReader.FindAsync"/> would return). It settles through the same rule as a lookup hit,
    /// so both paths answer one stored state alike; when it is absent the write refuses
    /// <c>records.write.receipt_unsupported</c> and discloses nothing.
    /// </summary>
    public RecordWriteCommittedOperation? Stored { get; init; }
}

/// <summary>A refused write: the ADR 0038 stage that refused, a stable code and RFC 6901 pointers. Never the body.</summary>
public sealed record RecordWriteRefusal(string Stage, string Code, IReadOnlyList<string> Pointers)
{
    /// <summary>The store's limit and observed bytes when a content refusal supplies them.</summary>
    public IReadOnlyDictionary<string, long> Detail { get; init; } = new Dictionary<string, long>();
}

/// <summary>A Records host transaction exposes the content session enlisted in that same physical transaction.</summary>
public interface IRecordContentTransaction
{
    /// <summary>The transaction's content bookkeeping participant; never an independently committed transaction.</summary>
    IContentBookkeepingSession ContentSession { get; }
}

/// <summary>A latest-knowledge effective piece of a committed ancestor, clipped to the requested interval.</summary>
/// <param name="Row">The committed row, never a caller-supplied body.</param>
/// <param name="From">Inclusive effective start.</param>
/// <param name="To">Exclusive effective end; null means unbounded.</param>
public sealed record RecordReferenceSegment(RecordWriteRow Row, DateTimeOffset From, DateTimeOffset? To);

/// <summary>Unavailable history is distinct from a known empty interval (ADR-0162 decision 5).</summary>
/// <param name="Available">False for switched-off, compacted or otherwise unavailable history.</param>
/// <param name="RowsRead">Ancestor rows examined, including superseded overlapping rows; at most the requested budget.</param>
/// <param name="Segments">Latest-knowledge pieces; gaps mean known absence only when Available is true.</param>
public sealed record RecordReferenceHistory(bool Available, int RowsRead, IReadOnlyList<RecordReferenceSegment> Segments);

/// <summary>
/// Committed reference reads enlisted in the prepared write's single write lock through commit or rollback.
/// Reads never re-enter that lock. Latest knowledge, not historical permission, governs (DES-0015).
/// </summary>
public interface IRecordReferenceTransaction
{
    /// <summary>Reads the logical identity's latest committed row in the exact tenant, regardless of effective coverage.</summary>
    ValueTask<RecordWriteRow?> FindReferenceAsync(string tenant, string recordId, CancellationToken cancellationToken = default);
    /// <summary>Splits the requested half-open period at effective boundaries using latest committed knowledge.</summary>
    ValueTask<RecordReferenceHistory> ReadParentHistoryAsync(string tenant, string recordId, DateTimeOffset from,
        DateTimeOffset? to, int rowBudget, CancellationToken cancellationToken = default);
}

/// <summary>
/// The outcome of one write: a receipt, or a refusal. A refusal persisted nothing, with one exception:
/// <c>records.write.receipt_unsupported</c> after the host's <see cref="RecordWriteCommitDisposition.Created"/> commit
/// returned a missing or foreign receipt. There the record, its operation identity, its audit and its authority snapshot
/// did commit, <see cref="RecordWriteOutcome.Decision"/> is null, and a retry with the same operation id settles from the stored operation.
/// </summary>
/// <param name="Receipt">The committed or original receipt; null when refused.</param>
/// <param name="Replayed">True when the receipt is an earlier commit's.</param>
/// <param name="Refusal">Why the write was refused; null when it returned a receipt. Nothing was persisted, except for the
/// receipt_unsupported refusal after a Created commit described above.</param>
/// <param name="Decision">The enforcing gate's own evidence for this call's authorization, allowed or denied, when it is not
/// already persisted, for the host to persist through its decision-trace plumbing (RW-1): a denial, a refusal after the gate
/// (except the one after a Created commit), a replay or a conflict. Null when the host's commit created the record, even if
/// it returned an unreadable receipt, because the same evidence was then committed in the same transaction as the record,
/// as its audit's <see cref="KernelAuditEvidence.AuthoritySnapshot"/>, and must not be appended again; also null when the
/// request never reached the gate or the gate's evidence named another context. Its target is the record id minted for
/// this attempt, which exists only if this call created it.</param>
public sealed record RecordWriteOutcome(RecordWriteReceipt? Receipt, bool Replayed, RecordWriteRefusal? Refusal,
    AuthorizationDecisionEvidence? Decision = null)
{
    /// <summary>
    /// True when the write returned a usable receipt: it committed now or replayed an earlier commit. False for every
    /// refusal, including <c>records.write.receipt_unsupported</c> after a Created commit, where the record did commit but
    /// no receipt naming the operation came back; a retry settles that operation from what was stored.
    /// </summary>
    public bool Committed => Refusal is null;
}

/// <summary>A direct temporal command; no accepted-command adoption is implied.</summary>
public enum RecordTemporalCommandKind
{
    /// <summary>Mint a new logical record.</summary>
    Create = 1,
    /// <summary>Append against an exact causal predecessor.</summary>
    Amend = 2,
}
/// <summary>The exact causal event observed by a caller.</summary>
/// <param name="Revision">Positive causal ordinal.</param>
/// <param name="Hash">Lowercase temporal binding hash.</param>
public sealed record RecordTemporalBasis(long Revision, string Hash);
/// <summary>A first person-declared effective interval.</summary>
/// <param name="RecordTypeId">Requested type.</param>
/// <param name="OperationId">Caller-scoped operation identity.</param>
/// <param name="Body">Candidate application fields.</param>
/// <param name="EffectiveFrom">Explicit inclusive start.</param>
/// <param name="EffectiveTo">Explicit exclusive end or infinity.</param>
/// <param name="Version">Optional publication selector.</param>
public sealed record RecordTemporalCreateRequest(string RecordTypeId, string OperationId,
    JsonObject Body, DateTimeOffset EffectiveFrom, DateTimeOffset? EffectiveTo, string? Version = null);
/// <summary>A causal supersession declaration.</summary>
/// <param name="RecordId">Exact logical target.</param>
/// <param name="OperationId">Caller-scoped operation identity.</param>
/// <param name="ExpectedPredecessor">Latest observed causal event.</param>
/// <param name="Body">Candidate application fields.</param>
/// <param name="EffectiveFrom">Explicit inclusive start.</param>
/// <param name="EffectiveTo">Explicit exclusive end or infinity.</param>
/// <param name="Reason">Exact nonblank justification.</param>
/// <param name="Version">Optional publication selector.</param>
public sealed record RecordTemporalAmendRequest(string RecordId, string OperationId,
    RecordTemporalBasis ExpectedPredecessor, JsonObject Body, DateTimeOffset EffectiveFrom,
    DateTimeOffset? EffectiveTo, string Reason, string? Version = null);
/// <summary>A computed maximal visible segment.</summary>
/// <param name="Revision">Contributing historical basis.</param>
/// <param name="EffectiveFrom">Computed UTC start.</param>
/// <param name="EffectiveTo">Computed UTC exclusive end or infinity.</param>
public sealed record RecordTemporalSupersededSegment(RecordTemporalBasis Revision,
    DateTimeOffset EffectiveFrom, DateTimeOffset? EffectiveTo);
/// <summary>Accepted effective and causal facts, distinct from gate time.</summary>
/// <param name="Revision">Positive causal ordinal.</param>
/// <param name="Predecessor">Previous causal event, or null on create.</param>
/// <param name="Supersedes">Computed segments in effective order.</param>
/// <param name="EffectiveFrom">Declared start including its original offset.</param>
/// <param name="EffectiveTo">Declared end or infinity.</param>
/// <param name="Reason">Exact amendment reason, or null on create.</param>
/// <param name="AuthorityRecordedAt">Acceptance stamp allocated inside the commit critical section.</param>
public sealed record RecordTemporalEvidence(long Revision, RecordTemporalBasis? Predecessor,
    IReadOnlyList<RecordTemporalSupersededSegment> Supersedes, DateTimeOffset EffectiveFrom,
    DateTimeOffset? EffectiveTo, string? Reason, DateTimeOffset AuthorityRecordedAt);
/// <summary>Original receipt and temporal integrity evidence.</summary>
/// <param name="Receipt">Unchanged seven gate-act facts.</param>
/// <param name="Temporal">Accepted temporal facts.</param>
/// <param name="BindingHash">Unkeyed local integrity hash.</param>
public sealed record RecordTemporalReceipt(RecordWriteReceipt Receipt, RecordTemporalEvidence Temporal, string BindingHash);
/// <summary>A committed storage version, not the public read projection.</summary>
/// <param name="Row">Committed application row.</param>
/// <param name="Temporal">Accepted temporal evidence.</param>
/// <param name="BindingHash">Temporal integrity hash.</param>
public sealed record RecordTemporalVersion(RecordWriteRow Row, RecordTemporalEvidence Temporal, string BindingHash);
/// <summary>A prepared declaration without caller-selected committed evidence.</summary>
/// <param name="Kind">Create or amendment.</param>
/// <param name="Row">Prepared row with its gate-act timestamp.</param>
/// <param name="ExpectedPredecessor">Amendment fence or null for create.</param>
/// <param name="EffectiveFrom">Explicit start.</param>
/// <param name="EffectiveTo">Explicit end or infinity.</param>
/// <param name="Reason">Amendment reason or null for create.</param>
public sealed record RecordTemporalWrite(RecordTemporalCommandKind Kind, RecordWriteRow Row,
    RecordTemporalBasis? ExpectedPredecessor, DateTimeOffset EffectiveFrom, DateTimeOffset? EffectiveTo, string? Reason);
/// <summary>Accepted state is never treated as an unaccepted operation.</summary>
/// <param name="IntentEncodingVersion">Original comparable encoding.</param>
/// <param name="IntentDigest">Original digest.</param>
/// <param name="Receipt">Original receipt when readable.</param>
public sealed record RecordTemporalCommittedOperation(string IntentEncodingVersion, string IntentDigest, RecordTemporalReceipt? Receipt);
/// <summary>Atomic temporal settlement.</summary>
public enum RecordTemporalCommitDisposition
{
    /// <summary>A new event was published.</summary>
    Created = 0,
    /// <summary>An accepted key was found; examine Stored.</summary>
    Replayed = 1,
    /// <summary>An accepted key was found; examine Stored.</summary>
    Conflict = 2,
    /// <summary>The causal fence does not match.</summary>
    BasisMismatch = 3,
    /// <summary>No temporal provenance exists for the target.</summary>
    UnsupportedLegacyBasis = 4,
    /// <summary>No explicit authority clock is configured.</summary>
    TemporalClockRequired = 5,
}
/// <summary>Atomic commit result.</summary>
/// <param name="Disposition">Actual settlement.</param>
/// <param name="Receipt">New receipt only on Created.</param>
public sealed record RecordTemporalCommit(RecordTemporalCommitDisposition Disposition, RecordTemporalReceipt? Receipt)
{
    /// <summary>Original accepted state only on replay or conflict.</summary>
    public RecordTemporalCommittedOperation? Stored { get; init; }
}
/// <summary>The integrated store's temporal prepared port.</summary>
public interface IRecordTemporalWritePort : IKernelPreparedTransactionPort<RecordTemporalWrite, RecordTemporalCommit>
{
    /// <summary>True only for an explicitly supplied authority clock.</summary>
    bool HasAuthorityClock { get; }
}
/// <summary>Local temporal settlement lookup without publication binding.</summary>
public interface IRecordTemporalReceiptReader
{
    /// <summary>Null means no accepted operation, never an unreadable accepted receipt.</summary>
    ValueTask<RecordTemporalCommittedOperation?> FindTemporalOperationAsync(
        RecordWriteOperationKey key, CancellationToken cancellationToken = default);
}
/// <summary>Typed producer outcomes, without new catalogue codes.</summary>
public enum RecordTemporalWriteStatus
{
    /// <summary>A new event was accepted.</summary>
    Created = 0,
    /// <summary>The original event was returned.</summary>
    Replayed = 1,
    /// <summary>An existing staged refusal.</summary>
    Refused = 2,
    /// <summary>Invalid declared temporal input.</summary>
    InvalidTemporalInput = 3,
    /// <summary>The selected publication does not opt in.</summary>
    PolicyNotEnabled = 4,
    /// <summary>The causal fence does not match.</summary>
    BasisMismatch = 5,
    /// <summary>The target has no temporal provenance.</summary>
    UnsupportedLegacyBasis = 6,
    /// <summary>No explicit accepting clock.</summary>
    TemporalClockRequired = 7,
    /// <summary>No explicit integrated temporal composition.</summary>
    TemporalStoreUnavailable = 8,
    /// <summary>Exact target not found.</summary>
    RecordNotFound = 9,
}
/// <summary>A lost Created receipt can refuse after persistence.</summary>
/// <param name="Status">Typed settlement.</param>
/// <param name="Receipt">Usable detached receipt.</param>
/// <param name="Refusal">Existing staged refusal only on Refused.</param>
/// <param name="Pointers">Fixed input pointers or the refusal pointers.</param>
/// <param name="Decision">Current enforcing evidence unless a Created commit persisted it.</param>
public sealed record RecordTemporalWriteOutcome(RecordTemporalWriteStatus Status, RecordTemporalReceipt? Receipt,
    RecordWriteRefusal? Refusal, IReadOnlyList<string> Pointers, AuthorizationDecisionEvidence? Decision = null)
{
    /// <summary>True only for a usable successful settlement.</summary>
    public bool Committed => Receipt is not null && Refusal is null
        && (Status is RecordTemporalWriteStatus.Created or RecordTemporalWriteStatus.Replayed);
}

/// <summary>
/// The versioned semantic intent of a record create (encoding <c>records-write-intent/1</c>, proposed for review). It is
/// the identity a retry is compared by, never the bytes that are validated or stored.
/// </summary>
/// <remarks>
/// <para>The intent is <c>S(version) S(record_type_id) (N | S(pin)) V(body)</c>. Values encode structurally:
/// <c>N</c> null; <c>T</c>/<c>F</c> booleans; <c>S</c>&lt;UTF-8 byte length&gt;<c>:</c>&lt;UTF-8 bytes&gt; strings;
/// <c>A</c>&lt;count&gt;<c>:</c> then elements in order; <c>O</c>&lt;count&gt;<c>:</c> then each member as a string key and
/// its value, keys ordered by their UTF-8 bytes. Numbers are exact: <c>Z</c> for any zero (so <c>-0</c> is <c>0</c>),
/// otherwise <c>D</c>, a sign, <c>&lt;length&gt;:</c>, the coefficient digits without leading or trailing zeros, then a
/// signed base-10 exponent and <c>;</c>. So <c>3</c>, <c>3.0</c> and <c>3e0</c> are one value and the string
/// <c>"3"</c> is another. Counts and lengths are decimal without leading zeros.</para>
/// <para>No number is converted to binary64, and an exponent is never expanded or parsed at arbitrary precision: the
/// written exponent's leading zeros are skipped, and one with more than 18 significant digits (a magnitude of 10^18 or
/// more) has no intent and throws <see cref="FormatException"/>, which a create refuses as
/// <c>entity.validation.body_invalid</c> before any lookup. The bound is lexical, on the exponent as written, whatever
/// the significand (so <c>0e1000000000000000000</c> refuses too); every number within it encodes exactly, and its
/// normalized exponent may pass 10^18 by the significand's own digit counts. Encoding costs time and memory linear in
/// the lexeme.</para>
/// </remarks>
public static partial class RecordWriteIntent
{
    /// <summary>The encoding version this producer writes and the only one it compares.</summary>
    public const string EncodingVersion = "records-write-intent/1";

    // UTF-8 that throws on a lone surrogate instead of substituting U+FFFD; the operation id bound measures with it too.
    internal static readonly UTF8Encoding Strict = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    // The most significant digits a written exponent may have: its magnitude is below 10^18, so it and the normalized
    // exponent fit a long exactly. A longer one has no intent (FormatException; a create refuses it as body_invalid).
    private const int MaxExponentDigits = 18;

    /// <summary>Encodes one create's intent: version, Record Type, pin (or none) and body.</summary>
    public static byte[] Encode(string recordTypeId, string? version, JsonObject body)
    {
        ArgumentNullException.ThrowIfNull(recordTypeId);
        ArgumentNullException.ThrowIfNull(body);
        var output = new ArrayBufferWriter<byte>();
        WriteString(output, EncodingVersion);
        WriteString(output, recordTypeId);
        if (version is null) Write(output, "N");
        else WriteString(output, version);
        WriteValue(output, body);
        return output.WrittenSpan.ToArray();
    }

    /// <summary>Encodes one JSON value under this grammar.</summary>
    public static byte[] EncodeValue(JsonNode? value)
    {
        var output = new ArrayBufferWriter<byte>();
        WriteValue(output, value);
        return output.WrittenSpan.ToArray();
    }

    /// <summary>The intent digest: lowercase hexadecimal SHA-256 of the encoding.</summary>
    public static string Digest(ReadOnlySpan<byte> encoding) => Convert.ToHexStringLower(SHA256.HashData(encoding));

    private static void WriteValue(ArrayBufferWriter<byte> output, JsonNode? node)
    {
        switch (node)
        {
            case null:
                Write(output, "N");
                break;
            case JsonObject members:
                var keyed = members.Select(member => (Key: Strict.GetBytes(member.Key), member.Value)).ToArray();
                Array.Sort(keyed, (left, right) => left.Key.AsSpan().SequenceCompareTo(right.Key));
                Write(output, "O" + keyed.Length.ToString(CultureInfo.InvariantCulture) + ":");
                foreach (var (key, value) in keyed)
                {
                    WriteFramed(output, key);
                    WriteValue(output, value);
                }
                break;
            case JsonArray items:
                Write(output, "A" + items.Count.ToString(CultureInfo.InvariantCulture) + ":");
                foreach (var item in items) WriteValue(output, item);
                break;
            case JsonValue value:
                switch (value.GetValueKind())
                {
                    case JsonValueKind.String:
                        WriteString(output, value.TryGetValue<string>(out var text) ? text : JsonNode.Parse(value.ToJsonString())!.GetValue<string>());
                        break;
                    case JsonValueKind.Number:
                        WriteNumber(output, value.TryGetValue<JsonElement>(out var element) ? element.GetRawText() : value.ToJsonString());
                        break;
                    case JsonValueKind.True:
                        Write(output, "T");
                        break;
                    case JsonValueKind.False:
                        Write(output, "F");
                        break;
                    case JsonValueKind.Null:
                        Write(output, "N");
                        break;
                    default:
                        WriteValue(output, JsonNode.Parse(value.ToJsonString()));
                        break;
                }
                break;
        }
    }

    private static void WriteNumber(ArrayBufferWriter<byte> output, string lexeme)
    {
        if (!JsonNumber().IsMatch(lexeme)) throw new FormatException("The value is not a JSON number.");
        var number = lexeme.AsSpan();
        var negative = number[0] == '-';
        if (negative) number = number[1..];
        var exponentAt = number.IndexOfAny('e', 'E');
        var exponent = exponentAt < 0 ? 0L : WrittenExponent(number[(exponentAt + 1)..]);
        var significand = exponentAt < 0 ? number : number[..exponentAt];
        var point = significand.IndexOf('.');
        var fraction = point < 0 ? ReadOnlySpan<char>.Empty : significand[(point + 1)..];
        var digits = string.Concat(point < 0 ? significand : significand[..point], fraction).TrimStart('0');
        if (digits.Length == 0)
        {
            Write(output, "Z");
            return;
        }
        var coefficient = digits.TrimEnd('0');
        // |exponent| < 10^18 and both lengths are below 2^31, so this is exact in a long.
        var power = checked(exponent - fraction.Length + (digits.Length - coefficient.Length));
        Write(output, "D" + (negative ? "-" : "+") + coefficient.Length.ToString(CultureInfo.InvariantCulture) + ":" + coefficient
            + (power < 0 ? "-" : "+") + (power < 0 ? -power : power).ToString(CultureInfo.InvariantCulture) + ";");
    }

    // The written exponent: an optional sign, then ASCII digits (the lexeme already matched JsonNumber). Leading zeros
    // are skipped at the cost of their own digits; more than MaxExponentDigits significant digits refuses before any
    // arithmetic, so no arbitrary-precision parse ever runs and the accumulator cannot overflow.
    private static long WrittenExponent(ReadOnlySpan<char> written)
    {
        var negative = written[0] == '-';
        if (written[0] is '-' or '+') written = written[1..];
        var significant = written.TrimStart('0');
        if (significant.Length > MaxExponentDigits) throw new FormatException("The exponent is outside the encodable range.");
        var magnitude = 0L;
        foreach (var digit in significant) magnitude = magnitude * 10 + (digit - '0');
        return negative ? -magnitude : magnitude;
    }

    private static void WriteString(ArrayBufferWriter<byte> output, string value) => WriteFramed(output, Strict.GetBytes(value));

    private static void WriteFramed(ArrayBufferWriter<byte> output, byte[] utf8)
    {
        Write(output, "S" + utf8.Length.ToString(CultureInfo.InvariantCulture) + ":");
        output.Write(utf8);
    }

    private static void Write(ArrayBufferWriter<byte> output, string ascii) => output.Write(Encoding.ASCII.GetBytes(ascii));

    [GeneratedRegex(@"\A-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?\z", RegexOptions.CultureInvariant)]
    private static partial Regex JsonNumber();
}

/// <summary>
/// The host decider contract for a Records create (decision D1, plan W9 and W10): the one request
/// <see cref="RecordWriteOperation.CreateAsync"/> sends to <see cref="IAuthorizationDecider"/> for a create, and what a
/// conforming host adapter must decide on it. Platform calculates no verdict (the AccessDecider fence); it states the
/// question, and it enforces only the type-level rule that needs no verdict (a <c>form_only</c> or <c>engine</c> bound
/// revision admits no direct create).
/// </summary>
/// <remarks>
/// <para><b>What Platform sends, exactly once per call, before any other stage:</b> operation <see cref="Act"/>,
/// the authenticated principal and ambient tenant, an <see cref="AccessRecord"/> of kind <see cref="RecordKind"/> whose id
/// is the record id minted for this attempt, whose <see cref="AccessRecord.RecordTypeId"/> is the requested Record Type,
/// and whose <see cref="AccessRecord.Fields"/> are empty, and the act instant. The request carries no version pin, no
/// creation role and no form: a pinned create is decided on the type, not on the pinned version.</para>
/// <para><b>What a conforming adapter decides:</b> it reads the type's published head policy through
/// <see cref="RecordTypeDefinitionStore.GetCreationPolicyAsync"/> (version null) and allows only when that policy is
/// <see cref="RecordCreationGate.Role"/> and the principal holds its <c>creation_role_id</c> in the tenant; it denies a
/// <c>form_only</c> or <c>engine</c> head, an unpublished type and a principal in an engine or reserved namespace
/// (W10). Its evidence copies the request, so it names the same typed target.</para>
/// <para><b>Consequences, accepted as the lead convention (E4):</b> the newest publication's creation policy governs
/// every create of the type. A pin to an older version whose role differs is decided under the head's role, so a holder
/// of the head's role creates a record bound to the older version, and a holder of only the older version's role is
/// denied. A pin to an older <c>role</c> version under a <c>form_only</c> head is denied by the adapter; a pin to a
/// <c>form_only</c> version under a <c>role</c> head is refused by Platform at bind.</para>
/// <para><b>L152 (role-gated creation) is therefore met only when a W10 adapter honours this contract.</b> Platform tests
/// that use a role-aware fixture decider prove the contract's specification, not production enforcement.</para>
/// </remarks>
public static class RecordCreationAuthorization
{
    /// <summary>The act a Records create is decided under, the API gate's spelling.</summary>
    public const string Act = "records:write";

    /// <summary>The access record kind of a Records create's target.</summary>
    public const string RecordKind = "record";

    /// <summary>The dedicated act for an authenticated host preserving an admitted authoritative identity.</summary>
    public const string HostProvisioningAct = "records:provision-identity";

    /// <summary>The gate's trusted source fact on a provisioning request, supplied by the host path.</summary>
    public const string HostIdentitySourceFact = "identity_source";
}

/// <summary>
/// The first public Records write (T-616, DES-0015 section 3): one record create of a published Record Type.
/// It authorizes through the host's sole gate, then settles a committed operation from its stored receipt, or binds the
/// Record Type, validates the submitted bytes against that schema and commits the record, its operation identity and its
/// audit once through <see cref="KernelTransactionBoundary"/>.
/// </summary>
/// <remarks>
/// <para>The gate decides every call first, a replay included, so a denial discloses no receipt and no conflict and
/// reaches no lookup, binder, registry or store. An empty, over-long (more than 255 UTF-8 bytes) or non-text operation
/// id then refuses <c>records.write.operation_id_invalid</c> at <c>/operation_id</c> before any lookup. An operation is
/// looked up by tenant, authenticated caller and operation id. A committed one is never re-executed or written again:
/// another intent (a changed body, Record Type or explicit pin) conflicts, the same intent returns its original receipt
/// with its original binding, and a missing or foreign receipt, or a stored encoding version this producer does not
/// write, refuses without disclosing anything.</para>
/// <para>A first-seen operation binds the explicit pin or, when unpinned, the published head, so a newer publication
/// governs the next new write (RW-6). It validates the body with its numbers exactly as submitted; the intent's numeric
/// normalization never reaches the validator or the store. An unpublished, unknown-version or no-longer-admissible type,
/// and a schema the registry does not hold, refuse <c>entity.validation.schema_unknown</c> (RW-3); a body the schema
/// refuses persists nothing (RW-2); a registry fault, timeout or cancellation propagates after rollback (RW-5). The
/// atomic stage of the operation identity arbitrates concurrent first writes. The gate is asked once. A create commits
/// the gate's own decision evidence as its audit's <see cref="KernelAuditEvidence.AuthoritySnapshot"/>, atomically with
/// the record; every other outcome returns it as <see cref="RecordWriteOutcome.Decision"/> for the host's trace plumbing.</para>
/// <para>Creation policy (decision D1, K9, plan W2/W9): the gate is asked for a typed target, the requested Record Type
/// (<see cref="AccessRecord.RecordTypeId"/>), under the contract <see cref="RecordCreationAuthorization"/> states for the
/// host's decider. The evidence must name the same type. Independently of the decider, the bound revision's own policy is
/// enforced before anything is staged: this entry is a principal's direct create, so a <c>form_only</c> type refuses
/// <c>records.write.form_only</c> and an <c>engine</c> type refuses <c>records.write.engine_only</c>, whatever the gate
/// answered and whatever form metadata a caller had. Both refuse in the bind stage (ADR 0038 order authorize, bind, ...)
/// at <c>/record_type_id</c>, because the refusing fact is a property of the bound revision, not of the principal: the
/// returned <see cref="RecordWriteOutcome.Decision"/> is the authorize stage's own verdict on the typed act, exactly as
/// for <c>entity.validation.schema_unknown</c> at bind, and no refusal is ever reported in the authorize stage beside an
/// allowed decision (DES-0032: the trace equals enforcement). A form invoking a <c>role</c> type's create uses this same operation and adds no
/// creation gate. The form-origin entry for <c>form_only</c> types is <see cref="CompleteAcceptedAsync"/> (plan W8,
/// ADR-0110): it completes a durably accepted command as the host's worker, keyed by the submitter and the original
/// operation id. React (ADR-0038, ADR 0124 decisions 2 and 3) runs after commit and outside the write: the committed journal
/// is the outbox Records publishes <see cref="RecordCommittedEvent"/> from, and a reaction's work is a new record through
/// <see cref="CreateReactionAsync"/>, never a change to the record it reacts to.</para>
/// </remarks>
public sealed partial class RecordWriteOperation
{
    private const string WriteAct = RecordCreationAuthorization.Act;
    private const string RecordKind = RecordCreationAuthorization.RecordKind;
    private const string AuthorizeStage = "authorize";
    private const string BindStage = "bind";
    private const string MutateStage = "mutate";
    private const string ValidateStage = "validate";
    private const string CommitStage = "commit";
    private const string SchemaUnknown = "entity.validation.schema_unknown";
    private const string BodyInvalid = "entity.validation.body_invalid";
    // D6 (approved 2026-10-10): the only codes for these conditions; a host maps them and adds no competing code.
    private const string ReplayConflict = "records.write.replay_conflict";
    private const string ReceiptUnsupported = "records.write.receipt_unsupported";
    // RFC 6901 pointer to the request's operation id member, as the Records grammar spells it on the wire.
    private const string OperationIdPointer = "/operation_id";
    // D6: an operation id is nonempty and at most 255 UTF-8 bytes, taken exactly as sent.
    private const string OperationIdInvalid = "records.write.operation_id_invalid";
    private const int MaxOperationIdBytes = 255;
    // K9 (approved 2026-10-10): a principal's direct create of a type whose creation gate admits no such create. The
    // spellings are proposed for owner review.
    private const string FormOnlyCreation = "records.write.form_only";
    private const string EngineOnlyCreation = "records.write.engine_only";
    private const string RecordTypePointer = "/record_type_id";
    private const string HostIdentityRequired = "records.write.host_identity_required";
    private const string HostIdentityNotAdmitted = "records.write.host_identity_not_admitted";
    private const string HostIdentityCollision = "records.write.host_identity_collision";
    private const string HostIdentityStoreUnavailable = "records.write.host_identity_store_unavailable";
    private const string HostProvisioningOrigin = "host-provisioning:";
    // ADR-0110 (accepted 2026-10-12; the terminal-state and binding-mismatch names are open item 7): an accepted
    // command whose binding does not hold, one without its persisted acceptance evidence, and one whose bound type is
    // no longer form_only. Provisional spellings (open item 7, accepted as provisional 2026-10-12); a host maps them and
    // adds no competing code (D6).
    private const string BindingMismatch = "records.command.binding_mismatch";
    private const string NotAccepted = "records.command.not_accepted";
    private const string CreationGateChanged = "records.command.creation_gate_changed";

    private static readonly IReadOnlyDictionary<string, JsonNode?> NoFields = new Dictionary<string, JsonNode?>().AsReadOnly();

    internal const string PartyRecordTypeId = "platform.party";
    private static readonly ReadOnlyDictionary<string, string> HostIdentitySources =
        new Dictionary<string, string>(StringComparer.Ordinal) { [PartyRecordTypeId] = "People" }.AsReadOnly();

    internal static bool AdmitsHostIdentity(string recordTypeId, string source)
        => HostIdentitySources.TryGetValue(recordTypeId, out var admitted)
            && StringComparer.Ordinal.Equals(admitted, source);

    // ADR 0111 and ADR 0219: ordinary creates mint opaque UUIDv7 records, and clients never supply their ids.
    private static string MintRecordId() => Guid.CreateVersion7().ToString("N");

    private readonly AccessProvider _access;
    private readonly RecordTypeDefinitionStore _recordTypes;
    private readonly ISchemaRegistry _registry;
    private readonly IKernelPreparedTransactionPort<RecordWriteRow, RecordWriteCommit> _port;
    private readonly IRecordWriteReceiptReader _receipts;
    private readonly TimeProvider _clock;
    private readonly IFieldKindRuntime _fieldKinds;
    private readonly IFieldDomainRuntime _fieldDomains;

    private readonly IRecordTemporalWritePort? _temporalPort;
    private readonly IRecordTemporalReceiptReader? _temporalReceipts;
    private readonly IRecordTemporalReadStore? _temporalRecords;

    /// <summary>
    /// Composes the existing producers. <paramref name="registry"/> must be the registry
    /// <paramref name="recordTypes"/> registers into; any other refuses every new write as an unknown schema.
    /// <paramref name="receipts"/> must read the store <paramref name="port"/> commits to.
    /// The mandatory field runtimes replace the former six-argument constructor (a source and binary break).
    /// The host must use the same admitted kind registry as the Record Type compiler.
    /// </summary>
    /// <param name="access">The enforcing authorization provider.</param>
    /// <param name="recordTypes">The published Record Type binder.</param>
    /// <param name="registry">The binder's schema registry.</param>
    /// <param name="port">The atomic operation, row and audit transaction port.</param>
    /// <param name="receipts">The same store's committed-operation reader.</param>
    /// <param name="clock">The authority and audit clock.</param>
    /// <param name="fieldKinds">The compiler's admitted field-kind runtime.</param>
    /// <param name="fieldDomains">The runtime over complete tenant sources and the executor's read authority.</param>
    public RecordWriteOperation(AccessProvider access, RecordTypeDefinitionStore recordTypes, ISchemaRegistry registry,
        IKernelPreparedTransactionPort<RecordWriteRow, RecordWriteCommit> port, IRecordWriteReceiptReader receipts, TimeProvider clock,
        IFieldKindRuntime fieldKinds, IFieldDomainRuntime fieldDomains)
    {
        ArgumentNullException.ThrowIfNull(access);
        ArgumentNullException.ThrowIfNull(recordTypes);
        ArgumentNullException.ThrowIfNull(registry);
        ArgumentNullException.ThrowIfNull(port);
        ArgumentNullException.ThrowIfNull(receipts);
        ArgumentNullException.ThrowIfNull(clock);
        ArgumentNullException.ThrowIfNull(fieldKinds);
        ArgumentNullException.ThrowIfNull(fieldDomains);
        _access = access;
        _recordTypes = recordTypes;
        _registry = registry;
        _port = port;
        _receipts = receipts;
        _clock = clock;
        _fieldKinds = fieldKinds;
        _fieldDomains = fieldDomains;
    }

    /// <summary>Explicitly composes temporal methods over the same integrated store.</summary>
    /// <param name="access">Enforcing current access provider.</param>
    /// <param name="recordTypes">Immutable publication binder.</param>
    /// <param name="registry">The binder's registry.</param>
    /// <param name="port">Ordinary prepared port on the integrated store.</param>
    /// <param name="receipts">Ordinary receipt reader on that same object.</param>
    /// <param name="clock">Operation gate-act clock.</param>
    /// <param name="fieldKinds">Admitted field-kind runtime.</param>
    /// <param name="fieldDomains">Field-domain runtime.</param>
    /// <param name="temporalPort">Temporal prepared port on that same object.</param>
    /// <param name="temporalReceipts">Temporal receipt reader on that same object.</param>
    /// <param name="temporalRecords">Bounded target/history reader on that same object.</param>
    public RecordWriteOperation(AccessProvider access, RecordTypeDefinitionStore recordTypes,
        ISchemaRegistry registry, IKernelPreparedTransactionPort<RecordWriteRow, RecordWriteCommit> port,
        IRecordWriteReceiptReader receipts, TimeProvider clock, IFieldKindRuntime fieldKinds,
        IFieldDomainRuntime fieldDomains, IRecordTemporalWritePort temporalPort,
        IRecordTemporalReceiptReader temporalReceipts, IRecordTemporalReadStore temporalRecords)
        : this(access, recordTypes, registry, port, receipts, clock, fieldKinds, fieldDomains)
    {
        ArgumentNullException.ThrowIfNull(temporalPort);
        ArgumentNullException.ThrowIfNull(temporalReceipts);
        ArgumentNullException.ThrowIfNull(temporalRecords);
        if (!ReferenceEquals(port, receipts) || !ReferenceEquals(port, temporalPort)
            || !ReferenceEquals(port, temporalReceipts) || !ReferenceEquals(port, temporalRecords))
            throw new ArgumentException("Temporal storage interfaces must reference the same store.", nameof(temporalPort));
        _temporalPort = temporalPort;
        _temporalReceipts = temporalReceipts;
        _temporalRecords = temporalRecords;
    }

    /// <summary>
    /// The pinned closure the bound Record Types' derived fields resolve their calculations through (ADR 0124 decision 1,
    /// rules-ck-23), as a Layout host composes its <c>show_when</c> predicates. Null composes none, so a write to a type with a
    /// derived field refuses in the mutate stage with <c>records.mutate.calculation_unresolved</c>.
    /// </summary>
    public PinnedClosure? Calculations { get; init; }

    /// <summary>The field runtime over the same store and limits the schema compiler binds.</summary>
    public AttachmentFieldRuntime? Attachments { get; init; }

    /// <summary>Creates a new logical record with an explicitly declared business interval.</summary>
    public ValueTask<RecordTemporalWriteOutcome> CreateEffectiveAsync(RecordWriteScope scope,
        RecordTemporalCreateRequest request, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(request.Body);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.RecordTypeId);
        return TemporalWriteAsync(scope, RecordTemporalCommandKind.Create, request.RecordTypeId, null,
            request.OperationId, null, request.Body, request.EffectiveFrom, request.EffectiveTo, null,
            request.Version, cancellationToken);
    }

    /// <summary>Appends an immutable amendment against the exact observed causal head.</summary>
    /// <remarks>The gate decides first, on an untyped request naming the record id, before any store read. A decider that
    /// scopes an amend by Record Type resolves the record itself; a denied caller learns nothing about whether it exists.</remarks>
    public ValueTask<RecordTemporalWriteOutcome> AmendAsync(RecordWriteScope scope,
        RecordTemporalAmendRequest request, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(request.Body);
        ArgumentNullException.ThrowIfNull(request.ExpectedPredecessor);
        ArgumentNullException.ThrowIfNull(request.Reason);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.RecordId);
        return TemporalWriteAsync(scope, RecordTemporalCommandKind.Amend, null, request.RecordId,
            request.OperationId, request.ExpectedPredecessor, request.Body, request.EffectiveFrom, request.EffectiveTo,
            request.Reason, request.Version, cancellationToken);
    }

    private async ValueTask<RecordTemporalWriteOutcome> TemporalWriteAsync(RecordWriteScope scope,
        RecordTemporalCommandKind kind, string? type, string? target, string operationId, RecordTemporalBasis? basis,
        JsonObject suppliedBody, DateTimeOffset from, DateTimeOffset? to, string? reason, string? version,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.Tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.ActorId);
        ArgumentNullException.ThrowIfNull(operationId);
        ct.ThrowIfCancellationRequested();
        if (_temporalPort is null || _temporalReceipts is null || _temporalRecords is null)
            return TemporalStatus(RecordTemporalWriteStatus.TemporalStoreUnavailable);
        // Detach caller-owned values before the asynchronous gate can yield. Cloning is not validation:
        // even a clone failure is refused only after the gate allows, so a denial reveals no shape detail.
        var bodySnapshot = SnapshotBody(suppliedBody);
        var instant = _clock.GetUtcNow();
        var recordId = target ?? MintRecordId();
        // RW-1 and the owner's ruling of 2026-11-05 (T-616, "Option A"): an amend is decided before any read, on an untyped
        // request naming only the record id. Nothing the gate sees or answers depends on whether the record exists, so a
        // caller it denies cannot tell a missing record from one it may not amend (CWE-203). A create is typed by the
        // requested Record Type (RecordCreationAuthorization). The gate never sees caller values, on any kind: AccessRecord
        // facts come from the tenant-bound record reader (CWE-807), and the mutate stage may replace what the caller sent.
        // Value conditions on the record belong to the Rules stage, which judges the final candidate.
        var access = await _access.CheckWithEvidenceAsync(new AccessRequest(WriteAct, scope.ActorId, scope.Tenant,
            new AccessRecord(scope.Tenant, RecordKind, recordId, NoFields) { RecordTypeId = type }, instant), ct).ConfigureAwait(false);
        if (!access.Check.Allowed)
            return TemporalRefused(new(AuthorizeStage, access.Check.Reason, [])) with { Decision = access.Evidence };
        var evidence = access.Evidence ?? throw new InvalidOperationException("The gate allowed without its evidence.");
        if (kind == RecordTemporalCommandKind.Create && HostIdentitySources.ContainsKey(type!))
            return TemporalRefused(new(BindStage, HostIdentityRequired, [RecordTypePointer])) with { Decision = evidence };
        // RW-1 / records-eng-2: request-shape refusals follow the gate, before any store read.
        // Compose the current decision once, for every shape refusal, without duplicating evidence plumbing.
        RecordTemporalWriteOutcome? ShapeRefusal()
        {
            if (!IsOperationId(operationId)) return TemporalRefused(new(ValidateStage, OperationIdInvalid, [OperationIdPointer]));
            if (to is { } end && end.UtcTicks <= from.UtcTicks)
                return TemporalStatus(RecordTemporalWriteStatus.InvalidTemporalInput, "/effective_to");
            if (kind == RecordTemporalCommandKind.Amend && (basis is null || basis.Revision <= 0 || basis.Revision == long.MaxValue
                || !RecordWriteJournalBinding.IsHash(basis.Hash)))
                return TemporalStatus(RecordTemporalWriteStatus.InvalidTemporalInput, "/expected_predecessor");
            if (kind == RecordTemporalCommandKind.Amend && TemporalBlank(reason))
                return TemporalStatus(RecordTemporalWriteStatus.InvalidTemporalInput, "/reason");
            if (version is not null && TemporalBlank(version))
                return TemporalStatus(RecordTemporalWriteStatus.InvalidTemporalInput, "/version");
            if (bodySnapshot is not { } snapshot) return TemporalRefused(new(ValidateStage, BodyInvalid, []));
            try
            {
                _ = RecordWriteIntent.Encode(type ?? "temporal-target", version, snapshot);
                _ = RecordWriteIntent.Strict.GetByteCount(scope.Tenant);
                _ = RecordWriteIntent.Strict.GetByteCount(scope.ActorId);
                if (target is not null) _ = RecordWriteIntent.Strict.GetByteCount(target);
                if (version is not null) _ = RecordWriteIntent.Strict.GetByteCount(version);
                if (reason is not null) _ = RecordWriteIntent.Strict.GetByteCount(reason);
            }
            catch (Exception error) when (error is EncoderFallbackException or InvalidOperationException or FormatException or ArgumentException)
            { return TemporalRefused(new(ValidateStage, BodyInvalid, [])); }
            return null;
        }
        if (ShapeRefusal() is { } shapeRefusal) return shapeRefusal with { Decision = evidence };
        var body = bodySnapshot!; // ShapeRefusal accepted the detached snapshot, including its encoding.
        basis = basis is null ? null : new(basis.Revision, basis.Hash);
        var key = new RecordWriteOperationKey(scope.Tenant, scope.ActorId, operationId);
        RecordTemporalTarget? metadata = null;
        if (kind == RecordTemporalCommandKind.Amend)
        {
            metadata = await _temporalRecords.FindTemporalTargetAsync(scope.Tenant, target!, ct).ConfigureAwait(false);
            if (metadata is null) return TemporalStatus(RecordTemporalWriteStatus.RecordNotFound, "/record_id") with { Decision = evidence };
            if (TemporalBlank(metadata.RecordTypeId)) throw new InvalidOperationException("The temporal target has no type.");
            type = metadata.RecordTypeId;
        }
        string digest;
        try
        {
            digest = RecordWriteIntent.Digest(RecordTemporalJournalBinding.EncodeIntent(scope.Tenant, type!, kind,
                target, basis, from, to, reason, version, body));
        }
        catch (Exception error) when (error is EncoderFallbackException or InvalidOperationException or FormatException or OverflowException)
        { return TemporalRefused(new(ValidateStage, BodyInvalid, [])) with { Decision = evidence }; }
        var prior = await _temporalReceipts.FindTemporalOperationAsync(key, ct).ConfigureAwait(false);
        if (prior is not null) return SettleTemporal(prior, key, type!, target, digest) with { Decision = evidence };
        if (metadata is { IsTemporal: false })
            return TemporalStatus(RecordTemporalWriteStatus.UnsupportedLegacyBasis, "/record_id") with { Decision = evidence };
        if (!_temporalPort.HasAuthorityClock)
            return TemporalStatus(RecordTemporalWriteStatus.TemporalClockRequired) with { Decision = evidence };
        RecordTypeDefinitionStore.RecordTemporalPublication? selected;
        try { selected = await _recordTypes.ResolveTemporalPublicationAsync(scope.Tenant, type!, version, ct).ConfigureAwait(false); }
        catch (DefinitionRefusalException) { selected = null; }
        if (selected is null) return TemporalRefused(new(BindStage, SchemaUnknown, [])) with { Decision = evidence };
        if (!selected.PolicyEnabled)
            return TemporalStatus(RecordTemporalWriteStatus.PolicyNotEnabled, "/amendment_policy", "/history_policy") with { Decision = evidence };
        var publication = selected.Publication;
        var definition = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication.Revision.Document.BodyJson));
        if (kind == RecordTemporalCommandKind.Create)
        {
            var refusal = CreationRefusal(RecordCreationPolicy.Of(definition).Gate, false);
            if (refusal is not null) return TemporalRefused(refusal.Refusal!) with { Decision = evidence };
        }
        var candidate = (JsonObject)body.DeepClone();
        var contentPort = new ContentPreparedPort<RecordTemporalWrite, RecordTemporalCommit>(_temporalPort);
        try
        {
            var transaction = await KernelTransactionBoundary.ExecutePreparedAsync(async token =>
            {
                var lockedReferences = await ResolveAttachmentsAsync(definition, candidate, scope.Tenant, scope.ActorId, null, null, recordId, operationId,
                    digest, instant, evidence, contentPort.Session, basis, token).ConfigureAwait(false);
                if (Mutate(definition, candidate, instant, out var derived) is { } mutateRefusal)
                    throw new RefusedWriteException(mutateRefusal);
                candidate = derived;
                ValidateDerivedAttachments(definition, candidate, lockedReferences);
                ValidateRequiredConditions(definition, candidate, instant, token);
                var submitted = Submitted(candidate);
                SchemaValidationResult validation;
                try { validation = await _registry.ValidateAsync(publication.Schema.Id, submitted, token).ConfigureAwait(false); }
                catch (SchemaNotFoundException) { throw new RefusedWriteException(new(ValidateStage, SchemaUnknown, [])); }
                if (!validation.IsValid) throw new RefusedWriteException(new(ValidateStage, BodyInvalid, Pointers(validation)));
                using (var parsed = JsonDocument.Parse(submitted))
                {
                    await ValidateBoundValuesAsync(definition, parsed.RootElement,
                        new(Harborline.Foundation.Assets.Common.TenantId.FromString(scope.Tenant), scope.ActorId), token).ConfigureAwait(false);
                }
                await ValidateReferencesAsync(definition, candidate, scope.Tenant, recordId, from, to,
                    contentPort.References, token).ConfigureAwait(false);
                var row = new RecordWriteRow(scope.Tenant, recordId, type!, publication.Revision.Document.Version,
                    publication.Revision.Digest, publication.Schema.Id, scope.ActorId, operationId, version,
                    RecordTemporalJournalBinding.IntentEncodingVersion, digest, submitted, instant)
                    { PublicationVersionId = publication.Revision.Document.VersionId };
                RecordWriteJournalBinding.ValidatePublication(row, publication);
                return new KernelCommand<RecordTemporalWrite>(new(recordId, key.IdempotencyKey, digest),
                    new(kind, row, basis, from, to, reason),
                    new(Guid.NewGuid().ToString("N"), scope.ActorId, instant, AuditPayload(row))
                        { AuthoritySnapshot = AuthoritySnapshotOf(evidence) });
            }, contentPort, ct).ConfigureAwait(false);
            var commit = transaction.Value ?? throw new InvalidOperationException(transaction.Refusal?.Code ?? "The temporal transaction did not return a result.");
            var outcome = SettleTemporalCommit(commit, key, type!, target, digest);
            return commit.Disposition == RecordTemporalCommitDisposition.Created ? outcome : outcome with { Decision = evidence };
        }
        catch (RefusedWriteException refusal) { return TemporalRefused(refusal.Refusal) with { Decision = evidence }; }
        catch (ContentRefusedException refusal)
        {
            return await RecoverTemporalContentRefusalAsync(refusal, key, type!, target, digest, evidence, ct).ConfigureAwait(false);
        }
    }

    private static RecordTemporalWriteOutcome SettleTemporalCommit(RecordTemporalCommit commit,
        RecordWriteOperationKey key, string type, string? target, string digest)
    {
        switch (commit.Disposition)
        {
            case RecordTemporalCommitDisposition.Created:
                if (commit.Stored is not null) throw new InvalidOperationException("A Created result contains prior state.");
                return UsableTemporalReceipt(commit.Receipt, key, type, target)
                    ? new(RecordTemporalWriteStatus.Created, DetachTemporalReceipt(commit.Receipt!), null, Array.Empty<string>())
                    : TemporalRefused(new(CommitStage, ReceiptUnsupported, []));
            case RecordTemporalCommitDisposition.Replayed:
            case RecordTemporalCommitDisposition.Conflict:
                if (commit.Receipt is not null) throw new InvalidOperationException("A replay result contains a new receipt.");
                return commit.Stored is null ? TemporalRefused(new(CommitStage, ReceiptUnsupported, []))
                    : SettleTemporal(commit.Stored, key, type, target, digest);
            case RecordTemporalCommitDisposition.BasisMismatch:
            case RecordTemporalCommitDisposition.UnsupportedLegacyBasis:
            case RecordTemporalCommitDisposition.TemporalClockRequired:
                if (commit.Receipt is not null || commit.Stored is not null)
                    throw new InvalidOperationException("A non-writing result contains accepted state.");
                return commit.Disposition switch
                {
                    RecordTemporalCommitDisposition.BasisMismatch => TemporalStatus(RecordTemporalWriteStatus.BasisMismatch, "/expected_predecessor"),
                    RecordTemporalCommitDisposition.UnsupportedLegacyBasis => TemporalStatus(RecordTemporalWriteStatus.UnsupportedLegacyBasis, "/record_id"),
                    _ => TemporalStatus(RecordTemporalWriteStatus.TemporalClockRequired),
                };
            default: throw new InvalidOperationException("The temporal commit status is unknown.");
        }
    }

    private static RecordTemporalWriteOutcome SettleTemporal(RecordTemporalCommittedOperation stored,
        RecordWriteOperationKey key, string type, string? target, string digest)
    {
        if (stored.IntentEncodingVersion != RecordTemporalJournalBinding.IntentEncodingVersion
            || !RecordWriteJournalBinding.IsHash(stored.IntentDigest) || !RecordWriteJournalBinding.IsHash(digest))
            return TemporalRefused(new(CommitStage, ReceiptUnsupported, []));
        if (!string.Equals(stored.IntentDigest, digest, StringComparison.Ordinal))
            return TemporalRefused(new(CommitStage, ReplayConflict, [OperationIdPointer]));
        return UsableTemporalReceipt(stored.Receipt, key, type, target)
            ? new(RecordTemporalWriteStatus.Replayed, DetachTemporalReceipt(stored.Receipt!), null, Array.Empty<string>())
            : TemporalRefused(new(CommitStage, ReceiptUnsupported, []));
    }

    private static bool UsableTemporalReceipt(RecordTemporalReceipt? value, RecordWriteOperationKey key, string type, string? target)
        => value?.Receipt is { } receipt && receipt.OperationId == key.OperationId && receipt.RecordTypeId == type
            && !TemporalBlank(receipt.RecordId) && (target is null || receipt.RecordId == target)
            && !TemporalBlank(receipt.Version) && !TemporalBlank(receipt.Schema.Value)
            && RecordWriteJournalBinding.IsHash(receipt.DefinitionDigest)
            && RecordWriteJournalBinding.IsHash(value.BindingHash) && ValidTemporalEvidence(value.Temporal);

    private static bool ValidTemporalEvidence(RecordTemporalEvidence? value)
    {
        if (value is null || value.Revision <= 0 || value.Supersedes is null
            || value.EffectiveTo is { } end && end.UtcTicks <= value.EffectiveFrom.UtcTicks) return false;
        if (value.Revision == 1)
        {
            if (value.Predecessor is not null || value.Reason is not null || value.Supersedes.Count != 0) return false;
        }
        else if (value.Predecessor is not { } predecessor || predecessor.Revision != value.Revision - 1
            || !RecordWriteJournalBinding.IsHash(predecessor.Hash) || TemporalBlank(value.Reason)) return false;
        long? previousEnd = null;
        foreach (var segment in value.Supersedes)
        {
            if (segment?.Revision is not { } basis || basis.Revision <= 0 || basis.Revision >= value.Revision
                || !RecordWriteJournalBinding.IsHash(basis.Hash) || segment.EffectiveFrom.Offset != TimeSpan.Zero
                || segment.EffectiveTo is { } to && (to.Offset != TimeSpan.Zero || to.UtcTicks <= segment.EffectiveFrom.UtcTicks)
                || previousEnd is { } prior && prior > segment.EffectiveFrom.UtcTicks) return false;
            previousEnd = segment.EffectiveTo?.UtcTicks ?? long.MaxValue;
        }
        return true;
    }

    private static RecordTemporalReceipt DetachTemporalReceipt(RecordTemporalReceipt value)
        => new(value.Receipt with { }, DetachTemporalEvidence(value.Temporal), value.BindingHash);

    private static RecordTemporalEvidence DetachTemporalEvidence(RecordTemporalEvidence value)
        => value with
        {
            Predecessor = value.Predecessor is null ? null : new(value.Predecessor.Revision, value.Predecessor.Hash),
            Supersedes = Array.AsReadOnly(value.Supersedes.Select(segment => new RecordTemporalSupersededSegment(
                new(segment.Revision.Revision, segment.Revision.Hash), segment.EffectiveFrom, segment.EffectiveTo)).ToArray()),
        };

    private static RecordTemporalWriteOutcome TemporalStatus(RecordTemporalWriteStatus status, params string[] pointers)
        => new(status, null, null, Array.AsReadOnly(pointers));

    private static RecordTemporalWriteOutcome TemporalRefused(RecordWriteRefusal refusal)
    {
        var pointers = Array.AsReadOnly(refusal.Pointers.ToArray());
        return new(RecordTemporalWriteStatus.Refused, null, refusal with { Pointers = pointers }, pointers);
    }

    private static bool TemporalBlank(string? value) => value is null || value.Length == 0 || value.All(c =>
        c is >= '\u0009' and <= '\u000d' or '\u0020' or '\u0085' or '\u00a0' or '\u1680'
            or >= '\u2000' and <= '\u200a' or '\u2028' or '\u2029' or '\u202f' or '\u205f' or '\u3000');

    /// <summary>
    /// Creates one record, returns the receipt of the same committed operation, or refuses. A refusal persisted nothing,
    /// except <c>records.write.receipt_unsupported</c> after a Created commit with an unreadable receipt (see
    /// <see cref="RecordWriteOutcome"/>).
    /// </summary>
    public ValueTask<RecordWriteOutcome> CreateAsync(RecordWriteScope scope, RecordCreateRequest request,
        CancellationToken cancellationToken = default)
        => CreateKeyedAsync(scope, request, null, true, null, null, null, cancellationToken);

    /// <summary>
    /// Provisions one authoritative identity from the trusted host. The host obtains the tenant, source and exact id
    /// from the authoritative binding and supplies the authenticated host's scope separately from the create request.
    /// A matching stored identity replays after fresh authorization through the dedicated gate act.
    /// </summary>
    public async ValueTask<RecordWriteOutcome> ProvisionHostIdentityAsync(RecordWriteScope scope, RecordCreateRequest request,
        string sourceTenant, string identitySource, string authoritativeId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(request.Body);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.Tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.ActorId);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.RecordTypeId);
        ArgumentNullException.ThrowIfNull(request.OperationId);
        if (request.Version is not null) ArgumentException.ThrowIfNullOrWhiteSpace(request.Version);
        ArgumentException.ThrowIfNullOrWhiteSpace(sourceTenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(identitySource);
        ArgumentException.ThrowIfNullOrWhiteSpace(authoritativeId);
        var bodySnapshot = SnapshotBody(request.Body);
        var instant = _clock.GetUtcNow();
        var facts = new Dictionary<string, JsonNode?>(StringComparer.Ordinal)
        {
            [RecordCreationAuthorization.HostIdentitySourceFact] = JsonValue.Create(identitySource),
        }.AsReadOnly();
        var target = new AccessRecord(scope.Tenant, RecordKind, authoritativeId, facts) { RecordTypeId = request.RecordTypeId };
        var access = await _access.CheckWithEvidenceAsync(
            new(RecordCreationAuthorization.HostProvisioningAct, scope.ActorId, scope.Tenant, target, instant),
            cancellationToken).ConfigureAwait(false);
        if (!access.Check.Allowed) return Refused(AuthorizeStage, access.Check.Reason, []) with { Decision = access.Evidence };
        var evidence = access.Evidence ?? throw new InvalidOperationException("The gate allowed without its evidence.");
        if (!StringComparer.Ordinal.Equals(scope.Tenant, sourceTenant) || !AdmitsHostIdentity(request.RecordTypeId, identitySource))
            return Refused(BindStage, HostIdentityNotAdmitted, [RecordTypePointer]) with { Decision = evidence };

        var key = new RecordWriteOperationKey(scope.Tenant, scope.ActorId, request.OperationId)
        {
            Origin = HostProvisioningOrigin + RecordWriteOperationKey.Framed(authoritativeId),
        };
        var plan = new WritePlan(scope.Tenant, scope.ActorId, null, null, null, key, request) { HostIdentitySource = identitySource };
        var (outcome, committed) = await WriteAsync(plan, bodySnapshot, authoritativeId, instant, evidence, cancellationToken)
            .ConfigureAwait(false);
        return committed ? outcome : outcome with { Decision = evidence };
    }

    /// <summary>
    /// Creates one record exactly as <see cref="CreateAsync"/> does, with <paramref name="participant"/> joined to the same
    /// kernel execution: it stages after the row is bound and wraps the one commit, so the record and the participant's
    /// state publish together or not at all (ADR-0195). A receipt lookup replay settles before the participant; an
    /// overlapping replay may reach it and settle after a refusal or at commit. Other participant exceptions propagate
    /// after rollback; an exception after the host commit cannot undo that commit.
    /// </summary>
    public ValueTask<RecordWriteOutcome> CreateJoinedAsync(RecordWriteScope scope, RecordCreateRequest request,
        IRecordWriteParticipant participant, string operationOrigin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(participant);
        ArgumentException.ThrowIfNullOrWhiteSpace(operationOrigin);
        if (operationOrigin == RecordWriteOperationKey.AcceptedCommandOrigin || operationOrigin.StartsWith("reaction:", StringComparison.Ordinal)
            || operationOrigin.StartsWith(HostProvisioningOrigin, StringComparison.Ordinal))
            throw new ArgumentException("The operation origin is reserved.", nameof(operationOrigin));
        return CreateKeyedAsync(scope, request, operationOrigin, true, null, null, participant, cancellationToken);
    }

    // A principal's direct create; a reaction's carries its reaction key as the operation key's origin, and is bound only when
    // it acts as its source event's principal and executor.
    private async ValueTask<RecordWriteOutcome> CreateKeyedAsync(RecordWriteScope scope, RecordCreateRequest request, string? origin,
        bool bound, string? executor, KernelDelegatedActor? delegatedActor, IRecordWriteParticipant? participant,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(request.Body);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.Tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(scope.ActorId);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.RecordTypeId);
        // Only null is a caller error; an empty or over-long operation id is a refusal after the gate, never trimmed.
        ArgumentNullException.ThrowIfNull(request.OperationId);
        if (request.Version is not null) ArgumentException.ThrowIfNullOrWhiteSpace(request.Version);

        var bodySnapshot = SnapshotBody(request.Body);
        var instant = _clock.GetUtcNow();
        var recordId = MintRecordId();

        // W9: the target is typed by the requested Record Type, so the decider decides a create of exactly that type.
        var access = await _access.CheckWithEvidenceAsync(new AccessRequest(WriteAct, scope.ActorId, scope.Tenant,
            new AccessRecord(scope.Tenant, RecordKind, recordId, NoFields) { RecordTypeId = request.RecordTypeId }, instant),
            cancellationToken).ConfigureAwait(false);
        if (!access.Check.Allowed) return Refused(AuthorizeStage, access.Check.Reason, []) with { Decision = access.Evidence };
        // AccessProvider allows only with evidence that matched every context field.
        var evidence = access.Evidence ?? throw new InvalidOperationException("The gate allowed without its evidence.");
        if (!bound) return Refused(BindStage, BindingMismatch, []) with { Decision = evidence };
        if (HostIdentitySources.ContainsKey(request.RecordTypeId))
            return Refused(BindStage, HostIdentityRequired, [RecordTypePointer]) with { Decision = evidence };

        var plan = new WritePlan(scope.Tenant, executor ?? scope.ActorId, executor is null ? null : scope.ActorId, null, null,
            new RecordWriteOperationKey(scope.Tenant, scope.ActorId, request.OperationId) { Origin = origin }, request) { DelegatedActor = delegatedActor, Participant = participant };
        var (outcome, evidenceCommitted) = await WriteAsync(plan, bodySnapshot, recordId, instant, evidence, cancellationToken)
            .ConfigureAwait(false);
        // A Created commit already committed the evidence with its record, even when its receipt is unreadable; anything else
        // returns it, persisted nowhere yet.
        return evidenceCommitted ? outcome : outcome with { Decision = evidence };
    }

    /// <summary>
    /// Completes one durably accepted Records create as the host's worker (ADR-0110 decisions 1 to 4, rulings D4, K2, K3 and
    /// K7, plan W8): the form-origin entry that makes a <c>form_only</c> type's records creatable. It returns the receipt of
    /// the original operation, creates the record once, or refuses; a refusal persisted nothing, with the same Created-commit
    /// exception as <see cref="CreateAsync"/>.
    /// </summary>
    /// <remarks>
    /// <para><b>Order.</b> The gate decides the worker's own bounded act on this exact command first
    /// (<see cref="AcceptedRecordCommandAuthorization"/>, RW-1), so a refused worker reaches no lookup, binder or store and
    /// learns nothing. The submitter is never decided for again: creation authorization was decided at acceptance
    /// (<see cref="AcceptedRecordCommandReadings.CreationAuthorizationDecided"/>), so an ordinary revocation after acceptance
    /// does not cancel the command. Then the command's binding is checked: the worker acts in the command's tenant and is not
    /// its submitter (no impersonation), the acceptance snapshot is this command's own acceptance decision
    /// (<see cref="AcceptedRecordCommandReadings.IsAcceptanceEvidence"/>: the submit-gate act on the command's form revision
    /// at exactly its acceptance instant, allowed, for that tenant and submitter), and the body's intent digest equals the
    /// digest bound at acceptance; otherwise <c>records.command.binding_mismatch</c> or <c>records.command.not_accepted</c>
    /// at bind, before any lookup. Then the operation id bound, the stored-receipt settlement and the write run exactly as a direct create's.</para>
    /// <para><b>Idempotency on the original operation.</b> The operation is keyed by tenant, the submitter and the original
    /// operation id with the accepted-command origin (<see cref="RecordWriteOperationKey.Origin"/>), never by the executor, so
    /// recovery by another worker or a delegate settles the original operation from its stored receipt and never creates a
    /// second record. Another payload under the same operation refuses <c>records.write.replay_conflict</c>; an accepted
    /// operation whose receipt is missing or unreadable refuses <c>records.write.receipt_unsupported</c> and is never written
    /// again; only a lookup miss reaches a first write.</para>
    /// <para><b>Execution-time invariants (decision 2).</b> The head published at execution is bound and the body validated
    /// against its schema. A bound revision that is <c>engine</c> refuses <c>records.write.engine_only</c>, and one that is
    /// no longer <c>form_only</c> refuses <c>records.command.creation_gate_changed</c>
    /// (<see cref="AcceptedRecordCommandReadings.AdmitsCreationGate"/>), both at bind.</para>
    /// <para><b>Audit.</b> The record, its operation identity and its audit commit once through
    /// <see cref="KernelTransactionBoundary"/>: the audit actor is the worker, its authority snapshot is the worker's own
    /// decision, and its <see cref="KernelAuditEvidence.OriginatorId"/> is the submitter; the row carries the same provenance
    /// and the command id. The seven-key payload is unchanged.</para>
    /// <para>The caller must hold the accepting store's execution claim on the command (the shared cancel/execute fence,
    /// ADR-0110 decision 5): a cancelled command is never handed here.</para>
    /// </remarks>
    public async ValueTask<RecordWriteOutcome> CompleteAcceptedAsync(RecordWorkerScope worker, AcceptedRecordCreate command,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(worker);
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(command.Body);
        ArgumentException.ThrowIfNullOrWhiteSpace(worker.Tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(worker.WorkerId);
        ArgumentException.ThrowIfNullOrWhiteSpace(command.Tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(command.CommandId);
        ArgumentException.ThrowIfNullOrWhiteSpace(command.SubmitterId);
        ArgumentException.ThrowIfNullOrWhiteSpace(command.RecordTypeId);
        ArgumentNullException.ThrowIfNull(command.OperationId);
        ArgumentNullException.ThrowIfNull(command.BodyDigestEncoding);
        ArgumentNullException.ThrowIfNull(command.BodyDigest);
        ArgumentNullException.ThrowIfNull(command.FormRevision);
        ArgumentNullException.ThrowIfNull(command.AcceptanceAuditId);

        var bodySnapshot = SnapshotBody(command.Body);
        var instant = _clock.GetUtcNow();
        var recordId = MintRecordId();

        // RW-1 and K7: the worker's own bounded act on exactly this command, never the submitter's records:write.
        var access = await _access.CheckWithEvidenceAsync(AcceptedRecordCommandAuthorization.Request(worker, command, instant),
            cancellationToken).ConfigureAwait(false);
        if (!access.Check.Allowed) return Refused(AuthorizeStage, access.Check.Reason, []) with { Decision = access.Evidence };
        var evidence = access.Evidence ?? throw new InvalidOperationException("The gate allowed without its evidence.");

        // D3: validate every binding at runtime. The worker acts in the command's tenant and never as its submitter.
        if (!StringComparer.Ordinal.Equals(worker.Tenant, command.Tenant)
            || StringComparer.Ordinal.Equals(worker.WorkerId, command.SubmitterId))
            return Refused(BindStage, BindingMismatch, []) with { Decision = evidence };
        // ADR-0110 decision 1: without the persisted acceptance evidence this is not an accepted command; it is ordinary work
        // that must be decided at commit through CreateAsync (ADR-0100 decision 3), never completed here.
        if (!AcceptedRecordCommandReadings.IsAcceptanceEvidence(command))
            return Refused(BindStage, NotAccepted, []) with { Decision = evidence };
        // Review M4, plan W6: the body must be the one whose digest was bound at acceptance, recomputed here with the same
        // intent encoder before anything is looked up or materialized. A body that cannot be encoded is left to the write's
        // own body_invalid refusal.
        if (!StringComparer.Ordinal.Equals(command.BodyDigestEncoding, RecordWriteIntent.EncodingVersion)
            || BodyDigestOf(command, bodySnapshot) is { } digest && !StringComparer.Ordinal.Equals(digest, command.BodyDigest))
            return Refused(BindStage, BindingMismatch, []) with { Decision = evidence };
        if (HostIdentitySources.ContainsKey(command.RecordTypeId))
            return Refused(BindStage, HostIdentityRequired, [RecordTypePointer]) with { Decision = evidence };

        var plan = new WritePlan(command.Tenant, worker.WorkerId, command.SubmitterId, command.CommandId, command.AcceptanceAuditId,
            new RecordWriteOperationKey(command.Tenant, command.SubmitterId, command.OperationId)
            {
                Origin = RecordWriteOperationKey.AcceptedCommandOrigin,
            },
            new RecordCreateRequest(command.RecordTypeId, command.OperationId, command.Body));
        var (outcome, evidenceCommitted) = await WriteAsync(plan, bodySnapshot, recordId, instant, evidence, cancellationToken)
            .ConfigureAwait(false);
        return evidenceCommitted ? outcome : outcome with { Decision = evidence };
    }

    /// <summary>
    /// Creates a reaction's new record from a committed event (ADR-0038 React stage, ADR 0124 decision 3, records-run-3):
    /// after the source write committed and outside its transaction, so it never amends the source record. It is a
    /// principal's create for authorization: the gate decides <paramref name="scope"/>'s create of the requested
    /// type first, and the bind, creation policy and validation are <see cref="CreateAsync"/>'s, so reaction provenance
    /// bypasses no gate. After the gate, <paramref name="scope"/> must be the source event's principal and
    /// <see cref="RecordReactionCreate.Executor"/> its executor (ADR-0154 decisions 1 and 3); otherwise
    /// <c>records.command.binding_mismatch</c> at bind, and nothing is written. The row keeps the source <c>operation_id</c>,
    /// and the operation key adds an origin framing the reaction key, the source event id and each part of the effect, so a
    /// redelivered effect replays its record and every other effect creates its own: two reactions to one source write, two
    /// effects of one run, two committed events that share an operation id, and a reaction to a reaction's own output event.
    /// No key collision stops a reaction chain; bounding a cascade across reactions is the Workflow event-trigger start's
    /// (T-488/event-trigger-start), and the in-run loop bound is the Workflow engine's <c>MaxIterations</c>
    /// (platform ADR 0135 A0, <c>WorkflowEngineOptions.cs:4</c>).
    /// </summary>
    public async ValueTask<RecordWriteOutcome> CreateReactionAsync(RecordWriteScope scope, RecordReactionCreate reaction,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentNullException.ThrowIfNull(reaction);
        ArgumentNullException.ThrowIfNull(reaction.Source);
        ArgumentNullException.ThrowIfNull(reaction.Reaction);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Reaction.WorkflowKey);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Reaction.WorkflowVersion);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Reaction.TriggerId);
        ArgumentNullException.ThrowIfNull(reaction.Source.OperationId);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Source.EventId);
        ArgumentNullException.ThrowIfNull(reaction.Effect);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Effect.InstanceId);
        ArgumentOutOfRangeException.ThrowIfNegative(reaction.Effect.Iteration);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Effect.Step);
        ArgumentException.ThrowIfNullOrWhiteSpace(reaction.Effect.Purpose);
        // A reaction works in its source write's tenant only.
        if (!StringComparer.Ordinal.Equals(scope.Tenant, reaction.Source.Tenant))
            throw new ArgumentException("A reaction writes in its source event's tenant.", nameof(scope));
        // ADR-0154 decisions 1 and 3: the reaction acts for its source event's principal, with that event's executor.
        var bound = StringComparer.Ordinal.Equals(scope.ActorId, reaction.Source.Principal)
            && StringComparer.Ordinal.Equals(reaction.Executor, reaction.Source.Executor);
        return await CreateKeyedAsync(scope, new(reaction.RecordTypeId, reaction.Source.OperationId, reaction.Body, reaction.Version),
            reaction.Origin, bound, reaction.Executor, new(reaction.Reaction.WorkflowKey, reaction.Reaction.WorkflowVersion), null, cancellationToken).ConfigureAwait(false);
    }

    // One write after the gate allowed it: a principal's direct create (no originator) or an accepted command's completion
    // (the executor is the worker, the originator the submitter). The key is the originator's.
    private sealed record WritePlan(string Tenant, string ExecutorId, string? OriginatorId, string? AcceptedCommandId,
        string? AcceptanceAuditId, RecordWriteOperationKey Key, RecordCreateRequest Request)
    {
        public bool AcceptedCommand => AcceptedCommandId is not null;
        public KernelDelegatedActor? DelegatedActor { get; init; }
        public IRecordWriteParticipant? Participant { get; init; }
        public string? HostIdentitySource { get; init; }
    }

    private static JsonObject? SnapshotBody(JsonObject body)
    {
        try { return (JsonObject)body.DeepClone(); }
        catch (Exception error) when (error is EncoderFallbackException or InvalidOperationException or FormatException or ArgumentException)
        { return null; }
    }

    // The intent digest of the command's body under this producer's encoding, or null when the body has no intent.
    private static string? BodyDigestOf(AcceptedRecordCreate command, JsonObject? body)
    {
        try
        {
            return body is null ? null : RecordWriteIntent.Digest(RecordWriteIntent.Encode(command.RecordTypeId, null, body));
        }
        catch (Exception unencodable) when (unencodable is EncoderFallbackException or InvalidOperationException or FormatException or ArgumentException)
        {
            return null;
        }
    }

    // Everything after the gate allowed this call. EvidenceCommitted is true only when the host's commit created the record.
    private async ValueTask<(RecordWriteOutcome Outcome, bool EvidenceCommitted)> WriteAsync(WritePlan plan, JsonObject? bodySnapshot, string recordId,
        DateTimeOffset instant, AuthorizationDecisionEvidence evidence, CancellationToken cancellationToken)
    {
        var request = plan.Request;
        var key = plan.Key;
        var hostSource = plan.HostIdentitySource;
        var intentDigest = string.Empty;
        RecordTypePublication? ordinaryPublication = null;
        RecordTypeDocument? ordinaryDefinition = null;
        // A host-provisioned write validates its operation id before the identity lookup, so a replay is refused exactly
        // as a first write is. The body is still read only after the binding check: a replay compares no content.
        if (hostSource is not null && !IsOperationId(request.OperationId))
            return (Refused(ValidateStage, OperationIdInvalid, [OperationIdPointer]), false);
        if (hostSource is null)
        {
            if (PrepareIntent(request, bodySnapshot, out intentDigest) is { } intentRefusal)
                return (new(null, false, intentRefusal), false);
            var committed = await _receipts.FindAsync(key, cancellationToken).ConfigureAwait(false);
            if (committed is not null) return (Settle(committed, key, request.RecordTypeId, intentDigest), false);
            ordinaryPublication = await ResolveWritePublicationAsync(plan, cancellationToken).ConfigureAwait(false);
            if (ordinaryPublication is null) return (Refused(BindStage, SchemaUnknown, []), false);
            ordinaryDefinition = ReadDefinition(ordinaryPublication);
            if (CreationRefusal(RecordCreationPolicy.Of(ordinaryDefinition).Gate, plan.AcceptedCommand) is { } ordinaryRefusal)
                return (ordinaryRefusal, false);
        }
        var contentPort = new ContentPreparedPort<RecordWriteRow, RecordWriteCommit>(_port,
            plan.Participant is { } joined ? transaction => new JoinedCommit(transaction, joined) : null);
        KernelTransactionResult<RecordWriteCommit> transaction;
        try
        {
            transaction = await KernelTransactionBoundary.ExecutePreparedAsync(
                async token =>
                {
                    var publication = ordinaryPublication;
                    if (hostSource is not null)
                    {
                        var references = contentPort.References
                            ?? throw new RefusedWriteException(new(CommitStage, HostIdentityStoreUnavailable, []));
                        // The existing transaction's identity read holds the write lock through commit or rollback.
                        // A matching replay settles before binding or reading the body.
                        var prior = await references.FindReferenceAsync(plan.Tenant, recordId, token).ConfigureAwait(false);
                        if (prior is not null)
                        {
                            if (!StringComparer.Ordinal.Equals(prior.Tenant, plan.Tenant)
                                || !StringComparer.Ordinal.Equals(prior.RecordTypeId, request.RecordTypeId)
                                || !StringComparer.Ordinal.Equals(prior.RecordId, recordId)
                                || !StringComparer.Ordinal.Equals(prior.HostIdentitySource, hostSource))
                                throw new RefusedWriteException(new(CommitStage, HostIdentityCollision, []));
                            throw new HostIdentityReplayedException(new(prior.RecordId, prior.OperationId, prior.RecordTypeId,
                                prior.Version, prior.DefinitionDigest, prior.Schema, prior.RecordedAt));
                        }
                        if (PrepareIntent(request, bodySnapshot, out intentDigest) is { } hostIntentRefusal)
                            throw new RefusedWriteException(hostIntentRefusal);
                        publication = await ResolveWritePublicationAsync(plan, token).ConfigureAwait(false)
                            ?? throw new RefusedWriteException(new(BindStage, SchemaUnknown, []));
                    }
                    var definition = ordinaryDefinition ?? ReadDefinition(publication!);
                    if (hostSource is not null && RecordCreationPolicy.Of(definition).Gate != RecordCreationGate.Engine)
                        throw new RefusedWriteException(new(BindStage, HostIdentityNotAdmitted, [RecordTypePointer]));

                    var candidate = (JsonObject)bodySnapshot!.DeepClone();
                    var lockedReferences = await ResolveAttachmentsAsync(definition, candidate, plan.Tenant, plan.ExecutorId, plan.OriginatorId, plan.DelegatedActor, recordId, request.OperationId,
                        intentDigest, instant, evidence, contentPort.Session, null, token).ConfigureAwait(false);
                    if (Mutate(definition, candidate, instant, out var derived) is { } mutateRefusal)
                        throw new RefusedWriteException(mutateRefusal);
                    candidate = derived;
                    ValidateDerivedAttachments(definition, candidate, lockedReferences);
                    ValidateRequiredConditions(definition, candidate, instant, token);
                    var body = Submitted(candidate);
                    SchemaValidationResult validation;
                    try
                    {
                        validation = await _registry.ValidateAsync(publication!.Schema.Id, body, token).ConfigureAwait(false);
                    }
                    catch (SchemaNotFoundException)
                    {
                        throw new RefusedWriteException(new(ValidateStage, SchemaUnknown, []));
                    }
                    if (!validation.IsValid)
                        throw new RefusedWriteException(new(ValidateStage, BodyInvalid, Pointers(validation)));

                    // Validate the bound declarations against the submitted JSON, not the retry intent encoding.
                    using var instance = JsonDocument.Parse(body);
                    await ValidateBoundValuesAsync(definition, instance.RootElement,
                        new(Harborline.Foundation.Assets.Common.TenantId.FromString(plan.Tenant),
                            plan.DelegatedActor is null ? plan.ExecutorId : plan.OriginatorId ?? plan.ExecutorId), token).ConfigureAwait(false);

                    await ValidateReferencesAsync(definition, candidate, plan.Tenant, recordId, instant, null,
                        contentPort.References, token).ConfigureAwait(false);
                    var row = new RecordWriteRow(plan.Tenant, recordId, request.RecordTypeId, publication!.Revision.Document.Version,
                        publication.Revision.Digest, publication.Schema.Id, plan.ExecutorId, request.OperationId, request.Version,
                        RecordWriteIntent.EncodingVersion, intentDigest, body, instant)
                    {
                        PublicationVersionId = publication.Revision.Document.VersionId,
                        OriginatorId = plan.OriginatorId,
                        DelegatedActor = plan.DelegatedActor,
                        AcceptedCommandId = plan.AcceptedCommandId,
                        AcceptanceAuditId = plan.AcceptanceAuditId,
                        HostIdentitySource = hostSource,
                    };
                    RecordWriteJournalBinding.ValidatePublication(row, publication);
                    if (plan.Participant is { } participant) await participant.StageAsync(row, token).ConfigureAwait(false);
                    // The gate's own evidence is the audit's authority snapshot: staged in the one audit call, it commits
                    // or rolls back with the record and the operation identity (ADR 0068), never after the commit. The
                    // actor is the executor; an accepted command's submitter is the originator, provenance only (D6).
                    return new KernelCommand<RecordWriteRow>(
                        new(recordId, key.IdempotencyKey, intentDigest),
                        row,
                        new(Guid.NewGuid().ToString("N"), plan.ExecutorId, instant, AuditPayload(row))
                        {
                            AuthoritySnapshot = AuthoritySnapshotOf(evidence),
                            OriginatorId = plan.OriginatorId,
                            DelegatedActor = plan.DelegatedActor,
                        });
                },
                contentPort,
                cancellationToken).ConfigureAwait(false);
        }
        catch (RefusedWriteException refused)
        {
            return (new RecordWriteOutcome(null, false, refused.Refusal), false);
        }
        catch (HostIdentityReplayedException replay)
        {
            return (new(replay.Receipt, true, null), false);
        }
        catch (RecordWriteParticipantRefusalException) when (hostSource is null)
        {
            // The participant can observe a concurrent winner after the initial receipt lookup.
            // Settle only the same scoped operation and intent, after the transaction rolls back.
            var raced = await _receipts.FindAsync(key, cancellationToken).ConfigureAwait(false);
            if (raced is not null) return (Settle(raced, key, request.RecordTypeId, intentDigest), false);
            throw;
        }
        catch (ContentRefusedException refused)
        {
            if (hostSource is not null) return (new(null, false, ContentRefusal(refused)), false);
            return (await RecoverContentRefusalAsync(refused, key, request.RecordTypeId, intentDigest, cancellationToken).ConfigureAwait(false), false);
        }


        var commit = transaction.Value
            ?? throw new InvalidOperationException(transaction.Refusal?.Code ?? "The kernel transaction did not return a result.");
        if (hostSource is not null && (commit.Disposition != RecordWriteCommitDisposition.Created || commit.Receipt?.RecordId != recordId))
            return (Refused(CommitStage, ReceiptUnsupported, []), commit.Disposition == RecordWriteCommitDisposition.Created);
        return (SettleCommit(commit, key, request.RecordTypeId, intentDigest), commit.Disposition == RecordWriteCommitDisposition.Created);
    }

    private static RecordWriteRefusal? PrepareIntent(RecordCreateRequest request, JsonObject? body, out string digest)
    {
        digest = string.Empty;
        if (request.OperationId is null || !IsOperationId(request.OperationId))
            return new(ValidateStage, OperationIdInvalid, [OperationIdPointer]);
        if (body is null) return new(ValidateStage, BodyInvalid, []);
        try
        {
            digest = RecordWriteIntent.Digest(RecordWriteIntent.Encode(request.RecordTypeId, request.Version, body));
            return null;
        }
        catch (Exception unencodable) when (unencodable is EncoderFallbackException or InvalidOperationException or FormatException or ArgumentException)
        {
            return new(ValidateStage, BodyInvalid, []);
        }
    }

    private async ValueTask<RecordTypePublication?> ResolveWritePublicationAsync(WritePlan plan, CancellationToken cancellationToken)
    {
        try
        {
            return await _recordTypes.ResolvePublishedSchemaAsync(plan.Tenant, plan.Request.RecordTypeId, plan.Request.Version,
                cancellationToken).ConfigureAwait(false);
        }
        catch (DefinitionRefusalException)
        {
            return null;
        }
    }

    private static RecordTypeDocument ReadDefinition(RecordTypePublication publication)
        => RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication.Revision.Document.BodyJson));

    // The creation gate of the bound revision, by origin. A principal's direct create admits only a role type (the decider
    // decided its role); an accepted command admits only a form_only type, whose submit gate decided creation at acceptance.
    private static RecordWriteOutcome? CreationRefusal(RecordCreationGate gate, bool acceptedCommand)
    {
        if (gate == RecordCreationGate.Engine) return Refused(BindStage, EngineOnlyCreation, [RecordTypePointer]);
        if (acceptedCommand)
            return AcceptedRecordCommandReadings.AdmitsCreationGate(gate) ? null : Refused(BindStage, CreationGateChanged, [RecordTypePointer]);
        return gate == RecordCreationGate.FormOnly ? Refused(BindStage, FormOnlyCreation, [RecordTypePointer]) : null;
    }

    // An operation that is already accepted is settled from what was stored, never re-executed, by this one rule: a lookup
    // hit and a commit the host settled Replayed or Conflict both pass the stored operation here. It is pure and holds no
    // port. On the lookup path nothing is ever staged; on the commit path the host's unique operation key and its contract
    // (a Replayed or Conflict commit publishes nothing) keep the record from being written twice. Nothing is disclosed
    // unless the stored evidence is in this producer's encoding, is complete and names the operation id that was asked
    // for; the reader's contract answers only the exact tenant and caller scope. A lookup miss is the only way to a
    // first-seen write.
    // Another intent conflicts whether or not a receipt is readable, as the atomic stage settles it; only the same intent
    // needs the stored receipt.
    private static RecordWriteOutcome Settle(RecordWriteCommittedOperation committed, RecordWriteOperationKey key, string recordTypeId, string intentDigest)
    {
        if (committed.IntentEncodingVersion != RecordWriteIntent.EncodingVersion || !RecordWriteJournalBinding.IsHash(committed.IntentDigest))
            return Refused(CommitStage, ReceiptUnsupported, []);
        if (committed.IntentDigest != intentDigest) return Refused(CommitStage, ReplayConflict, [OperationIdPointer]);
        return Readable(committed.Receipt, key, recordTypeId) ? new(committed.Receipt, true, null) : Refused(CommitStage, ReceiptUnsupported, []);
    }

    // Created needs the new receipt for this operation id. When the atomic stage found the operation already accepted (a
    // concurrent first write), the host's disposition only says so: what it is settles from the stored operation through
    // Settle, exactly as a lookup hit, and without a stored operation nothing can be settled or disclosed.
    private static RecordWriteOutcome SettleCommit(RecordWriteCommit commit, RecordWriteOperationKey key, string recordTypeId, string intentDigest)
        => commit.Disposition switch
        {
            RecordWriteCommitDisposition.Created => Readable(commit.Receipt, key, recordTypeId)
                ? new(commit.Receipt, false, null)
                : Refused(CommitStage, ReceiptUnsupported, []),
            RecordWriteCommitDisposition.Replayed or RecordWriteCommitDisposition.Conflict => commit.Stored is { } stored
                ? Settle(stored, key, recordTypeId, intentDigest)
                : Refused(CommitStage, ReceiptUnsupported, []),
            _ => throw new InvalidOperationException("The host returned an unknown commit disposition."),
        };

    // A receipt is disclosed only whole and only for what was asked: the same rule as UsableTemporalReceipt. A stored receipt
    // that fails it never reads as a completed write.
    private static bool Readable(RecordWriteReceipt? receipt, RecordWriteOperationKey key, string recordTypeId)
        => receipt is not null && receipt.OperationId == key.OperationId && receipt.RecordTypeId == recordTypeId
            && !string.IsNullOrWhiteSpace(receipt.RecordId) && !string.IsNullOrWhiteSpace(receipt.Version)
            && !string.IsNullOrWhiteSpace(receipt.Schema.Value) && RecordWriteJournalBinding.IsHash(receipt.DefinitionDigest);

    // Nonempty and at most 255 UTF-8 bytes, measured on the id exactly as sent. Every UTF-16 code unit is at least one
    // UTF-8 byte, so a longer string is over the bound unmeasured; a lone surrogate is not text and has no byte length.
    private static bool IsOperationId(string operationId)
    {
        if (operationId.Length is 0 or > MaxOperationIdBytes) return false;
        try
        {
            return RecordWriteIntent.Strict.GetByteCount(operationId) <= MaxOperationIdBytes;
        }
        catch (EncoderFallbackException)
        {
            return false;
        }
    }

    // ADR 0038 mutate (records-eng-5, ADR 0124 decision 1): the bound type's derived fields are filled on the candidate
    // before validation, and that same candidate is validated and committed. The intent digest stays the caller's body, so
    // a retry replays rather than deriving again as a new write. Creation defaults and early automations are not here yet.
    private RecordWriteRefusal? Mutate(RecordTypeDocument definition, JsonObject body, DateTimeOffset instant, out JsonObject candidate)
    {
        var calculations = definition.Fields
            .Where(field => field.Calculation is not null)
            .Select(field => new RecordFieldCalculation(field.FieldKey,
                new ExactPin(field.Calculation!.Name, field.Calculation.Version, field.Calculation.Digest)))
            .ToArray();
        var derivation = RecordDerivedFields.Derive(body, calculations, Calculations, instant);
        candidate = derivation.Candidate ?? body;
        return derivation.Refusal is { } refusal
            ? new(MutateStage, refusal.Code, ["/" + refusal.FieldKey.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal)])
            : null;
    }

    private static RecordWriteRefusal ContentRefusal(ContentRefusedException refused)
        => new(ValidateStage, refused.Code, refused.JsonPointer is { } pointer ? [pointer] : []) { Detail = refused.Detail };

    // These recoveries run only after the boundary has rolled back and disposed the losing transaction. A concurrent
    // winner may consume the same stages before our host reaches operation settlement; reuse the exact scoped settlement.
    private async ValueTask<RecordWriteOutcome> RecoverContentRefusalAsync(ContentRefusedException refused,
        RecordWriteOperationKey key, string type, string digest, CancellationToken cancellationToken)
    {
        if (refused.Code == "content.staging-expired")
        {
            var raced = await _receipts.FindAsync(key, cancellationToken).ConfigureAwait(false);
            if (raced is not null) return Settle(raced, key, type, digest);
        }
        return new(null, false, ContentRefusal(refused));
    }

    private async ValueTask<RecordTemporalWriteOutcome> RecoverTemporalContentRefusalAsync(ContentRefusedException refused,
        RecordWriteOperationKey key, string type, string? target, string digest,
        AuthorizationDecisionEvidence evidence, CancellationToken cancellationToken)
    {
        if (refused.Code == "content.staging-expired")
        {
            var raced = await _temporalReceipts!.FindTemporalOperationAsync(key, cancellationToken).ConfigureAwait(false);
            if (raced is not null) return SettleTemporal(raced, key, type, target, digest) with { Decision = evidence };
        }
        return TemporalRefused(ContentRefusal(refused)) with { Decision = evidence };
    }

    private async ValueTask<HashSet<(string, long, string, string, string)>> ResolveAttachmentsAsync(RecordTypeDocument definition, JsonObject candidate,
        string tenant, string actor, string? originator, KernelDelegatedActor? delegatedActor, string recordId, string operationId, string fingerprint, DateTimeOffset instant,
        AuthorizationDecisionEvidence evidence, IContentBookkeepingSession? session, RecordTemporalBasis? priorBasis, CancellationToken cancellationToken)
    {
        var contentTenant = Harborline.Foundation.Assets.Common.TenantId.FromString(tenant);
        var lockedReferences = new HashSet<(string, long, string, string, string)>();
        var lists = new List<(string FieldKey, ICompiledAttachmentFieldKind Kind, JsonElement Entries, string Pointer)>();
        foreach (var field in definition.Fields)
        {
            if (field.Calculation is not null || field.Binding is not { } binding) continue;
            var pointer = PointerOf(field.FieldKey);
            try
            {
                if (_fieldKinds.Bind(binding.Kind, pointer) is not ICompiledAttachmentFieldKind attachment) continue;
                if (candidate.ContainsKey(field.FieldKey))
                    lists.Add((field.FieldKey, attachment, JsonSerializer.SerializeToElement(candidate[field.FieldKey]), pointer));
            }
            catch (Exception invalid) when (invalid is FieldAdmissionException or ArgumentException)
            { throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer])); }
        }
        if (lists.Count > 0)
        {
            if (Attachments is null || session is null)
                throw new RefusedWriteException(new(BindStage, "content.transaction-required", [lists[0].Pointer]));
            // ADR-0110 d4 / ADR-0142 d3: the worker acts; the command's server-bound submitter is provenance only.
            ContentStoreWrite Write() => new(new(recordId, operationId, fingerprint),
                new(Guid.NewGuid().ToString("N"), actor, instant, ReadOnlyMemory<byte>.Empty)
                { AuthoritySnapshot = AuthoritySnapshotOf(evidence), DelegatedActor = delegatedActor }, session) { Originator = originator };
            // Read committed predecessor authority before taking content locks; commit still checks the basis atomically.
            JsonElement priorBody = default;
            if (priorBasis is not null && lists.Any(list => list.Entries.ValueKind == JsonValueKind.Array && list.Entries.EnumerateArray().Any(entry => entry.ValueKind == JsonValueKind.Object && entry.TryGetProperty("content_id", out _))))
            {
                var history = await _temporalRecords!.HistoryAsync(tenant, recordId, cancellationToken).ConfigureAwait(false);
                var prior = history.Versions.SingleOrDefault(version => version.Temporal.Revision == priorBasis.Revision && version.BindingHash == priorBasis.Hash);
                if (prior is not null)
                {
                    using var parsed = JsonDocument.Parse(prior.Row.Body);
                    priorBody = parsed.RootElement.Clone();
                }
            }
            // Every row this write promotes or keeps is locked first, across all its fields, in one canonical order, so two
            // writes naming the same content in opposite orders cannot wait on each other (content-store-cc-2).
            try
            {
                await Attachments.LockEntriesAsync([.. lists.Select(list => list.Entries)], contentTenant, Write(), cancellationToken).ConfigureAwait(false);
            }
            catch (FieldAdmissionException)
            { throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [.. lists.Select(list => list.Pointer)])); }
            foreach (var (fieldKey, attachment, entries, pointer) in lists)
            {
                try
                {
                    JsonElement priorEntries = default;
                    if (priorBody.ValueKind == JsonValueKind.Object) priorBody.TryGetProperty(fieldKey, out priorEntries);
                    candidate[fieldKey] = await Attachments.ResolveWriteAsync(attachment, entries, contentTenant, new(recordId, fieldKey), Write(),
                        priorEntries, cancellationToken).ConfigureAwait(false);
                    foreach (var reference in JsonSerializer.SerializeToElement(candidate[fieldKey]).EnumerateArray())
                        lockedReferences.Add(ReferenceIdentity(reference));
                }
                catch (Exception invalid) when (invalid is FieldAdmissionException or ArgumentException)
                { throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer])); }
            }
        }

        return lockedReferences;

        static string PointerOf(string fieldKey) => "/" + fieldKey.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);
    }

    private static (string, long, string, string, string) ReferenceIdentity(JsonElement reference) =>
        (reference.GetProperty("content_id").GetString()!, reference.GetProperty("length").GetInt64(),
         reference.GetProperty("media_type").GetString()!, reference.GetProperty("owner").GetProperty("record").GetString()!,
         reference.GetProperty("owner").GetProperty("element").GetString()!);

    private void ValidateDerivedAttachments(RecordTypeDocument definition, JsonObject candidate,
        IReadOnlySet<(string, long, string, string, string)> lockedReferences)
    {
        foreach (var field in definition.Fields)
        {
            if (field.Calculation is null || field.Binding is not { } binding) continue;
            var pointer = "/" + field.FieldKey.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);
            ICompiledAttachmentFieldKind? attachment;
            try { attachment = _fieldKinds.Bind(binding.Kind, pointer) as ICompiledAttachmentFieldKind; }
            catch (Exception invalid) when (invalid is FieldAdmissionException or ArgumentException)
            { throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer])); }
            if (attachment is null) continue;
            var entries = JsonSerializer.SerializeToElement(candidate[field.FieldKey]);
            // M11 / ADR-0142 d1,d3: calculated stages are probes; only already-locked references are authority.
            if (entries.ValueKind != JsonValueKind.Array
                || entries.EnumerateArray().Any(entry => attachment.Validate(entry, pointer).Count != 0
                    || !lockedReferences.Contains(ReferenceIdentity(entry))))
                throw new RefusedWriteException(new(MutateStage, "records.mutate.calculation_failed", [pointer]));
        }
    }

    private void ValidateRequiredConditions(RecordTypeDocument definition, JsonObject candidate, DateTimeOffset instant,
        CancellationToken cancellationToken)
    {
        // Every required_condition (records-ck-8) is evaluated after every attachment resolved, against the final candidate:
        // a condition never reads a later field's staged entries. An attachment field needs a non-empty list
        // (field.evidence_required); any other field needs a value under the shared runtime's absence rule, the same one
        // Required uses: undefined, null and an empty list are absent, any other value (an empty string too) is present.
        foreach (var field in definition.Fields)
        {
            if (field.RequiredCondition is not { } condition) continue;
            var pointer = PointerOf(field.FieldKey);
            var attachment = field.Binding is { } binding && _fieldKinds.Bind(binding.Kind, pointer) is ICompiledAttachmentFieldKind;
            var value = candidate[field.FieldKey];
            var present = attachment ? value is JsonArray { Count: > 0 } : value is not null and not JsonArray { Count: 0 };
            try
            {
                if (BindEvidenceRule(definition.RecordTypeId, field.FieldKey, condition, present).Evaluate(candidate, instant, cancellationToken) is not null)
                    throw new RefusedWriteException(new("rules", attachment ? "field.evidence_required" : "field.required", [pointer]));
            }
            catch (Exception invalid) when (invalid is ArgumentException or RuleCompilationException)
            { throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer])); }
        }

        static string PointerOf(string fieldKey) => "/" + fieldKey.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);
    }

    /// <summary>
    /// Binds a field's evidence condition as the one schema-scoped Rules predicate a write evaluates (content-store-cc-2):
    /// when the condition holds, the field must carry evidence. Admission binds the same shape, so a condition the shared
    /// compiler refuses never publishes. Throws <see cref="ArgumentException"/> or <see cref="RuleCompilationException"/>.
    /// </summary>
    internal static RecordWriteRules BindEvidenceRule(string recordTypeId, string fieldKey, JsonElement condition, bool hasEvidence)
    {
        var expression = new JsonObject { ["if"] = new JsonArray(JsonNode.Parse(condition.GetRawText()), JsonValue.Create(hasEvidence), JsonValue.Create(true)) };
        var rule = new RuleDefinition
        {
            Id = "evidence:" + fieldKey, Tier = RuleTier.JsonLogic, Scope = RuleScope.Schema,
            ScopeTarget = recordTypeId, Action = RuleActionKind.Validate, Expression = expression.ToJsonString(),
        };
        return RecordWriteRules.Bind(recordTypeId, [rule]);
    }

    // The schema has already admitted the body, so a Structured List value is an array of row objects. A field or
    // part key is one literal property; dots and slashes never introduce traversal. T-1252 (ruling 2026-12-01):
    // a row part's binding is checked as a field's is, at /{field}/{row}/{part}.
    private async ValueTask ValidateBoundValuesAsync(RecordTypeDocument definition, JsonElement body, FieldDomainScope scope,
        CancellationToken ct)
    {
        foreach (var field in definition.Fields)
        {
            var pointer = "/" + PointerToken(field.FieldKey);
            body.TryGetProperty(field.FieldKey, out var value); // Undefined when absent.
            if (field.Binding is { } binding)
                await ValidateBoundValueAsync(binding, value, pointer, scope, ct).ConfigureAwait(false);
            if (field.StructuredList is not { } list || value.ValueKind != JsonValueKind.Array) continue;
            var index = 0;
            foreach (var row in value.EnumerateArray())
            {
                var at = pointer + "/" + index++.ToString(CultureInfo.InvariantCulture);
                foreach (var part in list.Parts)
                {
                    if (part.Binding is not { } partBinding) continue;
                    row.TryGetProperty(part.FieldKey, out var partValue);
                    await ValidateBoundValueAsync(partBinding, partValue, at + "/" + PointerToken(part.FieldKey), scope, ct)
                        .ConfigureAwait(false);
                }
            }
        }
    }

    private async ValueTask ValidateBoundValueAsync(FieldBindingDefinition binding, JsonElement value, string pointer,
        FieldDomainScope scope, CancellationToken ct)
    {
        try
        {
            var kind = _fieldKinds.Bind(binding.Kind, pointer);
            var constraints = await _fieldDomains.IntersectAsync([binding.Constraints], scope, pointer, ct).ConfigureAwait(false);
            if (_fieldDomains.Validate(constraints, kind, value, pointer).Count > 0)
                throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer]));
        }
        catch (FieldAdmissionException)
        {
            // Substrate diagnostics and authored definition coordinates are not public instance errors.
            throw new RefusedWriteException(new(ValidateStage, BodyInvalid, [pointer]));
        }
    }

    // RFC 6901 section 3: "~" is written "~0" and "/" is written "~1".
    private static string PointerToken(string key)
        => key.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal);

    // T-1252 (ruling 2026-12-01): a row's reference part is checked as a field's reference is, at
    // /{field}/{row}/{part}. Admission keeps a part reference single and never a parent, and the published schema
    // requires it in every row. The by-id read walks the same sites to redact hidden targets (records-eng-35).
    internal static IEnumerable<(RecordReferenceDefinition Reference, JsonNode Supplied, string Pointer)> ReferenceSites(
        RecordTypeDocument definition, JsonObject body)
    {
        foreach (var field in definition.Fields)
        {
            if (body[field.FieldKey] is not { } supplied) continue;
            var pointer = "/" + PointerToken(field.FieldKey);
            if (field.Reference is { } reference) yield return (reference, supplied, pointer);
            if (field.StructuredList is not { } list) continue;
            var rows = (JsonArray)supplied;
            for (var index = 0; index < rows.Count; index++)
            {
                foreach (var part in list.Parts)
                {
                    if (part.Reference is { } partReference)
                        yield return (partReference, rows[index]![part.FieldKey]!,
                            pointer + "/" + index.ToString(CultureInfo.InvariantCulture) + "/" + PointerToken(part.FieldKey));
                }
            }
        }
    }

    // DES-0015 records-eng-16 / records-auth-34: authorization precedes these internal integrity reads;
    // Historical meaning is not historical permission. Refusals name only the referring field (ADR-0176 D10).
    private async ValueTask ValidateReferencesAsync(RecordTypeDocument definition, JsonObject body, string tenant,
        string writtenId, DateTimeOffset from, DateTimeOffset? to, IRecordReferenceTransaction? reader, CancellationToken ct)
    {
        var rowsRead = 0;
        var targetTypesById = new Dictionary<string, string>(StringComparer.Ordinal);
        var types = new Dictionary<string, RecordTypeDocument?>(StringComparer.Ordinal);
        var retainedTypes = new Dictionary<(string Type, string? Publication, string Version, SchemaId Schema), RecordTypeDocument?>();
        async ValueTask<RecordTypeDocument?> TypeAsync(string type)
        {
            if (!types.TryGetValue(type, out var found))
                types[type] = found = await ReferenceTypeAsync(tenant, type, ct).ConfigureAwait(false);
            return found;
        }
        async ValueTask<RecordTypeDocument?> RetainedTypeAsync(RecordWriteRow row)
        {
            var key = (row.RecordTypeId, row.PublicationVersionId, row.Version, row.Schema);
            if (retainedTypes.TryGetValue(key, out var found)) return found;
            RecordTypePublication? publication;
            try
            {
                publication = row.PublicationVersionId is { } pin
                    ? await _recordTypes.ResolveBoundStoredPublishedSchemaAsync(tenant, row.RecordTypeId, pin, row.Version, row.Schema, ct).ConfigureAwait(false)
                    : await _recordTypes.ResolveStoredPublishedSchemaAsync(tenant, row.RecordTypeId, row.Version, row.Schema, ct).ConfigureAwait(false);
            }
            catch (DefinitionRefusalException) { publication = null; }
            return retainedTypes[key] = publication is null ? null
                : RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication.Revision.Document.BodyJson));
        }
        foreach (var (reference, supplied, pointer) in ReferenceSites(definition, body))
        {
            var values = reference.Cardinality == ReferenceCardinality.Many ? ((JsonArray)supplied).ToArray() : [supplied];
            for (var i = 0; i < values.Length; i++)
            {
                ct.ThrowIfCancellationRequested();
                var at = reference.Cardinality == ReferenceCardinality.Many ? pointer + "/" + i.ToString(CultureInfo.InvariantCulture) : pointer;
                if (reader is null) Reject("target_unresolved", at);
                var value = values[i]!;
                var id = value["id"]!.GetValue<string>();
                var type = value["type"]!.GetValue<string>();
                // The transaction gives this tenant one committed view. Check each submitted type
                // and field declaration even when another value already resolved the same ID.
                if (!targetTypesById.TryGetValue(id, out var storedType))
                {
                    var target = await reader!.FindReferenceAsync(tenant, id, ct).ConfigureAwait(false);
                    if (target is null || !StringComparer.Ordinal.Equals(target.Tenant, tenant)
                        || !StringComparer.Ordinal.Equals(target.RecordId, id)) Reject("target_unresolved", at);
                    targetTypesById[id] = storedType = target!.RecordTypeId;
                }
                if (!StringComparer.Ordinal.Equals(storedType, type)) Reject("target_unresolved", at);
                var targetType = await TypeAsync(type).ConfigureAwait(false);
                if (targetType is null) Reject("target_unresolved", at);
                // records-ck-46 (ADR-0207 decision 7): a Trait target admits a type whose current published head declares
                // the Trait, so a type a pack later drops from it is refused for every new write; that is trait_absent.
                if (!RecordReferenceEligibility.Admits(reference, type, targetType!.ClassId, targetType.Traits))
                    Reject(!string.IsNullOrWhiteSpace(reference.TargetClassId) && !StringComparer.Ordinal.Equals(reference.TargetClassId, targetType.ClassId)
                        ? "class_mismatch" : "trait_absent", at);
                if (!reference.Parent) continue;

                // ADR-0162 D1, records-ck-31 / records-eng-22, DES-0015 section 10; SQL:2011
                // period-aware foreign keys (Kulkarni and Michels 2.2 via R-0095): check the whole period,
                // not a sample at now or effective_from. Each branch carries its own half-open intersection.
                var pending = new Stack<(string Id, string Type, DateTimeOffset From, DateTimeOffset? To, int Depth, string[] Path)>();
                pending.Push((id, type, from, to, 1, [writtenId]));
                while (pending.TryPop(out var ancestor))
                {
                    ct.ThrowIfCancellationRequested();
                    if (ancestor.Path.Contains(ancestor.Id, StringComparer.Ordinal)) Reject("parent_cycle", at);
                    if (ancestor.Depth > 100 || rowsRead >= 1000) Reject("parent_depth_exceeded", at);
                    var document = await TypeAsync(ancestor.Type).ConfigureAwait(false);
                    if (document is null) Reject("target_unresolved", at);
                    if (document!.HistoryPolicy != RecordHistoryPolicy.Enabled) Reject("parent_history_unavailable", at);
                    var history = await reader!.ReadParentHistoryAsync(tenant, ancestor.Id, ancestor.From, ancestor.To,
                        1000 - rowsRead, ct).ConfigureAwait(false);
                    if (!history.Available) Reject("parent_history_unavailable", at); // ADR-0162 D5: never a root.
                    rowsRead += history.RowsRead;
                    if (rowsRead >= 1000) Reject("parent_depth_exceeded", at);
                    foreach (var segment in history.Segments)
                    {
                        if (!StringComparer.Ordinal.Equals(segment.Row.RecordTypeId, ancestor.Type)) Reject("target_unresolved", at);
                        // DES-0015 retained historical meaning: today's schema is not a substitute for this row's basis.
                        var retained = await RetainedTypeAsync(segment.Row).ConfigureAwait(false);
                        if (retained is null) Reject("parent_history_unavailable", at);
                        var parent = retained!.Fields.SingleOrDefault(f => f.Reference?.Parent == true);
                        if (parent is null) continue;
                        using var parsed = JsonDocument.Parse(segment.Row.Body);
                        if (!parsed.RootElement.TryGetProperty(parent.FieldKey, out var next) || next.ValueKind == JsonValueKind.Null) continue;
                        pending.Push((next.GetProperty("id").GetString()!, next.GetProperty("type").GetString()!,
                            segment.From, segment.To, ancestor.Depth + 1, [.. ancestor.Path, ancestor.Id]));
                    }
                }
            }
        }
    }

    private async ValueTask<RecordTypeDocument?> ReferenceTypeAsync(string tenant, string type, CancellationToken ct)
    {
        try
        {
            var publication = await _recordTypes.ResolvePublishedSchemaAsync(tenant, type, cancellationToken: ct).ConfigureAwait(false);
            return publication is null ? null : RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication.Revision.Document.BodyJson));
        }
        catch (DefinitionRefusalException) { return null; }
    }

    private static void Reject(string suffix, string pointer)
        => throw new RefusedWriteException(new(ValidateStage, "records.reference." + suffix, [pointer]));

    // One wrapper per invocation, so simultaneous writes cannot share a session. The boundary still owns disposal/commit.
    // A joined participant wraps only the commit; the content session and references stay the host transaction's own.
    private sealed class ContentPreparedPort<TRecord, TResult>(IKernelPreparedTransactionPort<TRecord, TResult> inner,
        Func<IKernelPreparedTransaction<TRecord, TResult>, IKernelPreparedTransaction<TRecord, TResult>>? wrap = null)
        : IKernelPreparedTransactionPort<TRecord, TResult>
    {
        public IContentBookkeepingSession? Session { get; private set; }
        public IRecordReferenceTransaction? References { get; private set; }
        public async ValueTask<IKernelPreparedTransaction<TRecord, TResult>> BeginAsync(CancellationToken cancellationToken = default)
        {
            var transaction = await inner.BeginAsync(cancellationToken).ConfigureAwait(false);
            Session = (transaction as IRecordContentTransaction)?.ContentSession;
            References = transaction as IRecordReferenceTransaction;
            return wrap is null ? transaction : wrap(transaction);
        }
    }

    private static RecordWriteOutcome Refused(string stage, string code, IReadOnlyList<string> pointers)
        => new(null, false, new(stage, code, pointers));

    // Pointers only: a validator message may quote the submitted value (RW-4, RW-H6).
    private static string[] Pointers(SchemaValidationResult validation)
        => validation.Errors.Select(error => error.JsonPointer).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();

    // The submitted body with object members in ordinal key order. Every number keeps its submitted text, so every numeric
    // lexeme reaches total_digits, fraction_digits, max_bytes and the schema unchanged; strings may be re-escaped.
    private static byte[] Submitted(JsonObject body)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer)) WriteSubmitted(writer, body);
        return buffer.WrittenSpan.ToArray();
    }

    private static void WriteSubmitted(Utf8JsonWriter writer, JsonNode? node)
    {
        switch (node)
        {
            case null:
                writer.WriteNullValue();
                break;
            case JsonObject members:
                writer.WriteStartObject();
                foreach (var member in members.OrderBy(entry => entry.Key, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(member.Key);
                    WriteSubmitted(writer, member.Value);
                }
                writer.WriteEndObject();
                break;
            case JsonArray items:
                writer.WriteStartArray();
                foreach (var item in items) WriteSubmitted(writer, item);
                writer.WriteEndArray();
                break;
            case JsonValue value:
                value.WriteTo(writer);
                break;
        }
    }

    // D6 (approved 2026-10-10): exactly seven identifier keys, in this order. version is the published Record Type
    // definition version the write bound to. No body, no intent digest, no authority evidence; tenant, executor, submitter
    // provenance, outcome and format version belong to the audit envelope, not here.
    private static byte[] AuditPayload(RecordWriteRow row)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("act", row.HostIdentitySource is null ? WriteAct : RecordCreationAuthorization.HostProvisioningAct);
            writer.WriteString("operation_id", row.OperationId);
            writer.WriteString("record_id", row.RecordId);
            writer.WriteString("record_type_id", row.RecordTypeId);
            writer.WriteString("version", row.Version);
            writer.WriteString("definition_digest", row.DefinitionDigest);
            writer.WriteString("schema_id", row.Schema.Value);
            writer.WriteEndObject();
        }
        return buffer.WrittenSpan.ToArray();
    }

    // The enforcing gate's evidence exactly as it froze it, in the one shared snapshot grammar (foundation.actor revision 6,
    // byte-identical to the grammar this operation committed since 003c). Nothing is re-derived or added.
    private static byte[] AuthoritySnapshotOf(AuthorizationDecisionEvidence evidence) => AuthoritySnapshotEncoding.Encode(evidence);

    private sealed class RefusedWriteException(RecordWriteRefusal refusal) : Exception(refusal.Code)
    {
        public RecordWriteRefusal Refusal { get; } = refusal;
    }

    private sealed class HostIdentityReplayedException(RecordWriteReceipt receipt) : Exception
    {
        public RecordWriteReceipt Receipt { get; } = receipt;
    }
}
