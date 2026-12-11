using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Foundation.Assets.Common;
using Harborline.Kernel.Core;

namespace Harborline.Blocks.Calendar.Booking;

public sealed partial class BookingAllocationWrite
{
    /// <summary>The occupancy, joined to the Allocation's Records execution.</summary>
    private sealed class Participant(
        TenantId tenantId,
        ICalendarOccupancyCommit occupancy,
        Func<CancellationToken, Task<BookingOccupancyPlan>> plan) : IRecordWriteParticipant
    {
        private ICalendarOccupancyTransaction? _transaction;

        /// <summary>The staged events, once the stage succeeded.</summary>
        public IReadOnlyList<CalendarEvent>? Events { get; private set; }

        public async ValueTask StageAsync(RecordWriteRow row, CancellationToken cancellationToken)
        {
            var planned = await plan(cancellationToken).ConfigureAwait(false);
            var transaction = occupancy.Begin(tenantId, planned.Events, planned.ExpectedEpochs);
            // The occupancy's own operation is derived from the record's: one per Allocation, keyed like it, and carrying the
            // record's intent digest, so a replayed record can never publish a second occupancy.
            var operation = new KernelOperationIdentity(
                $"booking-occupancy:{row.RecordId}",
                $"booking-occupancy:{new RecordWriteOperationKey(row.Tenant, row.ActorId, row.OperationId).IdempotencyKey}",
                row.IntentDigest);
            var payload = JsonSerializer.SerializeToUtf8Bytes(new JsonObject
            {
                ["allocation_record_id"] = row.RecordId,
                ["event_ids"] = new JsonArray([.. planned.Events.Select(e => JsonValue.Create(e.Id.Value.ToString("D")))]),
            });
            var audit = new KernelAuditEvidence(Guid.NewGuid().ToString("N"), row.ActorId, row.RecordedAt, payload);
            await KernelTransactionBoundary.JoinAsync(
                new KernelCommand<IReadOnlyList<CalendarEvent>>(operation, planned.Events, audit), transaction, cancellationToken)
                .ConfigureAwait(false);
            _transaction = transaction;
            Events = planned.Events;
        }

        public ValueTask<RecordWriteCommit> CommitAsync(
            Func<CancellationToken, ValueTask<RecordWriteCommit>> commit, CancellationToken cancellationToken)
            => _transaction is { } transaction
                ? transaction.CommitAsync(async token =>
                {
                    var result = await commit(token).ConfigureAwait(false);
                    return new OccupancyCommit<RecordWriteCommit>(result, result.Disposition == RecordWriteCommitDisposition.Created);
                }, cancellationToken)
                : throw new InvalidOperationException("The occupancy commits only after it staged.");
    }
}
