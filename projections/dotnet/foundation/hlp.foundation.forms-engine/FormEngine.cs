using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Contract = Harborline.Contracts.Forms;
using Harborline.Contracts.Serialization;
using State = Harborline.Foundation.Forms.Models;
using Harborline.Foundation.Forms.Engine.Persistence;
using Harborline.Foundation.Forms.Engine.Projection;
using Harborline.Foundation.Forms.Engine.Security;
using Harborline.Foundation.RuleEngine;
using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Foundation.RuleEngine.Graph;
using Harborline.Foundation.RuleEngine.Environments;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.Core;

namespace Harborline.Foundation.Forms.Engine;

/// <summary>Coordinates tenant-scoped form rendering, validation, submission, projection delivery, and recovery.</summary>
public sealed class FormEngine : IFormEngine, IFormCandidateAcceptance
{
    private readonly IFormExecutionContextProvider _contexts;
    private readonly Harborline.Foundation.Forms.IFormDefinitionStore _definitions;
    private readonly Harborline.Foundation.Forms.IReuseResolver _reuse;
    private readonly ISchemaRegistry _schemas;
    private readonly IFormFieldSecurity _security;
    private readonly IFormSensitiveReadAudit _readAudit;
    private readonly IFormSubmissionTransactionStore _submissions;
    private readonly IFormProjectionSink _projections;
    private readonly FormEngineOptions _options;
    private readonly TimeProvider _clock;
    private readonly FormFieldBinding? _fieldBinding;
    private readonly IFormSubmitGateAccess? _submitGates;
    private readonly Harborline.Foundation.Forms.IFormRecordTypePolicyReader? _recordTypePolicies;
    private readonly Harborline.Foundation.Forms.IFormRecordCreationDeclarations? _recordCreations;
    private readonly IFormAcceptedRecordBodies? _recordBodies;
    private readonly IFormAcceptedCommandRevocations? _revocations;

    /// <summary>
    /// Creates an engine with the providers required to authorize, evaluate, protect, persist, and project forms.
    /// <paramref name="recordCreations"/> is the host producers' declaration of the Record Types a form's submissions create
    /// (K9); when it is null and <paramref name="projections"/> implements
    /// <see cref="Harborline.Foundation.Forms.IFormRecordCreationDeclarations"/>, the sink's own declaration is used. The
    /// definition store applies the same rule (<see cref="Harborline.Foundation.Forms.RecordCreationDeclarations.Select"/>)
    /// when given the same sink as its producer. <paramref name="recordBodies"/> maps an accepted form_only submission to the
    /// digest of the Records body its command creates (review M4); when it is null and <paramref name="projections"/>
    /// implements <see cref="IFormAcceptedRecordBodies"/>, the sink's own mapping is used.
    /// </summary>
    public FormEngine(
        IFormExecutionContextProvider contexts,
        Harborline.Foundation.Forms.IFormDefinitionStore definitions,
        Harborline.Foundation.Forms.IReuseResolver reuse,
        ISchemaRegistry schemas,
        IFormFieldSecurity security,
        IFormSensitiveReadAudit readAudit,
        IFormSubmissionTransactionStore submissions,
        IFormProjectionSink projections,
        FormEngineOptions? options,
        TimeProvider clock,
        IFormFieldBindingSource? fieldBindings = null,
        Harborline.Contracts.Fields.IFieldKindRuntime? fieldKinds = null,
        Harborline.Contracts.Fields.IFieldDomainRuntime? fieldDomains = null,
        IFormSubmitGateAccess? submitGates = null,
        Harborline.Foundation.Forms.IFormRecordTypePolicyReader? recordTypePolicies = null,
        Harborline.Foundation.Forms.IFormRecordCreationDeclarations? recordCreations = null,
        IFormAcceptedRecordBodies? recordBodies = null,
        IFormAcceptedCommandRevocations? revocations = null)
    {
        _recordBodies = recordBodies ?? projections as IFormAcceptedRecordBodies;
        _revocations = revocations ?? projections as IFormAcceptedCommandRevocations ?? submissions as IFormAcceptedCommandFenceStore;
        _submitGates = submitGates;
        _recordTypePolicies = recordTypePolicies;
        _recordCreations = Harborline.Foundation.Forms.RecordCreationDeclarations.Select(recordCreations, projections);
        _contexts = contexts ?? throw new ArgumentNullException(nameof(contexts));
        _definitions = definitions ?? throw new ArgumentNullException(nameof(definitions));
        _reuse = reuse ?? throw new ArgumentNullException(nameof(reuse));
        _schemas = schemas ?? throw new ArgumentNullException(nameof(schemas));
        _security = security ?? throw new ArgumentNullException(nameof(security));
        _readAudit = readAudit ?? throw new ArgumentNullException(nameof(readAudit));
        _submissions = submissions ?? throw new ArgumentNullException(nameof(submissions));
        _projections = projections ?? throw new ArgumentNullException(nameof(projections));
        _options = options ?? new FormEngineOptions();
        _options.Validate();
        _clock = clock ?? throw new ArgumentNullException(nameof(clock));
        if (fieldBindings is not null)
            _fieldBinding = new(fieldBindings, fieldKinds ?? throw new ArgumentNullException(nameof(fieldKinds)), fieldDomains ?? throw new ArgumentNullException(nameof(fieldDomains)));
    }

    /// <inheritdoc />
    public async ValueTask<Contract.FormView> RenderAsync(
        State.FormDefinitionId formId,
        Harborline.Foundation.Assets.Common.EntityId? instanceId,
        CancellationToken cancellationToken = default)
    {
        FormExecutionScope scope;
        var submitImpliesRead = false;
        try { scope = await RequiredScopeAsync(FormEngineAction.Read, cancellationToken).ConfigureAwait(false); }
        catch (FormEngineDeniedException) when (instanceId is null)
        {
            // forms-eng-8 (L342, L358): permission to submit implies reading the blank form, never a submission.
            scope = await RequiredScopeAsync(FormEngineAction.Submit, cancellationToken).ConfigureAwait(false);
            submitImpliesRead = true;
        }
        var head = await LoadPublishedAsync(scope, formId, cancellationToken).ConfigureAwait(false);
        if (submitImpliesRead) await RequireSubmitGateAsync(scope, head, operationId: null, caseReference: null, cancellationToken).ConfigureAwait(false);
        var definition = await ResolveEffectiveAsync(head, cancellationToken).ConfigureAwait(false);
        var instant = _clock.GetUtcNow();
        var bindings = _fieldBinding is null ? null : await _fieldBinding.ResolveAsync(scope, definition, cancellationToken);
        if (instanceId is null)
        {
            using var empty = JsonDocument.Parse("{}");
            var sensitive = definition.Overlay.Fields.Where(row => row.Value.PiiSensitivity == State.PiiSensitivity.Sensitive).Select(row => row.Key).ToHashSet(StringComparer.Ordinal);
            var rules = EvaluateRenderRules(definition, empty, instant, cancellationToken);
            var hiddenPages = FormCandidateEvaluator.HiddenPages(definition, empty, rules, instant, cancellationToken);
            return FormContractMapper.ToView(scope, definition, empty, sensitive, sensitive, rules, bindings, hiddenPages);
        }

        var submission = await ProviderAsync(() => _submissions.GetAsync(scope.Tenant, instanceId.Value, cancellationToken), cancellationToken).ConfigureAwait(false);
        if (submission is null) throw new FormEngineNotFoundException();
        var read = await ProviderAsync(
            () => _security.ReadAsync(scope, definition, submission, cancellationToken),
            cancellationToken).ConfigureAwait(false);
        using var projection = await ProviderAsync(
            () => BuildReadProjectionAsync(scope, submission, read, instant, cancellationToken),
            cancellationToken).ConfigureAwait(false);
        using var ruleCandidate = CandidateWithoutSensitiveFields(
            projection.Candidate, projection.SensitiveFields);
        var rulesResult = EvaluateRenderRules(definition, ruleCandidate, instant, cancellationToken);
        return FormContractMapper.ToView(
            scope,
            definition,
            projection.Candidate,
            projection.SensitiveFields,
            projection.WithheldFields,
            rulesResult, bindings,
            FormCandidateEvaluator.HiddenPages(definition, ruleCandidate, rulesResult, instant, cancellationToken));
    }

    /// <inheritdoc />
    public async ValueTask<Contract.ValidationResult> ValidateAsync(
        State.FormDefinitionId formId,
        JsonDocument candidate,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(candidate);
        var scope = await RequiredScopeAsync(FormEngineAction.Validate, cancellationToken).ConfigureAwait(false);
        State.FormDefinition definition;
        try { definition = await LoadEffectiveAsync(scope, formId, cancellationToken).ConfigureAwait(false); }
        catch (FormEngineNotFoundException)
        {
            return Invalid(new Contract.ValidationError { JsonPointer = "", Message = "The form was not found.", Kind = Contract.ValidationErrorKind.NotFound, Code = "form.engine.not-found" });
        }

        var creationGate = _fieldBinding is not null && definition.RecordTypeId is { } target && _recordTypePolicies is not null
            ? await ProviderAsync(() => _recordTypePolicies.GetCreationGateAsync(definition.Tenant, target, cancellationToken), cancellationToken).ConfigureAwait(false)
            : null;
        using var evaluation = await EvaluateAsync(scope, definition, candidate, _clock.GetUtcNow(), FormAcceptedCommandReadings.Qualifies(definition, creationGate), cancellationToken).ConfigureAwait(false);
        return new Contract.ValidationResult { IsValid = evaluation.Errors.Count == 0, Errors = evaluation.Errors };
    }

    /// <inheritdoc />
    public async ValueTask<FormCandidateAcceptance> AcceptAsync(
        State.FormDefinitionId formId,
        JsonDocument candidate,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(candidate);
        var scope = await RequiredScopeAsync(FormEngineAction.Validate, cancellationToken).ConfigureAwait(false);
        State.FormDefinition definition;
        try { definition = await LoadEffectiveAsync(scope, formId, cancellationToken).ConfigureAwait(false); }
        catch (FormEngineNotFoundException)
        {
            return new(JsonDocument.Parse(candidate.RootElement.GetRawText()), Invalid(new Contract.ValidationError { JsonPointer = "", Message = "The form was not found.", Kind = Contract.ValidationErrorKind.NotFound, Code = "form.engine.not-found" }));
        }

        using var evaluation = await EvaluateAsync(scope, definition, candidate, _clock.GetUtcNow(), acceptsStagedAttachments: false, cancellationToken).ConfigureAwait(false);
        return new(
            JsonDocument.Parse(evaluation.AcceptedCandidate.RootElement.GetRawText()),
            new Contract.ValidationResult { IsValid = evaluation.Errors.Count == 0, Errors = evaluation.Errors });
    }

    /// <inheritdoc />
    public async ValueTask<FormSubmitReceipt> SubmitAsync(FormSubmitRequest request, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(request.Candidate);
        ArgumentException.ThrowIfNullOrWhiteSpace(request.IdempotencyKey);
        var scope = await RequiredScopeAsync(FormEngineAction.Submit, cancellationToken).ConfigureAwait(false);
        var head = await LoadPublishedAsync(scope, request.FormId, cancellationToken).ConfigureAwait(false);
        var creationGate = await AdmitRecordCreationAsync(head, cancellationToken).ConfigureAwait(false);
        // ADR-0110 decision 1 (plan W6): a form_only target's submission is a durably accepted Records command. It needs a
        // store that holds the command and its fence; a store that would drop them refuses before anything is decided.
        var accepted = FormAcceptedCommandReadings.Qualifies(head, creationGate);
        if (accepted && (_submissions is not IFormAcceptedCommandStore || _recordBodies is null)) throw new FormEngineProviderUnavailableException();
        // Review F1 (fail closed, rule I-1): a role target's failed inline delivery is redelivered only through the port's
        // single-row lease, inside its own submitter's replay, and recovery never delivers it. A store without the port would
        // strand that row with no error reaching anyone, so the submit is refused here, before the gate is asked, as a
        // form_only submit is.
        if (head.RecordTypeId is not null && _submissions is not IFormAcceptedCommandStore) throw new FormEngineProviderUnavailableException();
        // Decision 1's revocation ordering (reading, accepted 2026-10-12): an accepted command's gate is decided inside
        // the acceptance transaction, so it is ordered against a revocation contending on the store's scope.
        var decideInside = accepted && FormAcceptedCommandReadings.DecideAcceptanceInsideTransaction;
        FormSubmitGateDecision? decision = null;
        State.FormDefinition? effective = null;
        if (!decideInside)
        {
            decision = await DecideSubmitGateAsync(scope, head, request.IdempotencyKey, request.CaseReference, bounded: false, cancellationToken).ConfigureAwait(false);
            effective = await ResolveEffectiveAsync(head, cancellationToken).ConfigureAwait(false);
            if (head.RecordTypeId is not null || decision?.Evidence is not null) RequireEffectiveIsHead(effective, head);
        }
        FormSubmissionCommit? commit = null;
        FormSubmitAuthorization? authorization = null;
        var transaction = await ProviderAsync(
            () => KernelTransactionBoundary.ExecutePreparedAsync(
                async token =>
                {
                    // Review M5: host code runs here while the store scope is held; a call back into a built-in store from this
                    // flow is refused at once (form.engine.store-reentrant) instead of deadlocking.
                    using var held = FormStoreReentrancy.Enter();
                    if (decideInside)
                    {
                        decision = await DecideSubmitGateAsync(scope, head, request.IdempotencyKey, request.CaseReference, bounded: true, token).ConfigureAwait(false);
                        effective = await ResolveEffectiveAsync(head, token).ConfigureAwait(false);
                        RequireEffectiveIsHead(effective, head);
                    }
                    var definition = effective ?? throw new InvalidOperationException("The effective definition was not resolved.");
                    RefuseCandidateStampOverrides(request.Candidate.RootElement);
                    var instant = _clock.GetUtcNow();
                    var capturedAt = request.CapturedAt ?? instant;
                    using var evaluation = await EvaluateAsync(scope, definition, request.Candidate, instant, accepted, token).ConfigureAwait(false);
                    if (evaluation.Errors.Count > 0) throw new FormEngineValidationException(evaluation.Errors);

                    var instanceId = new Harborline.Foundation.Assets.Common.EntityId("harborline", "forms", Guid.NewGuid().ToString("N"));
                    var protectedResult = await ProviderAsync(
                        () => _security.ProtectAsync(scope, definition, instanceId, evaluation.AcceptedCandidate, token), token).ConfigureAwait(false);
                    var fingerprint = Fingerprint(evaluation.AcceptedCandidate.RootElement);
                    var auditPayload = BuildSubmissionAuditPayload(definition, evaluation.AcceptedCandidate, protectedResult, instant, capturedAt);
                    var outboxId = Guid.NewGuid().ToString("N");
                    var receipt = new FormSubmitReceipt(instanceId, instant, FormProjectionStatus.Pending, Array.Empty<FormProjectionSkip>())
                    {
                        CapturedAt = capturedAt,
                    };
                    var auditId = Guid.NewGuid().ToString("N");
                    // ADR-0110 decision 1: the acceptance decision's own evidence is the audit's authority snapshot and the
                    // command's, so the command, its evidence and its delivery row commit in this one atomic submit.
                    var acceptanceEvidence = accepted ? decision?.Evidence ?? throw new FormEngineDeniedException() : null;
                    var acceptance = acceptanceEvidence is null
                        ? null
                        : Harborline.Foundation.Authorization.AuthoritySnapshotEncoding.Encode(acceptanceEvidence);
                    // Review M3: the snapshot must be exactly this acceptance's decision in the canonical spellings, or the
                    // Records completion could not bind it; review M4: the digest of the mapped Records body is bound now.
                    FormAcceptedRecordBodyDigest? body = null;
                    if (acceptanceEvidence is not null && acceptance is not null)
                    {
                        if (!FormAcceptedCommandEvidence.IsAcceptance(acceptance, scope.Tenant.Value, scope.ActorId,
                                FormSubmitGateAuthority.RecordId(definition.Id, definition.Version), acceptanceEvidence.At, instant))
                            throw new FormEngineDeniedException();
                        // Review R2-L3: host code inside the held scope, under the same bound as the acceptance decision.
                        body = await ProviderAsync(() => BoundedAsync(bodyToken => _recordBodies!.DigestAsync(
                            new(scope.Tenant, definition, definition.RecordTypeId!, evaluation.AcceptedCandidate), bodyToken), token), token).ConfigureAwait(false);
                        if (body is null || string.IsNullOrWhiteSpace(body.EncodingVersion) || string.IsNullOrWhiteSpace(body.Digest))
                            throw new FormEngineProviderUnavailableException();
                    }
                    commit = new FormSubmissionCommit(
                        request.IdempotencyKey,
                        new(instanceId, scope.Tenant, scope.PartyId, scope.ActorId, definition.Id, definition.Version, fingerprint, protectedResult.ProtectedCandidate, instant,
                            definition.SchemaRef, definition.RecordTypeId) { CapturedAt = capturedAt },
                        new(auditId, instanceId, scope.Tenant, scope.ActorId, auditPayload, instant)
                        {
                            AuthoritySnapshot = acceptance ?? ReadOnlyMemory<byte>.Empty,
                        },
                        new(outboxId, instanceId, scope.Tenant, scope.PartyId, scope.ActorId, definition.Id, definition.Version,
                            request.CaseReference, protectedResult.ProtectedCandidate.ToArray(), instant,
                            SchemaRef: definition.SchemaRef, RecordTypeId: definition.RecordTypeId)
                        {
                            AcceptedCommand = acceptance is null || acceptanceEvidence is null || body is null ? null : new FormAcceptedRecordCommand(outboxId,
                                FormAcceptedCommandReadings.OperationIdFor(instanceId), definition.RecordTypeId!, fingerprint, instant, acceptance)
                            {
                                AcceptanceAuditId = auditId,
                                AcceptanceDecidedAt = acceptanceEvidence.At,
                                BodyDigestEncoding = body.EncodingVersion,
                                BodyDigest = body.Digest,
                            },
                        },
                        receipt);
                    var operation = new KernelOperationIdentity(instanceId.ToString(), request.IdempotencyKey, fingerprint);
                    // D3: the gate's evidence is bound to this exact write before anything is staged.
                    if (decision is { Evidence: { } evidence })
                    {
                        authorization = new FormSubmitAuthorization(decision.Intent, instanceId, fingerprint, evidence);
                        authorization.RequireBinds(commit, operation);
                    }
                    return new KernelCommand<FormSubmissionCommit>(
                        operation,
                        commit,
                        new(commit.Audit.AuditId, commit.Audit.ActorId, commit.Audit.RecordedAt, commit.Audit.Payload)
                        {
                            AuthoritySnapshot = commit.Audit.AuthoritySnapshot,
                        });
                },
                new FormSubmissionKernelTransactionPort(_submissions),
                cancellationToken),
            cancellationToken).ConfigureAwait(false);
        var committed = transaction.Value
            ?? throw new InvalidOperationException(transaction.Refusal?.Code ?? "The kernel transaction did not return a result.");
        if (committed.Disposition == FormSubmissionCommitDisposition.Conflict) throw new FormEngineIdempotencyConflictException();
        if (committed.Disposition == FormSubmissionCommitDisposition.Replayed)
        {
            // D3 (F1): this call's evidence is attached to a replayed write only when the stored write is exactly the one
            // it authorized. A key bound to another submitter, form version, schema, target, case or payload conflicts
            // and discloses nothing; a store that cannot show the stored write is refused.
            var replayed = committed.Receipt!;
            var stored = committed.Stored ?? throw new FormEngineDeniedException();
            // D4 (R2-7): every caller-triggered retry, with or without evidence, discloses a receipt only to the caller
            // who submitted it; the idempotency key is not scoped by submitter.
            if (stored.Submission.Tenant != scope.Tenant
                || !StringComparer.Ordinal.Equals(stored.Submission.ActorId, scope.ActorId))
                throw new FormEngineIdempotencyConflictException();
            var answer = replayed;
            if (authorization is not null)
            {
                var rebound = authorization with { InstanceId = stored.Submission.InstanceId };
                if (!rebound.BindsCommit(stored) || replayed.InstanceId != stored.Submission.InstanceId)
                    throw new FormEngineIdempotencyConflictException();
                answer = replayed with { Authorization = rebound };
            }
            // Review R2-L2 (D4, K2): a targeted row without an accepted command (a role target) is ordinary work. Recovery
            // never delivers it (that would act as the submitter outside the submitter's request), so a failed inline delivery
            // is retried only here: by its own submitter's replay, after this request's current authorization, and decided
            // again at commit by the Records create (ADR-0100 decision 3).
            if (replayed.ProjectionStatus == FormProjectionStatus.Pending && stored.Projection.AcceptedCommand is null
                && stored.Projection.RecordTypeId is not null)
                return await RedeliverToSubmitterAsync(stored.Projection, answer, cancellationToken).ConfigureAwait(false);
            return answer;
        }
        var createdCommit = commit ?? throw new InvalidOperationException("The committed Forms submission was not prepared.");

        if (createdCommit.Projection.AcceptedCommand is not null)
        {
            // Plan W7: an accepted command is executed only as the configured worker, never as this submitter. Without a
            // worker it stays pending for recovery, with its fence open to a cancel.
            var status = FormProjectionStatus.Pending;
            if (CanExecuteAccepted && _options.AcceptedCommandWorkerId is { } worker)
            {
                var run = await AcceptedExecution().RunAsync(createdCommit.Projection, worker, cancellationToken).ConfigureAwait(false);
                status = run switch
                {
                    FormAcceptedCommandRun.Completed => FormProjectionStatus.Complete,
                    FormAcceptedCommandRun.Refused => FormProjectionStatus.Refused,
                    _ => FormProjectionStatus.Pending,
                };
                // A command settled by another transition (a cancel that won the fence first) reports what the store holds.
                if (run == FormAcceptedCommandRun.Settled) status = await SettledStatusAsync(createdCommit.Projection).ConfigureAwait(false);
            }
            else
            {
                try { await _submissions.ReleaseProjectionLeaseAsync(createdCommit.Projection.OutboxId, CancellationToken.None).ConfigureAwait(false); }
                catch { }
            }
            return createdCommit.Receipt with { ProjectionStatus = status, Authorization = authorization };
        }

        try
        {
            var delivered = await _projections.DeliverAsync(createdCommit.Projection, cancellationToken).ConfigureAwait(false);
            await _submissions.CompleteProjectionAsync(createdCommit.Projection.OutboxId, delivered.Skips, cancellationToken).ConfigureAwait(false);
            return createdCommit.Receipt with { ProjectionStatus = FormProjectionStatus.Complete, ProjectionSkips = delivered.Skips.ToArray(), Authorization = authorization };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            try { await _submissions.ReleaseProjectionLeaseAsync(createdCommit.Projection.OutboxId, CancellationToken.None).ConfigureAwait(false); }
            catch { }
            throw;
        }
        catch
        {
            await _submissions.RetryProjectionAsync(createdCommit.Projection.OutboxId, "form.engine.projection-pending", CancellationToken.None).ConfigureAwait(false);
            return createdCommit.Receipt with { Authorization = authorization };
        }
    }

    /// <inheritdoc />
    public async ValueTask<FormProjectionRecoveryResult> RecoverProjectionsAsync(
        int maximumDeliveries,
        CancellationToken cancellationToken = default)
    {
        if (maximumDeliveries is <= 0 or > FormEngineOptions.MaximumRecoveryBatch) throw new ArgumentOutOfRangeException(nameof(maximumDeliveries));
        _ = await RequiredScopeAsync(FormEngineAction.RecoverProjections, cancellationToken).ConfigureAwait(false);
        // Plan W7: the job-scoped context authorizes running recovery; an accepted command executes as the configured worker
        // identity (host configuration), with the submitter only as provenance. Ordinary projections are delivered as before.
        // Review M2: with no worker, or a sink that cannot execute accepted commands, they are never leased or claimed.
        var execution = AcceptedExecution();
        Func<FormProjectionEnvelope, CancellationToken, ValueTask<FormAcceptedCommandRun>>? runAccepted =
            CanExecuteAccepted && _options.AcceptedCommandWorkerId is { } worker ? (row, token) => execution.RunAsync(row, worker, token) : null;
        return await ProviderAsync(
            () => FormProjectionRecovery.RecoverAsync(_submissions, _projections, maximumDeliveries, cancellationToken, runAccepted),
            cancellationToken).ConfigureAwait(false);
    }

    // Review R2-L2: one inline redelivery of a role target's pending row inside its submitter's own request. The row is
    // leased first, so a concurrent replay or the original submit cannot deliver it twice; a store without the lease port
    // (a targeted submit to one is refused before this point since review F1), or a row another delivery holds, answers
    // the stored pending receipt. A failure records an attempt and stays pending.
    private async ValueTask<FormSubmitReceipt> RedeliverToSubmitterAsync(FormProjectionEnvelope stored, FormSubmitReceipt answer, CancellationToken cancellationToken)
    {
        if (_submissions is not IFormAcceptedCommandStore commands) return answer;
        FormProjectionEnvelope? row;
        try { row = await commands.LeasePendingProjectionAsync(stored.Tenant, stored.OutboxId, cancellationToken).ConfigureAwait(false); }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch { return answer; }
        if (row is null) return answer;
        if (row.AcceptedCommand is not null || row.InstanceId != answer.InstanceId)
        {
            await ReleaseQuietlyAsync(row.OutboxId).ConfigureAwait(false);
            return answer;
        }
        try
        {
            var delivered = await _projections.DeliverAsync(row, cancellationToken).ConfigureAwait(false);
            await _submissions.CompleteProjectionAsync(row.OutboxId, delivered.Skips, cancellationToken).ConfigureAwait(false);
            return answer with { ProjectionStatus = FormProjectionStatus.Complete, ProjectionSkips = delivered.Skips.ToArray() };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            await ReleaseQuietlyAsync(row.OutboxId).ConfigureAwait(false);
            throw;
        }
        catch
        {
            try { await _submissions.RetryProjectionAsync(row.OutboxId, "form.engine.projection-pending", CancellationToken.None).ConfigureAwait(false); }
            catch { await ReleaseQuietlyAsync(row.OutboxId).ConfigureAwait(false); }
            return answer;
        }
    }

    private async ValueTask ReleaseQuietlyAsync(string outboxId)
    {
        try { await _submissions.ReleaseProjectionLeaseAsync(outboxId, CancellationToken.None).ConfigureAwait(false); }
        catch { }
    }

    // Review M5 and R2-L3: host code called while the acceptance holds the store scope waits at most
    // FormEngineOptions.AcceptanceDecisionTimeout. On expiry its own token is cancelled and the submit is refused
    // form.engine.resource-bound, so the scope is released; only the bound's own expiry is resource-bound.
    // Review F2: the expiry is told apart by which task faulted, never by whether the call has completed, which can change
    // between the deadline firing and the filter running. A TimeoutException that is the call's own fault (WaitAsync passes the
    // call's exception through as the same instance) is the host's and passes on; any other one is the deadline's.
    private async ValueTask<T> BoundedAsync<T>(Func<CancellationToken, ValueTask<T>> call, CancellationToken cancellationToken)
    {
        using var expiry = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        Task<T>? running = null;
        try
        {
            running = call(expiry.Token).AsTask();
            return await running.WaitAsync(_options.AcceptanceDecisionTimeout, _clock, cancellationToken).ConfigureAwait(false);
        }
        catch (TimeoutException timeout) when (running is not null && !IsOwnFault(running, timeout))
        {
            await expiry.CancelAsync().ConfigureAwait(false);
            throw new FormEngineResourceBoundException(new AcceptanceBoundExpiredException(timeout));
        }
    }

    private static bool IsOwnFault(Task task, Exception exception) =>
        task.IsFaulted && task.Exception is { } faults && faults.InnerExceptions.Contains(exception);

    // Marks the resource-bound refusal BoundedAsync raises for its own expiry, which no host code can construct, so a host
    // port's own FormEngineResourceBoundException is never mistaken for it.
    private sealed class AcceptanceBoundExpiredException(Exception innerException)
        : TimeoutException("The acceptance bound expired.", innerException);

    private FormAcceptedCommandExecution AcceptedExecution() =>
        new(_submissions, _projections, _definitions, _clock, _options.AcceptedCommandBindingRetryLimit, _revocations);

    // Review M2: accepted commands execute only with a configured worker and a sink that declares it executes them.
    private bool CanExecuteAccepted => _options.AcceptedCommandWorkerId is not null && _projections.ExecutesAcceptedCommands;

    private async ValueTask<FormProjectionStatus> SettledStatusAsync(FormProjectionEnvelope row)
    {
        try
        {
            return _submissions is IFormAcceptedCommandStore commands
                && await commands.GetAcceptedCommandAsync(row.Tenant, row.OutboxId, CancellationToken.None).ConfigureAwait(false) is { } command
                ? FormSubmissionStoreModel.ReceiptStatus(command.State)
                : FormProjectionStatus.Pending;
        }
        catch
        {
            return FormProjectionStatus.Pending;
        }
    }

    private async ValueTask<State.FormDefinition> LoadEffectiveAsync(FormExecutionScope scope, State.FormDefinitionId id, CancellationToken cancellationToken)
        => await ResolveEffectiveAsync(await LoadPublishedAsync(scope, id, cancellationToken).ConfigureAwait(false), cancellationToken).ConfigureAwait(false);

    private async ValueTask<State.FormDefinition> LoadPublishedAsync(FormExecutionScope scope, State.FormDefinitionId id, CancellationToken cancellationToken)
    {
        State.FormDefinition? definition;
        try { definition = await _definitions.GetCurrentPublishedAsync(scope.Tenant, id, cancellationToken).ConfigureAwait(false); }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception ex) { throw new FormEngineProviderUnavailableException(ex); }
        return definition ?? throw new FormEngineNotFoundException();
    }

    // forms-eng-2: the form's own gate is checked on the published head, before reuse, bindings or the candidate
    // are resolved. A declared gate with no host port, or any port failure, refuses (deny by default).
    // D3: a form with a record type target is refused unless the decider's own evidence binds the asked intent; a
    // form_only or engine target with no gate is refused outright. A form without a target keeps the verdict-only path.
    // The intent, and its one clock read, exist only when a gate is asked, so an ungated submit keeps its single
    // in-scope submit instant.
    // K9: the host producers' declaration of what the submission creates is authoritative over missing form metadata. A
    // declaration that fails or names more than one type denies, and so does a head whose target is not exactly the
    // declared type, including a head with no target: K9 permits a legacy mapping only "where the compatibility contract
    // permits it", and no Platform contract defines one (Platform has no legacy Records-creating form, census A1), so the
    // write is refused until the form is migrated to a revision that targets the type. Binding a mapped type into the
    // accepted command is a W8 dependency; until then this guard stays fail closed.
    private async ValueTask<FormSubmitGateDecision?> RequireSubmitGateAsync(
        FormExecutionScope scope, State.FormDefinition head, string? operationId, string? caseReference, CancellationToken cancellationToken)
    {
        _ = await AdmitRecordCreationAsync(head, cancellationToken).ConfigureAwait(false);
        return await DecideSubmitGateAsync(scope, head, operationId, caseReference, bounded: false, cancellationToken).ConfigureAwait(false);
    }

    // The record-creation half of the gate check (K9, D3, K6): the producers' declaration and the target's creation policy,
    // read without asking the decider. Returns the target's creation gate, or null for a form without a target; denies a
    // failing or ambiguous declaration, a head not targeting its declared type, an unresolvable policy, an engine target and
    // an ungated form_only target.
    private async ValueTask<Harborline.Foundation.Forms.RecordTypeCreationGate?> AdmitRecordCreationAsync(
        State.FormDefinition head, CancellationToken cancellationToken)
    {
        string? declared;
        try
        {
            declared = await Harborline.Foundation.Forms.RecordCreationDeclarations
                .ResolveAsync(_recordCreations, head.Tenant, head.Id, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch { throw new FormEngineDeniedException(); }
        if (declared is not null && !StringComparer.Ordinal.Equals(head.RecordTypeId, declared))
            throw new FormEngineDeniedException();
        if (head.RecordTypeId is not { } target) return null;
        Harborline.Foundation.Forms.RecordTypeCreationGate creationGate;
        try
        {
            // K6: no reader, a failing reader or an unknown type denies; Forms never defaults a policy.
            creationGate = await Harborline.Foundation.Forms.RecordTypeCreationPolicy
                .ResolveAsync(_recordTypePolicies, head.Tenant, target, cancellationToken).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch { throw new FormEngineDeniedException(); }
        if (creationGate == Harborline.Foundation.Forms.RecordTypeCreationGate.Engine) throw new FormEngineDeniedException();
        if (head.SubmitGate is null && creationGate == Harborline.Foundation.Forms.RecordTypeCreationGate.FormOnly)
            throw new FormEngineDeniedException();
        return creationGate;
    }

    // The decider half of the gate check (forms-eng-2, D3): the form's own gate asked once for the exact intent, at one
    // clock read. A form with a target needs the decider's evidence bound to the intent; a form without one keeps the
    // verdict-only path. No gate asks nothing.
    // Inside an acceptance (bounded), the decision is held to FormEngineOptions.AcceptanceDecisionTimeout and a re-entrant
    // store call surfaces as form.engine.store-reentrant (review M5).
    private async ValueTask<FormSubmitGateDecision?> DecideSubmitGateAsync(
        FormExecutionScope scope, State.FormDefinition head, string? operationId, string? caseReference, bool bounded, CancellationToken cancellationToken)
    {
        var targeted = head.RecordTypeId is not null;
        if (head.SubmitGate is not { } gate) return null;
        var intent = new FormSubmitIntent(scope.Tenant, scope.ActorId, head.Id, head.Version, head.SchemaRef,
            head.RecordTypeId, operationId, _clock.GetUtcNow(), gate, caseReference);
        FormSubmitGateDecision? decision;
        // Inside an acceptance the decider gets its own token, cancelled when the bound expires, so an abandoned decision
        // is also asked to stop (review M5; BoundedAsync).
        var gates = _submitGates;
        try
        {
            if (!gate.IsWellFormed || gates is null) decision = null;
            else if (!bounded) decision = await gates.DecideAsync(new(scope, head, gate, intent), cancellationToken).ConfigureAwait(false);
            else
            {
                IFormSubmitGateAccess access = gates;
                decision = await BoundedAsync(token => access.DecideAsync(new(scope, head, gate, intent), token), cancellationToken).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        // BoundedAsync maps only the bound's own expiry to resource-bound; a TimeoutException the decider raised itself is a
        // failed decision and denied. Either way the submit is refused and nothing persists.
        catch (FormEngineResourceBoundException expired) when (expired.InnerException is AcceptanceBoundExpiredException) { throw; }
        catch (FormEngineStoreReentrancyException) { throw; }
        catch { decision = null; }
        if (decision is null || decision.Intent != intent) throw new FormEngineDeniedException();
        if (decision.Evidence is not { } evidence)
        {
            if (targeted || !decision.Satisfied) throw new FormEngineDeniedException();
            return decision;
        }

        // Evidence for any other request is withheld from the denial, as AccessProvider withholds it.
        if (!FormSubmitGateAuthority.Binds(evidence, intent)) throw new FormEngineDeniedException();
        if (!decision.Satisfied || !evidence.Allowed) throw new FormEngineDeniedException(evidence);
        return decision;
    }

    // D3: for a form with a record type target, reuse expansion may rewrite the overlay only; the effective definition
    // must still be the exact revision, schema reference, record type and gate the published head carried (and the
    // gate decided), or the submit is denied before anything is evaluated or persisted.
    private static void RequireEffectiveIsHead(State.FormDefinition effective, State.FormDefinition head)
    {
        if (effective.Tenant != head.Tenant
            || effective.Id != head.Id
            || effective.Version != head.Version
            || effective.SchemaRef != head.SchemaRef
            || !StringComparer.Ordinal.Equals(effective.RecordTypeId, head.RecordTypeId)
            || effective.SubmitGate != head.SubmitGate)
            throw new FormEngineDeniedException();
    }

    private async ValueTask<State.FormDefinition> ResolveEffectiveAsync(State.FormDefinition definition, CancellationToken cancellationToken)
    {
        try
        {
            var effective = (await _reuse.ResolveAsync(definition, cancellationToken).ConfigureAwait(false)).Effective;
            if (effective.Overlay.Sections.Any(section => ContainsReference(section.Items)))
                throw new FormEngineValidationException([new Contract.ValidationError
                {
                    JsonPointer = "",
                    Message = "A reusable form reference could not be resolved.",
                    Kind = Contract.ValidationErrorKind.Schema,
                    Code = "unresolved-reference",
                }]);
            return effective;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (FormEngineException) { throw; }
        catch (Harborline.Foundation.Forms.Exceptions.ReuseResolutionException) { throw; }
        catch (Exception ex) { throw new FormEngineProviderUnavailableException(ex); }
    }

    private static bool ContainsReference(IReadOnlyList<State.FormItem>? items) =>
        items?.Any(item => item.Kind == State.FormItemKind.Reference || ContainsReference(item.Items)) == true;

    private async ValueTask<FormCandidateEvaluation> EvaluateAsync(FormExecutionScope scope, State.FormDefinition definition, JsonDocument candidate, DateTimeOffset instant, bool acceptsStagedAttachments, CancellationToken cancellationToken)
    {
        try
        {
            var bindings = _fieldBinding is null ? null : await _fieldBinding.ResolveAsync(scope, definition, cancellationToken);
            var evaluation = await FormCandidateEvaluator.EvaluateAsync(scope, definition, candidate, _schemas, _options.MaximumCandidateBytes, instant, cancellationToken,
                acceptsStagedAttachments ? bindings : null).ConfigureAwait(false);
            if (bindings is null || evaluation.AcceptedCandidate.RootElement.ValueKind != JsonValueKind.Object) return evaluation;
            var errors = evaluation.Errors.ToList();
            foreach (var (name, binding) in bindings)
            {
                evaluation.AcceptedCandidate.RootElement.TryGetProperty(name, out var value);
                errors.AddRange(_fieldBinding!.Validate(binding, value, FormFieldBinding.Pointer(name)).Select(refusal => new Contract.ValidationError
                {
                    Code = refusal.Code, JsonPointer = refusal.JsonPointer, Message = refusal.Message, Kind = Contract.ValidationErrorKind.Schema,
                }));
            }
            return evaluation with { Errors = errors };
        }
        catch (Harborline.Contracts.Fields.FieldAdmissionException) { throw; }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception ex) when (ex is RuleEngineTimeoutException or TimeoutException) { throw new FormEngineResourceBoundException(ex); }
        catch (RuleCompilationException ex) { throw new FormEngineValidationException([CompileRefusal(definition, ex)]); }
        catch (Exception ex) { throw new FormEngineProviderUnavailableException(ex); }
    }

    // ck-7 S5: a compile refusal keeps the compiler's params and names the rule. A graph-level refusal such as the
    // static work ceiling (rule.compile.work_exceeded, T-818) has no rule id, so it names the first rule refused
    // with the same code on its own, and none when only the combination is refused.
    private static Contract.ValidationError CompileRefusal(State.FormDefinition definition, RuleCompilationException exception)
    {
        var parameters = new Dictionary<string, string>(exception.Params, StringComparer.Ordinal);
        var rule = exception.RuleId
            ?? definition.Overlay.Rules.FirstOrDefault(row => RefusedAlone(row, exception.Code))?.Id;
        if (rule is not null) parameters["rule"] = rule;
        return new Contract.ValidationError
        {
            JsonPointer = "",
            Message = "A form rule could not be compiled.",
            Kind = Contract.ValidationErrorKind.Schema,
            Code = exception.Code,
            Params = parameters.Count == 0 ? default : Optional<IReadOnlyDictionary<string, string>>.Some(parameters),
        };
    }

    private static bool RefusedAlone(State.RuleDefinition rule, string code)
    {
        try { _ = RuleCompiler.Compile([FormContractMapper.ToContractRule(rule)]); }
        catch (RuleCompilationException ex) { return ex.Code == code; }
        return false;
    }

    private RuleEvaluationResult? EvaluateRenderRules(State.FormDefinition definition, JsonDocument candidate, DateTimeOffset instant, CancellationToken cancellationToken)
    {
        if (definition.Overlay.Rules.Count == 0 || candidate.RootElement.ValueKind != JsonValueKind.Object) return null;
        try
        {
            var compiled = RuleCompiler.Compile(definition.Overlay.Rules.Select(FormContractMapper.ToContractRule).ToArray());
            return compiled.RuleCount == 0 ? null : new FormRuleGraph(compiled, new PinnedClock(instant), FormsExpressionEnvironment.Admitted.For(EvaluationPhase.Render)).EvaluateInstance(RuleInstance.FromJson(JsonNode.Parse(candidate.RootElement.GetRawText())!.AsObject()), cancellationToken);
        }
        catch (Exception ex) when (ex is RuleCompilationException or RuleEngineTimeoutException) { throw new FormEngineProviderUnavailableException(ex); }
    }

    private async ValueTask<FormReadProjection> BuildReadProjectionAsync(
        FormExecutionScope scope,
        FormSubmissionRecord submission,
        FormReadableCandidate read,
        DateTimeOffset instant,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(read);
        var candidate = new JsonObject();
        var sensitive = new HashSet<string>(StringComparer.Ordinal);
        var withheld = new HashSet<string>(StringComparer.Ordinal);
        var seen = new HashSet<string>(StringComparer.Ordinal);

        foreach (var field in read.Fields)
        {
            if (string.IsNullOrWhiteSpace(field.FieldName) || !seen.Add(field.FieldName))
                throw new InvalidOperationException("Forms security returned an invalid or duplicate field decision.");
            if (field.RequiredAudits.Any(audit =>
                    !string.Equals(audit.FieldName, field.FieldName, StringComparison.Ordinal)))
                throw new InvalidOperationException("Forms security returned an audit for a different field.");

            if (field.IsSensitive) sensitive.Add(field.FieldName);
            var decryptGrants = field.RequiredAudits.Where(audit =>
                audit.Kind == FormSensitiveReadAuditKind.DecryptOnRender &&
                audit.Outcome == FormSensitiveReadAuditOutcome.Granted).ToArray();

            var validPlaintext = field.Disposition == FormFieldReadDisposition.Plaintext &&
                                 !field.IsSensitive &&
                                 field.ProjectedValue.HasValue &&
                                 field.RequiredAudits.Count == 0;
            var validWithheld = field.Disposition == FormFieldReadDisposition.Withheld &&
                                field.IsSensitive &&
                                !field.ProjectedValue.HasValue &&
                                decryptGrants.Length == 0;
            var validGrant = field.Disposition == FormFieldReadDisposition.DecryptGranted &&
                             field.IsSensitive &&
                             field.ProjectedValue.HasValue &&
                             decryptGrants.Length == 1 &&
                             !string.IsNullOrWhiteSpace(decryptGrants[0].DecryptCapabilityId) &&
                             string.Equals(
                                 decryptGrants[0].Permission,
                                 FormEnginePermissions.DecryptSensitive,
                                 StringComparison.Ordinal) &&
                             string.Equals(
                                 decryptGrants[0].Purpose,
                                 FormEnginePermissions.DecryptOnRenderPurpose,
                                 StringComparison.Ordinal);
            if (!validPlaintext && !validWithheld && !validGrant)
                throw new InvalidOperationException("Forms security returned an inconsistent field decision.");

            foreach (var audit in field.RequiredAudits.Where(audit =>
                         audit.Outcome != FormSensitiveReadAuditOutcome.Granted))
            {
                try
                {
                    await AppendReadAuditAsync(
                        scope, submission.InstanceId, audit, instant, cancellationToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
                catch { }
            }

            if (validWithheld)
            {
                withheld.Add(field.FieldName);
                continue;
            }

            if (validGrant)
            {
                try
                {
                    await AppendReadAuditAsync(
                        scope, submission.InstanceId, decryptGrants[0], instant, cancellationToken).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
                catch
                {
                    withheld.Add(field.FieldName);
                    continue;
                }
            }

            candidate[field.FieldName] = JsonNode.Parse(field.ProjectedValue!.Value.GetRawText());
        }

        return new(
            JsonDocument.Parse(JsonSerializer.SerializeToUtf8Bytes(candidate)),
            sensitive,
            withheld);
    }

    private ValueTask AppendReadAuditAsync(
        FormExecutionScope scope,
        Harborline.Foundation.Assets.Common.EntityId instanceId,
        FormSensitiveReadAuditEvent audit,
        DateTimeOffset instant,
        CancellationToken cancellationToken) =>
        _readAudit.AppendAsync(
            new(scope.Tenant, instanceId, scope.ActorId, audit, instant),
            cancellationToken);

    private sealed class PinnedClock(DateTimeOffset instant) : TimeProvider
    {
        /// <inheritdoc />
        public override DateTimeOffset GetUtcNow() => instant;
    }

    private static JsonDocument CandidateWithoutSensitiveFields(
        JsonDocument candidate,
        IReadOnlySet<string> sensitiveFields)
    {
        var node = JsonNode.Parse(candidate.RootElement.GetRawText())!.AsObject();
        foreach (var field in sensitiveFields) node.Remove(field);
        return JsonDocument.Parse(JsonSerializer.SerializeToUtf8Bytes(node));
    }

    private sealed record FormReadProjection(
        JsonDocument Candidate,
        IReadOnlySet<string> SensitiveFields,
        IReadOnlySet<string> WithheldFields) : IDisposable
    {
        /// <inheritdoc />
        public void Dispose() => Candidate.Dispose();
    }

    private async ValueTask<FormExecutionScope> RequiredScopeAsync(FormEngineAction action, CancellationToken cancellationToken)
    {
        try
        {
            var scope = await _contexts.GetRequiredAsync(action, cancellationToken).ConfigureAwait(false);
            if (scope.Tenant == default || scope.PartyId == Guid.Empty || string.IsNullOrWhiteSpace(scope.ActorId) || scope.Roles is null) throw new FormEngineDeniedException();
            // D3 / plan W5: an engine or reserved principal never submits, whatever context provider produced the scope.
            if (action == FormEngineAction.Submit && ReservedFormPrincipals.IsReserved(scope.ActorId)) throw new FormEngineDeniedException();
            return scope with { Roles = scope.Roles.Distinct(StringComparer.Ordinal).ToArray() };
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (FormExecutionTenantUnavailableException) when (action == FormEngineAction.Read) { throw new FormEngineNotFoundException(); }
        catch (FormExecutionTenantUnavailableException) { throw new FormEngineDeniedException(); }
        catch (FormEngineDeniedException) { throw; }
        catch { throw new FormEngineDeniedException(); }
    }

    private static async ValueTask<T> ProviderAsync<T>(Func<ValueTask<T>> operation, CancellationToken cancellationToken)
    {
        try { return await operation().ConfigureAwait(false); }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (FormEngineException) { throw; }
        // An accepted command resolves reuse inside its transaction; a reuse refusal keeps its own type there too.
        catch (Harborline.Foundation.Forms.Exceptions.ReuseResolutionException) { throw; }
        catch (Exception ex) { throw new FormEngineProviderUnavailableException(ex); }
    }

    private static Contract.ValidationResult Invalid(params Contract.ValidationError[] errors) => new() { IsValid = false, Errors = errors };

    private static void RefuseCandidateStampOverrides(JsonElement candidate)
    {
        if (candidate.ValueKind != JsonValueKind.Object) return;
        if (candidate.TryGetProperty("submitter", out _)) throw new FormEngineStampOverrideException("submitter");
        if (candidate.TryGetProperty("submitted_at", out _)) throw new FormEngineStampOverrideException("submitted_at");
    }

    private byte[] BuildSubmissionAuditPayload(
        State.FormDefinition definition,
        JsonDocument acceptedCandidate,
        FormProtectionResult protectedResult,
        DateTimeOffset submittedAt,
        DateTimeOffset capturedAt)
    {
        var acceptedNames = acceptedCandidate.RootElement.EnumerateObject()
            .Select(property => property.Name)
            .Order(StringComparer.Ordinal)
            .ToArray();
        var protectedNames = protectedResult.SensitiveFields.Order(StringComparer.Ordinal).ToArray();
        var payload = new JsonObject
        {
            ["op"] = "form-instance-mint",
            ["form"] = definition.Id.Value,
            ["version"] = definition.Version.ToString(),
            ["encryptedFields"] = new JsonArray(protectedNames.Select(value => JsonValue.Create(value)).ToArray()),
            ["operation"] = "submit",
            ["definitionId"] = definition.Id.Value,
            ["definitionVersion"] = definition.Version.ToString(),
            ["schemaRef"] = definition.SchemaRef.Value,
            ["engineVersion"] = _options.EngineVersion,
            ["acceptedFields"] = new JsonArray(acceptedNames.Select(value => JsonValue.Create(value)).ToArray()),
            ["protectedFields"] = new JsonArray(protectedNames.Select(value => JsonValue.Create(value)).ToArray()),
            ["binding"] = new JsonObject
            {
                ["schemaRef"] = definition.SchemaRef.Value,
                ["definitionId"] = definition.Id.Value,
                ["definitionVersion"] = definition.Version.ToString(),
                ["engineVersion"] = _options.EngineVersion,
                ["localeChain"] = new JsonArray(_options.LocaleChain.Select(value => JsonValue.Create(value)).ToArray()),
                ["submittedAt"] = submittedAt,
            },
        };

        if (RequiresFullProjectionSnapshot(definition.Overlay))
        {
            payload["snapshot"] = new JsonObject
            {
                ["mode"] = "full-projection",
                ["capturedAt"] = capturedAt,
                ["projection"] = JsonNode.Parse(protectedResult.ProtectedCandidate.AsSpan()),
            };
        }

        return JsonSerializer.SerializeToUtf8Bytes(payload);
    }

    /// <summary>The coding system a capture-policy tag declares.</summary>
    public const string CapturePolicySystem = "harborline/capture-policy";

    /// <summary>
    /// The pre-rename spelling of <see cref="CapturePolicySystem"/> (ticket 288 slice 2). The policy
    /// vocabulary is unchanged -- the same capture-as-shown / compliance-grade codes under the
    /// Harborline identity -- and an overlay authored before the rename still asks for a full
    /// projection snapshot, so it is accepted on read. New overlays are authored with
    /// <see cref="CapturePolicySystem"/>.
    /// </summary>
    public const string LegacyCapturePolicySystem = "shipyard/capture-policy";

    private static bool IsCapturePolicy(string system) =>
        string.Equals(system, CapturePolicySystem, StringComparison.Ordinal)
        || string.Equals(system, LegacyCapturePolicySystem, StringComparison.Ordinal);

    private static bool RequiresFullProjectionSnapshot(State.HarborlineOverlay overlay)
    {
        static bool ContainsCaptureTag(State.AspectOverlay? aspects) => aspects?.Classification?.Tags.Any(tag =>
            IsCapturePolicy(tag.System) &&
            (string.Equals(tag.Code, "capture-as-shown", StringComparison.Ordinal) ||
             string.Equals(tag.Code, "compliance-grade", StringComparison.Ordinal))) == true;

        return ContainsCaptureTag(overlay.Aspects) ||
               overlay.Sections.Any(section => ContainsCaptureTag(section.Aspects)) ||
               overlay.Fields.Values.Any(field => ContainsCaptureTag(field.Aspects));
    }

    private static string Fingerprint(JsonElement element)
    {
        var buffer = new System.Buffers.ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer)) WriteCanonical(writer, element);
        return Convert.ToHexString(SHA256.HashData(buffer.WrittenSpan)).ToLowerInvariant();
    }

    private static void WriteCanonical(Utf8JsonWriter writer, JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in element.EnumerateObject().OrderBy(row => row.Name, StringComparer.Ordinal)) { writer.WritePropertyName(property.Name); WriteCanonical(writer, property.Value); }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray(); foreach (var value in element.EnumerateArray()) WriteCanonical(writer, value); writer.WriteEndArray();
                break;
            default: element.WriteTo(writer); break;
        }
    }
}
