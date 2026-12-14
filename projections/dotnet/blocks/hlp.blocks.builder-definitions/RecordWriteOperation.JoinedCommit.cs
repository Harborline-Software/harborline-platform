using Harborline.Kernel.Core;

namespace Harborline.Blocks.BuilderDefinitions;

public sealed partial class RecordWriteOperation
{
    // The host transaction with a participant wrapped around its one commit; everything else is the host's own.
    private sealed class JoinedCommit(IKernelPreparedTransaction<RecordWriteRow, RecordWriteCommit> inner, IRecordWriteParticipant participant)
        : IKernelPreparedTransaction<RecordWriteRow, RecordWriteCommit>
    {
        public ValueTask StageOperationAsync(KernelOperationIdentity operation, CancellationToken cancellationToken = default)
            => inner.StageOperationAsync(operation, cancellationToken);
        public ValueTask StageRecordAsync(RecordWriteRow record, CancellationToken cancellationToken = default)
            => inner.StageRecordAsync(record, cancellationToken);
        public ValueTask StageAuditAsync(KernelAuditEvidence audit, CancellationToken cancellationToken = default)
            => inner.StageAuditAsync(audit, cancellationToken);
        public ValueTask<RecordWriteCommit> CommitAsync(CancellationToken cancellationToken = default)
            => participant.CommitAsync(inner.CommitAsync, cancellationToken);
        public ValueTask RollbackAsync(CancellationToken cancellationToken = default) => inner.RollbackAsync(cancellationToken);
        public ValueTask DisposeAsync() => inner.DisposeAsync();
    }

}
