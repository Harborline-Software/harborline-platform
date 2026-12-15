using System.Buffers;
using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

using Microsoft.Extensions.DependencyInjection;

namespace Harborline.Blocks.Workflow.Durable;

/// <summary>Options for the file-journal durable workflow store.</summary>
public sealed class FileJournalWorkflowStoreOptions
{
    /// <summary>Absolute path of the journal file. A sibling <c>.lock</c> file is created next to it.</summary>
    public string JournalPath { get; set; } = string.Empty;

    /// <summary>Maximum bytes a single journal frame payload may occupy (1 KiB … 64 MiB).</summary>
    public int MaximumFrameBytes { get; set; } = 16 * 1024 * 1024;

    internal void Validate()
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(JournalPath);
        if (!Path.IsPathRooted(JournalPath))
            throw new ArgumentException("The workflow journal path must be absolute.", nameof(JournalPath));
        if (MaximumFrameBytes is < 1024 or > 64 * 1024 * 1024)
            throw new ArgumentOutOfRangeException(nameof(MaximumFrameBytes));
    }
}

/// <summary>
/// The unit-of-work handle a <see cref="WorkflowEffect"/> stages onto during a file-journal
/// atomic advance. The staged payloads ride the SAME journal frame as the outcome event, the
/// idempotency row, and the instance position — a staging failure aborts the whole advance
/// before anything is appended (the atomic-advance contract, build invariant #1).
/// </summary>
public sealed class FileJournalWorkflowUnitOfWork
{
    private readonly List<string> _payloads = new();

    /// <summary>Stages one opaque effect payload to co-commit with the advance.</summary>
    public void StageEffectPayload(string payload)
    {
        ArgumentNullException.ThrowIfNull(payload);
        _payloads.Add(payload);
    }

    internal IReadOnlyList<string> Staged => _payloads;
}

/// <summary>
/// Single-process durable <see cref="IWorkflowStore"/> backed by a checksummed append-only
/// journal — the Harborline replacement for the earlier source EF/SQLite <c>NodeEfWorkflowStore</c>
/// at the narrowed durable-process seam, following the Forms file-journal precedent.
/// One exclusive lock is held for the adapter lifetime; multi-node leasing is intentionally
/// not claimed.
/// </summary>
/// <remarks>
/// <para>
/// <b>Atomic advance.</b> <see cref="AdvanceAsync"/> first invokes the optional effect's
/// staging closure with a <see cref="FileJournalWorkflowUnitOfWork"/>; a staging throw aborts
/// with nothing appended. It then appends ONE frame carrying {staged effect payloads, outcome
/// event with the next per-instance monotonic Seq, the (instance, iteration, step)
/// idempotency row, the instance position/status} and flushes it to durable storage BEFORE
/// updating the in-memory indexes. A crash inside the window leaves the journal exactly as
/// before — the resume finds no idempotency row and re-runs cleanly with no double-effect.
/// </para>
/// <para>
/// <b>Recovery.</b> Construction replays the journal: an authenticated incomplete final frame
/// is truncated; a corrupt complete frame (bad marker, version, checksum, or length) fails
/// startup with <see cref="InvalidDataException"/> — fail-closed, never a silent skip.
/// </para>
/// </remarks>
public sealed partial class FileJournalWorkflowStore : IWorkflowMigrationStore, IDisposable
{
    private const uint Magic = 0x4A574C48; // HLWJ in little-endian byte order.
    private const byte FormatVersion = 2;
    private const int HeaderBytes = 12;
    private const int HeaderChecksumBytes = 32;
    private const int ChecksumBytes = 32;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<string, WorkflowInstanceRecord> _instances = new(StringComparer.Ordinal);
    private readonly Dictionary<string, WorkflowStepIdempotencyRecord> _steps = new(StringComparer.Ordinal);
    private readonly List<WorkflowEventRecord> _events = new();
    private readonly Dictionary<string, List<string>> _effects = new(StringComparer.Ordinal);
    private readonly FileJournalWorkflowStoreOptions _options;
    private readonly FileStream _lock;
    private readonly FileStream _journal;
    private bool _disposed;

    private readonly TimeProvider _clock;

    /// <summary>
    /// Opens (or creates) the journal, replays it, and takes the exclusive process lock. Advance and park records are
    /// stamped from the host's injected clock (T-1178, DES-0029 kernel-core-ck-9), never from wall time read here.
    /// </summary>
    public FileJournalWorkflowStore(FileJournalWorkflowStoreOptions options, TimeProvider clock)
    {
        ArgumentNullException.ThrowIfNull(options);
        _clock = clock ?? throw new ArgumentNullException(nameof(clock));
        options.Validate();
        _options = new() { JournalPath = Path.GetFullPath(options.JournalPath), MaximumFrameBytes = options.MaximumFrameBytes };
        var directory = Path.GetDirectoryName(_options.JournalPath)!;
        Directory.CreateDirectory(directory);
        try
        {
            _lock = new FileStream(_options.JournalPath + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            _journal = new FileStream(
                _options.JournalPath,
                FileMode.OpenOrCreate,
                FileAccess.ReadWrite,
                FileShare.None,
                4096,
                FileOptions.WriteThrough);
            Replay();
            _journal.Position = _journal.Length;
        }
        catch
        {
            _journal?.Dispose();
            _lock?.Dispose();
            throw;
        }
    }

    /// <inheritdoc />
    public async Task<WorkflowInstanceRecord?> LoadAsync(string instanceId, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try { return _instances.TryGetValue(instanceId, out var record) ? Clone(record) : null; }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task CreateInstanceAsync(WorkflowInstanceRecord instance, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(instance);
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            var created = Clone(instance);
            if (string.IsNullOrWhiteSpace(created.TenantId))
                throw new ArgumentException("A workflow instance requires a nonblank tenant.", nameof(instance));
            if (!WorkflowLifecycleProjection.IsCanonicalDefinitionVersion(created.DefinitionVersion))
                throw new ArgumentException("The workflow definition version must be canonical SemVer 2.0.0.", nameof(instance));
            if (_instances.ContainsKey(created.Id))
                throw new InvalidOperationException($"A workflow instance '{created.Id}' already exists (instances are create-once).");
            var fact = new EventDto(created.Id, 1, created.CurrentStep, "WorkflowStarted",
                JsonSerializer.Serialize(new
                {
                    name = created.Id,
                    definition = new { name = created.DefinitionKey, @namespace = created.TenantId, version = created.DefinitionVersion },
                    startedAt = Format(created.CreatedAt),
                }), Format(created.CreatedAt));
            await AppendAsync(JournalRecordType.InstanceCreated, new CreationDto(ToDto(created), fact), ct).ConfigureAwait(false);
            _instances.Add(created.Id, created);
            RecordEvent(FromDto(fact));
        }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task<WorkflowStepIdempotencyRecord?> FindStepResultAsync(WorkflowStepKey key, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try { return _steps.TryGetValue(key.Value, out var record) ? record : null; }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task<(bool Current, WorkflowStepIdempotencyRecord? Result)> FindStepResultIfCurrentAsync(
        WorkflowInstanceRecord expected, WorkflowStepKey key, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            if (!_instances.TryGetValue(key.InstanceId, out var instance)
                || instance.MigrationGeneration != expected.MigrationGeneration)
                return (false, null);
            return (true, _steps.TryGetValue(key.Value, out var result) ? result : null);
        }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task AdvanceAsync(
        WorkflowStepKey key, WorkflowEffect? effect, string resultJson, string eventType,
        string eventDataJson, string nextStep, WorkflowStatus nextStatus, CancellationToken ct = default)
        => await AdvanceCoreAsync(null, key, effect, resultJson, eventType, eventDataJson, nextStep, nextStatus, key.Step, ct).ConfigureAwait(false);

    /// <inheritdoc />
    public Task<bool> AdvanceIfCurrentAsync(WorkflowInstanceRecord expected, WorkflowStepKey key, WorkflowEffect? effect,
        string resultJson, string eventType, string eventDataJson, string nextStep, WorkflowStatus nextStatus, CancellationToken ct = default)
        => AdvanceCoreAsync(expected, key, effect, resultJson, eventType, eventDataJson, nextStep, nextStatus, key.Step, ct);

    /// <inheritdoc />
    public Task<bool> AdvanceFailedIfCurrentAsync(WorkflowInstanceRecord expected, WorkflowStepKey key, WorkflowEffect? effect,
        string resultJson, string eventType, string eventDataJson, string nextStep, string faultedTask, CancellationToken ct = default)
        => AdvanceCoreAsync(expected, key, effect, resultJson, eventType, eventDataJson, nextStep, WorkflowStatus.Failed, faultedTask, ct);

    private async Task<bool> AdvanceCoreAsync(WorkflowInstanceRecord? expected,
        WorkflowStepKey key, WorkflowEffect? effect, string resultJson, string eventType,
        string eventDataJson, string nextStep, WorkflowStatus nextStatus, string step, CancellationToken ct)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            if (!_instances.TryGetValue(key.InstanceId, out var instance))
                throw new KeyNotFoundException($"No workflow instance '{key.InstanceId}' exists.");
            if (expected is not null && instance.MigrationGeneration != expected.MigrationGeneration)
                return false;
            if (_steps.ContainsKey(key.Value))
                throw new InvalidOperationException($"Workflow step '{key.Value}' already advanced (idempotency row exists).");

            // Stage the effect BEFORE anything is appended — a staging throw aborts the whole advance
            // and the journal is untouched (atomic advance, build invariant #1).
            var unitOfWork = new FileJournalWorkflowUnitOfWork();
            if (effect is not null)
            {
                await effect.StageAsync(unitOfWork, ct).ConfigureAwait(false);
            }

            var now = _clock.GetUtcNow();
            var seq = NextSeq(key.InstanceId);
            var failed = nextStatus == WorkflowStatus.Failed;
            var data = new JsonObject
            {
                ["workflow"] = instance.Id,
                ["task"] = "/" + step.Replace("~", "~0", StringComparison.Ordinal).Replace("/", "~1", StringComparison.Ordinal),
                [failed ? "faultedAt" : "completedAt"] = Format(now),
                ["outcomeType"] = eventType,
            };
            if (nextStatus is WorkflowStatus.Completed or WorkflowStatus.Failed)
                data["workflowStatus"] = failed ? "faulted" : "completed";
            if (failed)
                data["error"] = new JsonObject { ["type"] = "urn:harborline:workflow:step-failed", ["status"] = 500 };
            var dto = new AdvanceDto(
                key.InstanceId, key.Iteration, key.Step, key.Value,
                unitOfWork.Staged.ToArray(), resultJson,
                new EventDto(key.InstanceId, seq, step, failed ? "TaskFaulted" : "TaskCompleted", WriteAdvanceData(data, eventDataJson), Format(now)),
                nextStep, (int)nextStatus, Format(now));
            await AppendAsync(JournalRecordType.Advanced, dto, ct).ConfigureAwait(false);
            ApplyAdvance(dto);
            return true;
        }
        finally { _gate.Release(); }
    }

    private static readonly Encoding StrictUtf8 = new UTF8Encoding(false, true);

    private string WriteAdvanceData(JsonObject fields, string outcome)
    {
        // Previously the journal retained this JSON as an opaque string. Validate the raw
        // value without introducing the default nesting limit or traversing a nested DOM.
        if (StrictUtf8.GetByteCount(outcome) > _options.MaximumFrameBytes)
            throw new InvalidOperationException("The workflow journal record exceeds its configured bound.");
        var raw = StrictUtf8.GetBytes(outcome);
        var reader = new Utf8JsonReader(raw, new JsonReaderOptions { MaxDepth = Math.Max(1, raw.Length) });
        if (!reader.Read()) throw new JsonException("The workflow outcome must contain a JSON value.");
        while (reader.Read()) { }

        var buffer = new ArrayBufferWriter<byte>();
        using var writer = new Utf8JsonWriter(buffer);
        writer.WriteStartObject();
        foreach (var field in fields)
        {
            writer.WritePropertyName(field.Key);
            if (field.Value is null) writer.WriteNullValue();
            else field.Value.WriteTo(writer);
        }
        writer.WritePropertyName("outcome");
        writer.WriteRawValue(raw, skipInputValidation: true); // Validated by the bounded reader above.
        writer.WriteEndObject();
        writer.Flush();
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    /// <inheritdoc />
    public async Task ParkAsync(string instanceId, string step, string reasonJson, int iteration = 0, CancellationToken ct = default)
        => await ParkCoreAsync(null, instanceId, step, reasonJson, iteration, ct).ConfigureAwait(false);

    /// <inheritdoc />
    public Task<bool> ParkIfCurrentAsync(WorkflowInstanceRecord expected, string step, string reasonJson, int iteration, CancellationToken ct = default)
        => ParkCoreAsync(expected, expected.Id, step, reasonJson, iteration, ct);

    private async Task<bool> ParkCoreAsync(WorkflowInstanceRecord? expected, string instanceId, string step, string reasonJson, int iteration, CancellationToken ct)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            if (!_instances.TryGetValue(instanceId, out var instance))
                throw new KeyNotFoundException($"No workflow instance '{instanceId}' exists.");
            if (expected is not null && instance.MigrationGeneration != expected.MigrationGeneration)
                return false;
            var now = _clock.GetUtcNow();
            var dto = new ParkDto(
                instanceId, step, iteration,
                new EventDto(instanceId, NextSeq(instanceId), step, "Parked", reasonJson, Format(now)),
                Format(now));
            await AppendAsync(JournalRecordType.Parked, dto, ct).ConfigureAwait(false);
            ApplyPark(dto);
            return true;
        }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task MigrateAsync(WorkflowInstanceRecord expected, string targetVersion, string targetStep,
        string eventDataJson, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            if (!_instances.TryGetValue(expected.Id, out var current)
                || current.DefinitionVersion != expected.DefinitionVersion || current.CurrentStep != expected.CurrentStep
                || current.Iteration != expected.Iteration || current.Status != expected.Status || current.UpdatedAt != expected.UpdatedAt
                || current.MigrationGeneration != expected.MigrationGeneration || current.StoreGeneration != expected.StoreGeneration)
                throw new InvalidOperationException("Workflow instance changed during migration.");
            if (targetStep != current.CurrentStep && _steps.ContainsKey(new WorkflowStepKey(current.Id, current.Iteration, targetStep).Value))
                throw new InvalidOperationException($"Target step '{targetStep}' already advanced at the current iteration.");
            _ = MovedAwaySteps(eventDataJson);
            var now = _clock.GetUtcNow();
            var dto = new MigrationDto(expected.Id, targetVersion, targetStep,
                new EventDto(expected.Id, NextSeq(expected.Id), expected.CurrentStep, "Migrated", eventDataJson, Format(now)), Format(now));
            await AppendAsync(JournalRecordType.Migrated, dto, ct).ConfigureAwait(false);
            ApplyMigration(dto);
        }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<WorkflowEventRecord>> EventsAsync(string instanceId, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            return _events.Where(e => e.InstanceId == instanceId).OrderBy(e => e.Seq).Select(Clone).ToArray();
        }
        finally { _gate.Release(); }
    }

    /// <summary>The effect payloads committed for an instance (in commit order) — the exactly-once witness.</summary>
    public async Task<IReadOnlyList<string>> CommittedEffectPayloadsAsync(string instanceId, CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try { return _effects.TryGetValue(instanceId, out var rows) ? rows.ToArray() : Array.Empty<string>(); }
        finally { _gate.Release(); }
    }

    /// <summary>Store-level counts (instances, events, idempotency rows, committed effect payloads).</summary>
    public async Task<(int Instances, int Events, int IdempotencyRows, int Effects)> CountsAsync(CancellationToken ct = default)
    {
        await EnterAsync(ct).ConfigureAwait(false);
        try { return (_instances.Count, _events.Count, _steps.Count, _effects.Values.Sum(rows => rows.Count)); }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public void Dispose()
    {
        _gate.Wait();
        try
        {
            if (_disposed) return;
            _disposed = true;
            _journal.Dispose();
            _lock.Dispose();
        }
        finally { _gate.Release(); }
        GC.SuppressFinalize(this);
    }

    private async ValueTask EnterAsync(CancellationToken ct)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        if (!_disposed) return;
        _gate.Release();
        throw new ObjectDisposedException(nameof(FileJournalWorkflowStore));
    }

    private long NextSeq(string instanceId)
        => _events.Where(e => e.InstanceId == instanceId).Select(e => e.Seq).DefaultIfEmpty(0).Max() + 1;

    private async ValueTask AppendAsync<T>(JournalRecordType type, T record, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        var payload = JsonSerializer.SerializeToUtf8Bytes(record);
        if (payload.Length > _options.MaximumFrameBytes)
            throw new InvalidOperationException("The workflow journal record exceeds its configured bound.");
        var header = new byte[HeaderBytes];
        BinaryPrimitives.WriteUInt32LittleEndian(header.AsSpan(0, 4), Magic);
        header[4] = FormatVersion;
        header[5] = (byte)type;
        BinaryPrimitives.WriteUInt16LittleEndian(header.AsSpan(6, 2), 0);
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(8, 4), payload.Length);
        var headerChecksum = SHA256.HashData(header);
        var prefix = new byte[HeaderBytes + payload.Length];
        header.CopyTo(prefix, 0);
        payload.CopyTo(prefix, HeaderBytes);
        var checksum = SHA256.HashData(prefix);
        var start = _journal.Length;
        _journal.Position = start;
        try
        {
            await _journal.WriteAsync(header, ct).ConfigureAwait(false);
            await _journal.WriteAsync(headerChecksum, ct).ConfigureAwait(false);
            await _journal.WriteAsync(payload, ct).ConfigureAwait(false);
            await _journal.WriteAsync(checksum, ct).ConfigureAwait(false);
            _journal.Flush(flushToDisk: true);
            _frameDigest = checksum;
        }
        catch
        {
            try
            {
                _journal.SetLength(start);
                _journal.Position = start;
                _journal.Flush(flushToDisk: true);
            }
            catch
            {
                // The rollback itself failed — the truncation-on-open path repairs the tail.
            }
            throw;
        }
    }

    private void Replay()
    {
        _journal.Position = 0;
        while (_journal.Position < _journal.Length)
        {
            var start = _journal.Position;
            if (_journal.Length - start < HeaderBytes)
            {
                TruncateTail(start);
                return;
            }

            var header = new byte[HeaderBytes];
            _journal.ReadExactly(header);
            if (BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(0, 4)) != Magic)
                throw new InvalidDataException("The workflow journal contains an invalid frame marker.");
            if (header[4] is not (1 or FormatVersion))
                throw new InvalidDataException("The workflow journal version is unsupported.");
            if (_journal.Length - _journal.Position < HeaderChecksumBytes)
            {
                TruncateTail(start);
                return;
            }
            var headerChecksum = new byte[HeaderChecksumBytes];
            _journal.ReadExactly(headerChecksum);
            if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(header), headerChecksum))
                throw new InvalidDataException("The workflow journal header checksum is invalid.");
            var type = (JournalRecordType)header[5];
            if (!Enum.IsDefined(type)) throw new InvalidDataException("The workflow journal record type is unsupported.");
            var payloadLength = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(8, 4));
            if (payloadLength < 0 || payloadLength > _options.MaximumFrameBytes)
                throw new InvalidDataException("The workflow journal record length is invalid.");
            if (_journal.Length - _journal.Position < payloadLength + ChecksumBytes)
            {
                TruncateTail(start);
                return;
            }

            var payload = new byte[payloadLength];
            var checksum = new byte[ChecksumBytes];
            _journal.ReadExactly(payload);
            _journal.ReadExactly(checksum);
            var prefix = new byte[HeaderBytes + payloadLength];
            header.CopyTo(prefix, 0);
            payload.CopyTo(prefix, HeaderBytes);
            if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(prefix), checksum))
                throw new InvalidDataException("The workflow journal checksum is invalid.");
            _frameDigest = checksum;
            try { Apply(type, payload, header[4]); }
            catch (Exception exception) when (exception is not InvalidDataException)
            {
                throw new InvalidDataException("The workflow journal record is invalid.", exception);
            }
        }
    }

    private void Apply(JournalRecordType type, ReadOnlySpan<byte> payload, byte version)
    {
        switch (type)
        {
            case JournalRecordType.InstanceCreated:
                var creation = version == 1 ? null : Deserialize<CreationDto>(payload);
                var created = version == 1 ? Deserialize<InstanceDto>(payload) : creation!.Instance;
                if (string.IsNullOrWhiteSpace(created.TenantId))
                    throw new InvalidDataException("Instance-created record requires a nonblank tenant.");
                if (_instances.ContainsKey(created.Id))
                    throw new InvalidDataException("Instance-created record duplicates an existing instance.");
                if (creation is not null) RequireEventRecord(created.Id, creation.Event);
                _instances.Add(created.Id, FromDto(created));
                if (creation is not null) RecordEvent(FromDto(creation.Event));
                break;
            case JournalRecordType.Advanced:
                ApplyAdvance(Deserialize<AdvanceDto>(payload));
                break;
            case JournalRecordType.Parked:
                ApplyPark(Deserialize<ParkDto>(payload));
                break;
            case JournalRecordType.Migrated:
                ApplyMigration(Deserialize<MigrationDto>(payload));
                break;
            default:
                throw new InvalidDataException("The workflow journal record type is unsupported.");
        }
    }


    private void ApplyAdvance(AdvanceDto dto)
    {
        RequireEventRecord(dto.InstanceId, dto.Event);
        if (!_instances.TryGetValue(dto.InstanceId, out var instance))
            throw new InvalidDataException("Advance record names no existing instance.");
        if (_steps.ContainsKey(dto.Key))
            throw new InvalidDataException("Advance record duplicates an idempotency row.");
        if (!Enum.IsDefined((WorkflowStatus)dto.NextStatus))
            throw new InvalidDataException("Advance record carries an invalid status.");

        RecordEvent(FromDto(dto.Event));
        _steps.Add(dto.Key, new WorkflowStepIdempotencyRecord
        {
            Key = dto.Key,
            InstanceId = dto.InstanceId,
            Step = dto.Step,
            Iteration = dto.Iteration,
            ResultJson = dto.ResultJson,
            CompletedAt = Parse(dto.At),
        });
        if (dto.EffectPayloads.Length > 0)
        {
            if (!_effects.TryGetValue(dto.InstanceId, out var rows))
            {
                rows = new List<string>();
                _effects.Add(dto.InstanceId, rows);
            }
            rows.AddRange(dto.EffectPayloads);
        }
        instance.CurrentStep = dto.NextStep;
        instance.Status = (WorkflowStatus)dto.NextStatus;
        instance.StoreGeneration++;
        instance.UpdatedAt = Parse(dto.At);
    }

    private void ApplyPark(ParkDto dto)
    {
        RequireEventRecord(dto.InstanceId, dto.Event);
        if (!_instances.TryGetValue(dto.InstanceId, out var instance))
            throw new InvalidDataException("Park record names no existing instance.");
        RecordEvent(FromDto(dto.Event));
        instance.CurrentStep = dto.Step;
        instance.Status = WorkflowStatus.Parked;
        instance.StoreGeneration++;
        // The durable iteration counter (ADR 0135 A0): persisted with the park, read back verbatim
        // on resume — never recomputed (bug-1337 class).
        instance.Iteration = dto.Iteration;
        instance.UpdatedAt = Parse(dto.At);
    }

    private void ApplyMigration(MigrationDto dto)
    {
        RequireEventRecord(dto.InstanceId, dto.Event);
        if (!_instances.TryGetValue(dto.InstanceId, out var instance))
            throw new InvalidDataException("Migration record names no existing instance.");
        var movedAway = MovedAwaySteps(dto.Event.DataJson);
        RecordEvent(FromDto(dto.Event));
        instance.MovedAwaySteps.UnionWith(movedAway);
        instance.DefinitionVersion = dto.TargetVersion;
        instance.CurrentStep = dto.TargetStep;
        instance.MigrationGeneration++;
        instance.StoreGeneration++;
        instance.UpdatedAt = Parse(dto.At);
    }

    private static void RequireEventRecord(string instanceId, EventDto fact)
    {
        if (fact is null) throw new InvalidDataException("A workflow journal record requires a fact.");
        RequireEventInstance(instanceId, fact.InstanceId);
    }


    internal static void RequireEventInstance(string instanceId, string? factInstanceId)
    {
        if (!StringComparer.Ordinal.Equals(instanceId, factInstanceId))
            throw new InvalidDataException("A workflow journal fact must name the same instance as its record.");
    }

    private static string[] MovedAwaySteps(string eventDataJson)
    {
        using var data = JsonDocument.Parse(eventDataJson);
        return data.RootElement.GetProperty("map").EnumerateObject()
            .Where(mapping => mapping.Name != mapping.Value.GetString())
            .Select(mapping => mapping.Name).ToArray();
    }

    private void TruncateTail(long start)
    {
        _journal.SetLength(start);
        _journal.Position = start;
        _journal.Flush(flushToDisk: true);
    }

    private static T Deserialize<T>(ReadOnlySpan<byte> payload) =>
        JsonSerializer.Deserialize<T>(payload) ?? throw new InvalidDataException("The workflow journal payload is empty.");

    private static WorkflowEventRecord Clone(WorkflowEventRecord source) => new()
    {
        Id = source.Id,
        InstanceId = source.InstanceId,
        Seq = source.Seq,
        Step = source.Step,
        EventType = source.EventType,
        DataJson = source.DataJson,
        OccurredAt = source.OccurredAt,
    };

    private static WorkflowInstanceRecord Clone(WorkflowInstanceRecord source) => new()
    {
        Id = source.Id,
        TenantId = source.TenantId,
        DefinitionKey = source.DefinitionKey,
        DefinitionVersion = source.DefinitionVersion,
        CurrentStep = source.CurrentStep,
        MovedAwaySteps = new HashSet<string>(source.MovedAwaySteps, StringComparer.Ordinal),
        MigrationGeneration = source.MigrationGeneration,
        StoreGeneration = source.StoreGeneration,
        Iteration = source.Iteration,
        Status = source.Status,
        StateJson = source.StateJson,
        SubjectRecord = source.SubjectRecord,
        CreatedAt = source.CreatedAt,
        UpdatedAt = source.UpdatedAt,
    };

    private static InstanceDto ToDto(WorkflowInstanceRecord value) => new(
        value.Id, value.TenantId, value.DefinitionKey, value.DefinitionVersion, value.CurrentStep,
        value.Iteration, (int)value.Status, value.StateJson, Format(value.CreatedAt), Format(value.UpdatedAt), value.SubjectRecord,
        value.MovedAwaySteps.ToArray(), value.MigrationGeneration, value.StoreGeneration);

    private static WorkflowInstanceRecord FromDto(InstanceDto value)
    {
        if (!Enum.IsDefined((WorkflowStatus)value.Status))
            throw new InvalidDataException("Instance record carries an invalid status.");
        return new()
        {
            Id = value.Id,
            TenantId = value.TenantId,
            DefinitionKey = value.DefinitionKey,
            DefinitionVersion = value.DefinitionVersion,
            CurrentStep = value.CurrentStep,
            Iteration = value.Iteration,
            Status = (WorkflowStatus)value.Status,
            StateJson = value.StateJson,
            SubjectRecord = value.SubjectRecord,
            MovedAwaySteps = new HashSet<string>(value.MovedAwaySteps ?? [], StringComparer.Ordinal),
            MigrationGeneration = value.MigrationGeneration,
            StoreGeneration = value.StoreGeneration,
            CreatedAt = Parse(value.CreatedAt),
            UpdatedAt = Parse(value.UpdatedAt),
        };
    }

    private static WorkflowEventRecord FromDto(EventDto value) => new()
    {
        InstanceId = value.InstanceId,
        Seq = value.Seq,
        Step = value.Step,
        EventType = value.EventType,
        DataJson = value.DataJson,
        OccurredAt = Parse(value.At),
    };

    private static string Format(DateTimeOffset value) => value.ToString("O", CultureInfo.InvariantCulture);
    private static DateTimeOffset Parse(string value) => DateTimeOffset.ParseExact(value, "O", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);

    private enum JournalRecordType : byte { InstanceCreated = 1, Advanced = 2, Parked = 3, Migrated = 4 }
    private sealed record InstanceDto(string Id, string TenantId, string DefinitionKey, string DefinitionVersion, string CurrentStep, int Iteration, int Status, string StateJson, string CreatedAt, string UpdatedAt, WorkflowSubjectRecordReference? SubjectRecord = null, string[]? MovedAwaySteps = null, long MigrationGeneration = 0, long StoreGeneration = 0);
    private sealed record CreationDto(InstanceDto Instance, EventDto Event);
    private sealed record EventDto(string InstanceId, long Seq, string Step, string EventType, string DataJson, string At);
    private sealed record AdvanceDto(string InstanceId, int Iteration, string Step, string Key, string[] EffectPayloads, string ResultJson, EventDto Event, string NextStep, int NextStatus, string At);
    private sealed record ParkDto(string InstanceId, string Step, int Iteration, EventDto Event, string At);
    private sealed record MigrationDto(string InstanceId, string TargetVersion, string TargetStep, EventDto Event, string At);
}

/// <summary>DI registration for the durable file-journal workflow store.</summary>
public static class FileJournalWorkflowStoreServiceCollectionExtensions
{
    /// <summary>
    /// Registers a singleton <see cref="FileJournalWorkflowStore"/> as the
    /// <see cref="IWorkflowStore"/>. Refuses layering over an already-registered store —
    /// an ambiguous durable store is a wiring error, not a silent last-wins.
    /// </summary>
    public static IServiceCollection AddFileJournalWorkflowStore(
        this IServiceCollection services, FileJournalWorkflowStoreOptions options)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(options);
        options.Validate();
        if (services.Any(descriptor => descriptor.ServiceType == typeof(IWorkflowStore)))
            throw new InvalidOperationException(
                "An IWorkflowStore is already registered — the durable workflow store must be the sole store registration.");
        services.AddSingleton(sp => new FileJournalWorkflowStore(options, DurableWorkflowServiceCollectionExtensions.RequireClock(sp)));
        services.AddSingleton<IWorkflowStore>(sp => sp.GetRequiredService<FileJournalWorkflowStore>());
        return services;
    }
}
