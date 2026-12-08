using Harborline.Blocks.BuilderDefinitions;
using Harborline.Contracts.Authorization;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms.Engine.Authoring;
using Harborline.Foundation.Forms.Engine.DependencyInjection;
using Harborline.Foundation.Forms.Models;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Harborline.Foundation.Forms.Engine.Tests;

/// <summary>
/// The submit-gate seed migration (forms-ck-4, T-756) gates legacy Published forms and republishes them. Since
/// T-1187/forms-store-written-only-through-the-publisher it sits beside the authoring publisher and publishes through it, so
/// each revision passes the same validate step as an authored one (ADR-0071 decision 5), with phase <c>publish</c>.
/// Oracles: the phase is the slice record's literal; the gate-name codes and pointers are the T-485 slice records'
/// literals; versions are SemVer 2.0.0 §6 patch increments of the seeded rows.
/// </summary>
public sealed class SubmitGateSeedMigrationTests
{
    private static readonly DateTimeOffset Now = new(2026, 9, 25, 12, 0, 0, TimeSpan.Zero);
    private static readonly TenantId Tenant = new("tenant:acme");
    private const string Schema = "sha256:seed-migration";
    private static readonly RoleReference Inspector = RoleReference.Domain("inspector");
    private static readonly RecordStandingReference Author = new("author");

    [Fact(DisplayName = "forms-ck-4: the submit-gate seed migration republishes explicitly mapped legacy forms once and reports unmapped forms")]
    public async Task RepublishesLegacyFormsOnceAndReportsFormsWithoutReplacementGates()
    {
        await using var host = Host.Create();
        var alpha = Form("alpha");
        var beta = Form("beta");
        var unmapped = Form("unmapped");
        host.Store.SeedLegacy(alpha, beta, unmapped);

        var gates = new Dictionary<FormDefinitionId, SubmitGate>
        {
            [alpha.Id] = new SubmitGate(Role: Inspector),
            [beta.Id] = new SubmitGate(Standing: Author),
        };
        var result = await host.Migration.ApplyAsync(Tenant, gates);

        Assert.Equal([alpha.Id, beta.Id], result.Published.Select(definition => definition.Id));
        Assert.Equal([unmapped.Id], result.Skipped.Select(definition => definition.Id));

        var originalAlpha = await host.Store.GetAsync(Tenant, alpha.Id, alpha.Version);
        var migratedAlpha = await host.Store.GetCurrentPublishedAsync(Tenant, alpha.Id);
        var migratedBeta = await host.Store.GetCurrentPublishedAsync(Tenant, beta.Id);
        Assert.Equal(alpha, originalAlpha);
        Assert.Null(originalAlpha.SubmitGate);
        Assert.NotNull(migratedAlpha);
        Assert.NotNull(migratedBeta);
        Assert.Equal((new SemanticVersion(1, 0, 1), FormDefinitionStatus.Published), (migratedAlpha!.Version, migratedAlpha.Status));
        Assert.Equal((new SemanticVersion(1, 0, 1), FormDefinitionStatus.Published), (migratedBeta!.Version, migratedBeta.Status));
        Assert.Equal(new SubmitGate(Role: Inspector), migratedAlpha.SubmitGate);
        Assert.Equal(new SubmitGate(Standing: Author), migratedBeta.SubmitGate);

        var afterFirstRun = await AllAsync(host.Store);
        var rerun = await host.Migration.ApplyAsync(Tenant, gates);

        Assert.Empty(rerun.Published);
        Assert.Equal([unmapped.Id], rerun.Skipped.Select(definition => definition.Id));
        Assert.Equal(afterFirstRun, await AllAsync(host.Store));
        Assert.Empty(result.DeferredPendingDraft);
        Assert.Empty(result.WithdrawnPendingGate);
    }

    [Fact(DisplayName = "forms-ck-4: the migration defers a form whose pending Draft outranks the ungated Published revision, instead of publishing legacy content above it")]
    public async Task DefersFormWithHigherPendingDraft()
    {
        await using var host = Host.Create();
        var published = Form("gamma");
        var pendingDraft = Form("gamma", version: new SemanticVersion(2, 0, 0), status: FormDefinitionStatus.Draft);
        host.Store.SeedLegacy(published, pendingDraft);

        var result = await host.Migration.ApplyAsync(
            Tenant,
            new Dictionary<FormDefinitionId, SubmitGate> { [published.Id] = new SubmitGate(Role: Inspector) });

        Assert.Empty(result.Published);
        Assert.Empty(result.Skipped);
        Assert.Equal([published.Id], result.DeferredPendingDraft.Select(definition => definition.Id));
        Assert.Equal(published, await host.Store.GetCurrentPublishedAsync(Tenant, published.Id));
        Assert.Equal(pendingDraft, await host.Store.GetAsync(Tenant, pendingDraft.Id, pendingDraft.Version));
    }

    [Fact(DisplayName = "forms-ck-4: the migration reports a System-owned Withdrawn revision with no gate so an operator can repair and restore it")]
    public async Task ReportsWithdrawnSystemOwnedRevisionWithNoGate()
    {
        await using var host = Host.Create();
        var withdrawn = Form("delta", status: FormDefinitionStatus.Withdrawn);
        host.Store.SeedLegacy(withdrawn);

        var result = await host.Migration.ApplyAsync(Tenant, new Dictionary<FormDefinitionId, SubmitGate>());

        Assert.Equal([withdrawn.Id], result.WithdrawnPendingGate.Select(definition => definition.Id));
        // The migration never republishes a Withdrawn revision on the operator's behalf.
        Assert.Null(await host.Store.GetCurrentPublishedAsync(Tenant, withdrawn.Id));
    }

    // Each check's refusal keeps the code and pointer it raises at any other publication (the form-definitions-through-one-
    // pipeline record, line 3): the field runtime's binding code at the RFC 6901 pointer of the unbound field's key, and the
    // rule compiler's code at the overlay's rules, as AuthoringHostIntegrationTests asserts for every entry point.
    public static TheoryData<string, string, string> AuthoringChecks => new()
    {
        { "unbound-field", "field.binding_unresolved", "/unbound" },
        { "uncompilable-rule", "form.rules.uncompilable", "/overlay/rules" },
    };

    // The store alone admits these revisions; only the publisher's validate step refuses them. Before this slice the
    // migration called the store directly and published them.
    [Theory(DisplayName = "T-1187 store fence: a migrated revision that fails an authoring check is refused with phase publish and is not stored")]
    [MemberData(nameof(AuthoringChecks))]
    public async Task ARevisionThatFailsAnAuthoringCheckIsRefusedAtPublishAndNotStored(string check, string code, string location)
    {
        await using var host = Host.Create();
        var legacy = check == "unbound-field"
            ? Form("theta", fields: ["name", "unbound"])
            : Form("theta") with { Overlay = Form("theta").Overlay with { Rules =
                [new("broken", RuleTier.JsonLogic, RuleScope.Schema, "", "{not-json", RuleActionKind.Validate)] } };
        host.Store.SeedLegacy(legacy);

        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await host.Migration.ApplyAsync(
            Tenant, new Dictionary<FormDefinitionId, SubmitGate> { [legacy.Id] = new SubmitGate(Role: Inspector) }));

        Assert.Equal(DefinitionAdmissionPhase.Publish, refusal.Stage);
        Assert.Equal([(code, location)], refusal.Refusals.Select(entry => (entry.Code, entry.Pointer)));
        Assert.Equal([legacy], await AllAsync(host.Store));
        Assert.Equal(legacy, await host.Store.GetCurrentPublishedAsync(Tenant, legacy.Id));
    }

    [Fact(DisplayName = "T-1187 store fence: the migration publishes as the authoring caller, so it needs an authenticated caller in the tenant it migrates")]
    public async Task TheMigrationRunsAsTheAuthoringCaller()
    {
        await using var host = Host.Create(actorTenant: new TenantId("tenant:other"));
        var legacy = Form("iota");
        host.Store.SeedLegacy(legacy);

        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await host.Migration.ApplyAsync(
            Tenant, new Dictionary<FormDefinitionId, SubmitGate> { [legacy.Id] = new SubmitGate(Role: Inspector) }));

        Assert.Equal(DefinitionAdmissionPhase.Publish, refusal.Stage);
        Assert.Equal([legacy], await AllAsync(host.Store));
    }

    public static TheoryData<string, string, string, string> UndeclaredGateNames => new()
    {
        { "role", "approver", "form.submit_gate.role_unknown", "/submit_gate/role" },
        { "standing", "assigned-reviewer", "form.submit_gate.standing_unknown", "/submit_gate/standing/name" },
    };

    // T-485/submit-gate-name-resolution: the migration is one of the paths to Published, so a gate name no register declares
    // is refused there too, now with the publisher's phase.
    [Theory(DisplayName = "T-485 gate names: the migration refuses a role or standing no register declares, by name, and publishes nothing gated")]
    [MemberData(nameof(UndeclaredGateNames))]
    public async Task TheMigrationRefusesAnUndeclaredGateName(string arm, string name, string code, string location)
    {
        await using var host = Host.Create();
        var legacy = Form($"names-{arm}");
        host.Store.SeedLegacy(legacy);
        var gate = arm == "role" ? new SubmitGate(Role: RoleReference.Domain(name)) : new SubmitGate(Standing: new RecordStandingReference(name));

        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await host.Migration.ApplyAsync(
            Tenant, new Dictionary<FormDefinitionId, SubmitGate> { [legacy.Id] = gate }));

        Assert.Equal(DefinitionAdmissionPhase.Publish, refusal.Stage);
        var only = Assert.Single(refusal.Refusals);
        Assert.Equal((code, location), (only.Code, only.Pointer));
        Assert.Equal(legacy, await host.Store.GetCurrentPublishedAsync(Tenant, legacy.Id));
    }

    // T-485/standing-gate-on-record-creation: a standing replacement gate on a form that targets a record type is refused.
    [Fact(DisplayName = "T-485 standing gate: the seed migration refuses a standing replacement gate on a targeted legacy form and leaves the legacy revision current")]
    public async Task MigrationRefusesAStandingGateOnATargetedForm()
    {
        await using var host = Host.Create(recordTypePolicies: new FormOnlyReader());
        var legacy = Form("targeted") with { RecordTypeId = "notes.entry" };
        host.Store.SeedLegacy(legacy);

        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await host.Migration.ApplyAsync(
            Tenant, new Dictionary<FormDefinitionId, SubmitGate> { [legacy.Id] = new SubmitGate(Standing: Author) }));

        Assert.Equal(DefinitionAdmissionPhase.Publish, refusal.Stage);
        var only = Assert.Single(refusal.Refusals);
        Assert.Equal(("form.submit_gate.standing_on_record_creation", "/submit_gate/standing"), (only.Code, only.Pointer));
        Assert.Equal(legacy, await host.Store.GetCurrentPublishedAsync(Tenant, legacy.Id));
        Assert.Equal([legacy], await AllAsync(host.Store));
    }

    [Fact(DisplayName = "T-1187 store fence: the migration requires both the store it reads and the publisher it writes through")]
    public async Task TheMigrationRequiresItsReadsAndItsPublisher()
    {
        await using var host = Host.Create();

        Assert.Equal("definitions", Assert.Throws<ArgumentNullException>(() => new SubmitGateSeedMigration(null!, host.Publisher)).ParamName);
        Assert.Equal("publisher", Assert.Throws<ArgumentNullException>(() => new SubmitGateSeedMigration(host.Store, null!)).ParamName);
        await Assert.ThrowsAsync<ArgumentNullException>(async () => await host.Migration.ApplyAsync(Tenant, null!));
    }

    private sealed class FormOnlyReader : IFormRecordTypePolicyReader
    {
        public ValueTask<RecordTypeCreationGate?> GetCreationGateAsync(TenantId tenant, string recordTypeId, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<RecordTypeCreationGate?>(RecordTypeCreationGate.FormOnly);
    }

    private sealed class Host(ServiceProvider provider, AsyncServiceScope scope, LegacyFormRows store) : IAsyncDisposable
    {
        public LegacyFormRows Store { get; } = store;
        public IFormDefinitionAuthoringPublisher Publisher { get; } = scope.ServiceProvider.GetRequiredService<IFormDefinitionAuthoringPublisher>();
        public SubmitGateSeedMigration Migration => new(Store, Publisher);

        public static Host Create(IFormRecordTypePolicyReader? recordTypePolicies = null, TenantId? actorTenant = null)
        {
            var store = new LegacyFormRows(new InMemoryFormDefinitionStore(
                new FixedClock(Now),
                recordTypePolicies: recordTypePolicies,
                roles: FormGateRegisters.Roles,
                standings: new HashSet<RecordStandingReference> { Author }));
            var services = new ServiceCollection();
            services.AddSingleton<IFormDefinitionStore>(store);
            AuthoringFieldFixture.Add(services, actorTenant ?? Tenant, Schema, "name");
            services.AddHarborlineFormsAuthoringPublisher();
            var provider = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true, ValidateOnBuild = true });
            return new Host(provider, provider.CreateAsyncScope(), store);
        }

        public async ValueTask DisposeAsync()
        {
            await scope.DisposeAsync();
            await provider.DisposeAsync();
        }
    }

    private static async ValueTask<FormDefinition[]> AllAsync(LegacyFormRows store)
    {
        var definitions = new List<FormDefinition>();
        await foreach (var definition in store.ListByTenantAsync(Tenant)) definitions.Add(definition);
        return [.. definitions];
    }

    private static FormDefinition Form(
        string id, SemanticVersion? version = null, FormDefinitionStatus status = FormDefinitionStatus.Published, string[]? fields = null)
    {
        var names = fields ?? ["name"];
        var access = new SectionAccess(ReadRoles: [RoleReference.Domain("*")], WriteRoles: [RoleReference.Domain("tenant:admin")]);
        return new FormDefinition(
            Id: new FormDefinitionId(id),
            Version: version ?? new SemanticVersion(1, 0, 0),
            Status: status,
            Tenant: Tenant,
            Owner: IdentityRef.System,
            SchemaRef: new SchemaId(Schema),
            Overlay: new HarborlineOverlay(
                Fields: names.ToDictionary(name => name, name => new FieldOverlay(InternationalizedText.FromInvariant(name))),
                Sections: [new FormSection("sec", InternationalizedText.FromInvariant("sec"), names, access)],
                Rules: []),
            Lineage: null,
            CreatedAt: Now,
            UpdatedAt: Now);
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}

/// <summary>
/// The real in-memory store with rows persisted before <c>submit_gate</c> became required at publication (T-756). Today's
/// store refuses an ungated Published row on every write, and its seeding hook is visible only to the Forms tests, so these
/// rows sit beside it: reads see both, writes go to the store. Test-only; the store fence leaves test assemblies out.
/// </summary>
internal sealed class LegacyFormRows(InMemoryFormDefinitionStore inner) : IFormDefinitionStore
{
    private readonly List<FormDefinition> legacy = [];

    public void SeedLegacy(params FormDefinition[] rows) => legacy.AddRange(rows);

    public async ValueTask<FormDefinition> GetAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default)
        => legacy.SingleOrDefault(row => row.Tenant == tenant && row.Id == id && row.Version == version)
            ?? await inner.GetAsync(tenant, id, version, ct);

    public async ValueTask<FormDefinition?> GetCurrentPublishedAsync(TenantId tenant, FormDefinitionId id, CancellationToken ct = default)
        => (await AllAsync(tenant, ct)).Where(row => row.Id == id && row.Status == FormDefinitionStatus.Published)
            .MaxBy(row => row.Version);

    public async IAsyncEnumerable<FormDefinition> ListByTenantAsync(
        TenantId tenant, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        foreach (var row in await AllAsync(tenant, ct)) yield return row;
    }

    public async IAsyncEnumerable<FormDefinition> ListCurrentPublishedByTenantAsync(
        TenantId tenant, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct = default)
    {
        foreach (var row in (await AllAsync(tenant, ct)).Where(row => row.Status == FormDefinitionStatus.Published)
            .GroupBy(row => row.Id).Select(group => group.MaxBy(row => row.Version)!))
            yield return row;
    }

    public ValueTask<FormDefinition> RegisterAsync(FormDefinition schema, CancellationToken ct = default) => inner.RegisterAsync(schema, ct);
    public ValueTask<FormDefinition> RegisterAndPublishAsync(FormDefinition schema, CancellationToken ct = default) => inner.RegisterAndPublishAsync(schema, ct);
    public ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default) => inner.CreateAsync(schema, ct);
    public ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.PublishAsync(tenant, id, version, ct);
    public ValueTask<FormDefinition> DeprecateAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.DeprecateAsync(tenant, id, version, ct);
    public ValueTask<FormDefinition> WithdrawAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.WithdrawAsync(tenant, id, version, ct);
    public ValueTask<FormDefinition> SaveNextAsync(FormDefinition definition, CancellationToken ct = default) => inner.SaveNextAsync(definition, ct);
    public ValueTask<FormDefinition> RestoreAsDraftAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.RestoreAsDraftAsync(tenant, id, version, ct);
    public ValueTask<FormDefinition> RestorePackProjectionAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.RestorePackProjectionAsync(tenant, id, version, ct);

    private async ValueTask<FormDefinition[]> AllAsync(TenantId tenant, CancellationToken ct)
    {
        var rows = legacy.Where(row => row.Tenant == tenant).ToList();
        await foreach (var row in inner.ListByTenantAsync(tenant, ct)) rows.Add(row);
        return [.. rows.OrderBy(row => row.Id.Value, StringComparer.Ordinal).ThenBy(row => row.Version)];
    }
}
