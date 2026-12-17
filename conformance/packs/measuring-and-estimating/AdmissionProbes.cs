using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.EntityViews;
using Harborline.Contracts.Authorization;
using Harborline.Contracts.Fields;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.Forms;
using Harborline.Foundation.Forms.Engine;
using Harborline.Foundation.Forms.Engine.Authoring;
using Harborline.Foundation.Forms.Engine.Security;
using Harborline.Foundation.Forms.Models;
using Harborline.Foundation.MultiTenancy;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Packs.MeasuringAndEstimating;

// Feasibility probes, NOT an acceptance suite for a completed package. The external oracles are
// the pinned T-1300/package-record-kinds acceptance and the existing admission refusal contracts.
// Host ports below supply facts from the fixture; no port supplies an admission verdict.
public sealed class AdmissionProbes
{
    private const string TypeId = "measuring.site-measurement";
    private static readonly DefinitionContractWindow Window = new(1, 0, 1);
    private static readonly TenantId Tenant = new("conformance");
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly FieldKindRuntime Kinds = new(new FieldKindRegistry([
        new("text", "1.0.0", null),
        new("decimal", "1.0.0", null, FieldScalarValueShape.Number),
    ]));

    private static string Fixture(string file)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "global.json"))) root = root.Parent;
        return File.ReadAllText(Path.Combine(root?.FullName ?? throw new InvalidOperationException("Repository not found."),
            "_shared/packs/measuring-and-estimating", file));
    }

    private static RecordTypeDocument Measurement() => RecordTypeDefinitionJson.Deserialize(
        Encoding.UTF8.GetBytes(Fixture("site-measurement.record-type.json")));

    private static (RecordTypeDefinitionStore Records, RecordTypeSchemaCompiler Compiler, InMemorySchemaRegistry Schemas) RecordsHost()
    {
        var compiler = new RecordTypeSchemaCompiler(new RecordsIntentValidator(), Kinds, new SharedValueDomainAdmission());
        var schemas = new InMemorySchemaRegistry(fieldKindRuntime: Kinds);
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>
        {
            [DefinitionKind.Records] = RecordTypeDefinitionStore.Admission(Window, new RecordsIntentValidator()),
        });
        return (new(store, compiler, new RecordFieldDefaults(Kinds), schemas, Window), compiler, schemas);
    }

    private static ValueTask<RecordTypeInstallReport> AdmitRecord(RecordTypeDefinitionStore store, RecordTypeDocument record)
        => store.AdmitInstallAsync(Tenant.Value, new(record.RecordTypeId, "1.0.0",
            PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(record))), new([], []));

    [Fact]
    public async Task Measurement_fragment_passes_existing_Records_install_admission()
    {
        var result = await RecordsHost().Records.AdmitInstallAsync(Tenant.Value, new(TypeId, "1.0.0",
            PlatformPackageContent.PresentJson(Encoding.UTF8.GetBytes(Fixture("site-measurement.record-type.json")))), new([], []));
        Assert.Equal(DefinitionAdmissionPhase.Install, result.Stage);
        Assert.Empty(result.Refusals);
    }

    [Fact]
    public void Retained_definition_fragments_contain_no_named_trade()
    {
        foreach (var file in new[] { "site-measurement.record-type.json", "new-site-measurement.form-fragment.json", "site-measurements.view-draft.json" })
            Assert.False(Regex.IsMatch(Fixture(file), "roofing|siding|gutter|square|pitch|shingle", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant));
    }

    [Fact]
    public async Task Records_install_refuses_a_conflicting_scalar_binding_on_the_line_list()
    {
        var record = Measurement();
        var fields = record.Fields.ToArray();
        fields[2] = fields[2] with { Binding = fields[0].Binding };
        var result = await AdmitRecord(RecordsHost().Records, record with { Fields = fields });
        Assert.Contains(result.Refusals, refusal => refusal.Code == "records.structured_list.binding_conflict"
            && refusal.Pointer == "/fields/2/structured_list");
    }

    [Theory]
    [InlineData("m2", true)]
    [InlineData("unlisted-unit", false)]
    public async Task Measurement_schema_and_shared_field_domain_validate_quantity_and_declared_unit(string unit, bool expected)
    {
        var host = RecordsHost();
        var compiled = await host.Compiler.CompileAsync(Measurement().ToDefinition(), null);
        Assert.Empty(compiled.Refusals);
        var schema = await host.Schemas.RegisterAsync(compiled.JsonSchemaText!);
        // Synthetic records live only in the test, never in the definition fragments.
        var body = JsonNode.Parse("""{"title":"Sample","site":"Site A","take_off_lines":[{"id":"line-a","subject":"Surface","quantity":0.1234567890,"unit":"m2"}]}""")!;
        body["take_off_lines"]![0]!["unit"] = unit;
        var result = await host.Schemas.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes(body.ToJsonString()));
        // The compiler validates shape and numeric facets. Records' write path separately invokes
        // the shared domain runtime for membership; a declared domain is not a schema enum.
        Assert.True(result.IsValid);
        var binding = Measurement().Fields[2].StructuredList!.Parts[2].Binding!;
        var source = new FormHost();
        var domains = new ValueDomainRuntime(source, source, TimeProvider.System);
        var resolved = await domains.NarrowAsync(binding.Constraints, binding.Constraints,
            new(Tenant, "probe-author"), "/take_off_lines/0/unit");
        using var value = JsonDocument.Parse(JsonSerializer.Serialize(unit));
        var refusals = domains.Validate(resolved, Kinds.Bind(binding.Kind, "/unit"), value.RootElement, "/take_off_lines/0/unit");
        Assert.Equal(expected, refusals.Count == 0);
        if (!expected) Assert.Equal("/take_off_lines/0/unit", Assert.Single(refusals).JsonPointer);

        body["take_off_lines"]![0]!["quantity"] = JsonNode.Parse("0.12345678901");
        Assert.False((await host.Schemas.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes(body.ToJsonString()))).IsValid);
    }

    [Fact]
    public void Money_cannot_be_declared_with_currency_or_decimal_grammar_using_the_existing_kind_runtime()
    {
        // This deliberately registers a candidate name as Text to isolate the runtime's capability,
        // NOT to pretend a released Money kind exists. Text accepts arbitrary strings; declaring
        // decimal syntax and currency is refused. Number cannot carry exact-decimal strings.
        var candidate = new FieldKindRuntime(new FieldKindRegistry([new("money-candidate", "1", null)]));
        var untyped = candidate.Bind(new("money-candidate", "1", new Dictionary<string, string>()), "/price");
        using var nonsense = JsonDocument.Parse("\"not an amount\"");
        Assert.Empty(untyped.Validate(nonsense.RootElement, "/price"));
        var refusal = Assert.Throws<FieldAdmissionException>(() => candidate.Bind(new("money-candidate", "1",
            new Dictionary<string, string> { ["currency"] = "USD", ["pattern"] = "^-?[0-9]+(\\.[0-9]+)?$" }), "/price"));
        Assert.Equal([("field.kind_parameter_unknown", "/price/parameters/currency"),
            ("field.kind_parameter_unknown", "/price/parameters/pattern")],
            refusal.Refusals.Select(item => (item.Code, item.JsonPointer)));
        using var exact = JsonDocument.Parse("\"9007199254740993.01\"");
        var number = Kinds.Bind(new("decimal", "1.0.0", new Dictionary<string, string>()), "/price");
        Assert.Equal("field.value_type_mismatch", Assert.Single(number.Validate(exact.RootElement, "/price")).Code);
    }

    [Fact]
    public async Task Records_install_also_refuses_currency_and_pattern_before_any_package_can_be_admitted()
    {
        var record = Measurement();
        var fields = record.Fields.ToArray();
        fields[0] = fields[0] with { Binding = fields[0].Binding! with
        {
            Kind = new("text", "1.0.0", new Dictionary<string, string> { ["currency"] = "USD", ["pattern"] = "^-?[0-9]+(\\.[0-9]+)?$" }),
        } };
        var result = await AdmitRecord(RecordsHost().Records, record with { Fields = fields });
        Assert.Equal([("field.kind_parameter_unknown", "/fields/0/binding/kind/parameters/currency"),
            ("field.kind_parameter_unknown", "/fields/0/binding/kind/parameters/pattern")],
            result.Refusals.Select(x => (x.Code, x.Pointer)));
    }

    [Fact]
    public async Task Scalar_form_control_passes_the_real_authoring_publisher()
    {
        // A control with only scalar questions proves the publisher is fully wired. It is NOT
        // the New measurement form: removing the line question would weaken the requirement.
        using var store = FormStore();
        var form = Form("scalar-control", "title", "site");
        var candidate = await FormCandidate(store, form);
        var published = await candidate.Publisher.RegisterAndPublishAsync(candidate.Form);
        Assert.Equal(FormDefinitionStatus.Published, published.Status);
        Assert.Equal(TypeId, published.RecordTypeId);
    }

    [Fact]
    public async Task New_measurement_form_is_blocked_on_the_actual_structured_list_question()
    {
        using var store = FormStore();
        var fragment = JsonNode.Parse(Fixture("new-site-measurement.form-fragment.json"))!;
        var overlay = fragment["overlay"]!.Deserialize<HarborlineOverlay>(Json)!;
        var form = Form("measuring.new.site-measurement", "title") with
        {
            Overlay = overlay, RecordTypeId = fragment["record_type_id"]!.GetValue<string>(),
        };
        var candidate = await FormCandidate(store, form);
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await candidate.Publisher.RegisterAndPublishAsync(candidate.Form));
        Assert.Equal(DefinitionAdmissionPhase.Publish, error.Stage);
        Assert.Equal([("field.binding_unresolved", "/take_off_lines")], error.Refusals.Select(x => (x.Code, x.Pointer)));
        Assert.Null(await store.GetCurrentPublishedAsync(Tenant, form.Id));
    }

    [Fact]
    public async Task Form_publisher_refuses_a_question_absent_from_the_record()
    {
        using var store = FormStore();
        var form = Form("unknown-question", "absent");
        var candidate = await FormCandidate(store, form);
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await candidate.Publisher.RegisterAndPublishAsync(candidate.Form));
        Assert.Equal([("field.binding_unresolved", "/absent")], error.Refusals.Select(x => (x.Code, x.Pointer)));
        Assert.Null(await store.GetCurrentPublishedAsync(Tenant, form.Id));
    }

    [Fact]
    public async Task A_native_typed_reference_admits_as_Records_but_cannot_bind_a_Form_question()
    {
        var record = Measurement();
        record = record with { Fields = [.. record.Fields, new("related_measurement", "Related measurement",
            Reference: new(TypeId, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block))] };
        Assert.Empty((await AdmitRecord(RecordsHost().Records, record)).Refusals);
        using var store = FormStore();
        var form = Form("reference-control", "related_measurement");
        var candidate = await FormCandidate(store, form, record);
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await candidate.Publisher.RegisterAndPublishAsync(candidate.Form));
        Assert.Equal([("field.binding_unresolved", "/related_measurement")], error.Refusals.Select(x => (x.Code, x.Pointer)));
        Assert.Null(await store.GetCurrentPublishedAsync(Tenant, form.Id));
    }

    [Fact]
    public async Task Measurement_list_passes_existing_Views_admission_and_unknown_column_is_refused()
    {
        var admission = new ViewDefinitionAdmission(ViewKindRegistry.Platform, new ViewRecords(), new NoMeasures(),
            new ViewExpressionFunctionRegistry(), new NoInteractions(), ViewsExpressionEnvironment.Admitted);
        var draft = ViewDefinitionDraftJson.Deserialize(Fixture("site-measurements.view-draft.json"));
        await admission.ValidateAsync(draft);
        var bad = draft with { Definition = draft.Definition with
        {
            Parameters = draft.Definition.Parameters with { Columns = [new("absent", 240)] },
        } };
        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await admission.ValidateAsync(bad));
        Assert.Equal([("view_definition.field_unknown", "/definition/parameters/columns/0/field")],
            error.Refusals.Select(x => (x.Code, x.Pointer)));
    }

    private static FormDefinition Form(string id, params string[] questions) => new(new(id), new(1, 0, 0),
        FormDefinitionStatus.Draft, Tenant, IdentityRef.System, new("measurement-probe-schema"),
        new(questions.ToDictionary(key => key, key => new FieldOverlay(InternationalizedText.FromInvariant(key))),
            [new("main", InternationalizedText.FromInvariant("Measurement"), questions, new([], []))], []),
        null, DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch,
        SubmitGate: new(Role: RoleReference.Domain("probe-author")), RecordTypeId: TypeId);

    private static InMemoryFormDefinitionStore FormStore() => new(TimeProvider.System,
        recordTypePolicies: new CreationPolicy(), roles: RoleVocabulary.FromApi([
            new(Guid.Parse("b9e28802-d559-4c51-a02d-326c654c6dd5"), RoleReference.Domain("probe-author"), "Probe author",
                new(RoleOwnerKind.Package, "conformance-only"), false),
        ]));

    private static async Task<(FormDefinitionAuthoringPublisher Publisher, FormDefinition Form)> FormCandidate(
        InMemoryFormDefinitionStore store, FormDefinition form, RecordTypeDocument? record = null)
    {
        record ??= Measurement();
        var records = RecordsHost();
        Assert.Empty((await AdmitRecord(records.Records, record)).Refusals);
        var compiled = await records.Compiler.CompileAndRegisterAsync(record.ToDefinition(), null, records.Schemas);
        Assert.Empty(compiled.Refusals);
        var schemaRef = compiled.Schema!.Id.Value;
        var host = new FormHost(record, schemaRef);
        return (new(store, new DefaultFormDefinitionPolicyAdmission(new DefaultFormFieldGovernanceResolver()),
            host, Kinds, new ValueDomainRuntime(host, host, TimeProvider.System), host), form with { SchemaRef = new(schemaRef) });
    }

    private sealed class CreationPolicy : IFormRecordTypePolicyReader
    {
        public ValueTask<RecordTypeCreationGate?> GetCreationGateAsync(TenantId tenant, string recordTypeId, CancellationToken ct = default)
            => ValueTask.FromResult<RecordTypeCreationGate?>(tenant == Tenant && recordTypeId == TypeId ? RecordTypeCreationGate.FormOnly : null);
    }

    private sealed class FormHost(RecordTypeDocument? record = null, string schema = "") : IFormFieldBindingSource, IAuthenticatedActorContext, IFieldDomainSource,
        IFieldDomainSnapshot, IFieldDomainReadAuthority
    {
        public string UserId => "probe-author";
        public IReadOnlyList<string> Roles => [];
        public TenantMetadata Tenant => new() { Id = AdmissionProbes.Tenant, Name = "Synthetic probe", Status = TenantStatus.Active };
        TenantId IFieldDomainSnapshot.Tenant => AdmissionProbes.Tenant;
        public string Revision => "fixture-1";
        public bool IsComplete => true;
        public ValueTask<FormSchemaFieldBindings?> ResolveAsync(TenantId tenant, string schemaRef, CancellationToken ct = default)
            => ValueTask.FromResult<FormSchemaFieldBindings?>(tenant == AdmissionProbes.Tenant && schemaRef == schema
                ? new(tenant, schemaRef, (record ?? Measurement()).Fields.Where(f => f.Binding is not null)
                    .ToDictionary(f => f.FieldKey, f => f.Binding!)) : null);
        public ValueTask<IFieldDomainSnapshot> OpenSnapshotAsync(TenantId tenant, CancellationToken ct = default)
            => tenant == AdmissionProbes.Tenant ? ValueTask.FromResult<IFieldDomainSnapshot>(this) : throw new InvalidOperationException();
        public IReadOnlyList<FieldDomainMember>? GetTaxonomyScheme(TaxonomySchemeReference scheme) => null;
        public IReadOnlyList<FieldDomainMember>? GetRecords(string recordTypeId) => null;
        public ValueTask<bool> CanReadAsync(FieldDomainScope scope, ValueDomainDefinition domain, FieldDomainMember member, CancellationToken ct = default)
            => ValueTask.FromResult(scope.Tenant == AdmissionProbes.Tenant && scope.Principal == "probe-author"
                && domain.LiteralValues?.Contains(member.Value, StringComparer.Ordinal) == true);
    }

    private sealed class ViewRecords : IViewRecordTypeRegistry
    {
        public ValueTask<ViewRecordTypeDescriptor?> ResolveAsync(string id, CancellationToken ct = default)
            => ValueTask.FromResult<ViewRecordTypeDescriptor?>(id == TypeId ? new(id, Measurement().Fields.ToDictionary(
                f => f.FieldKey, f => f.StructuredList is null ? ViewRecordFieldKind.Text : ViewRecordFieldKind.Collection)) : null);
    }

    private sealed class NoMeasures : IViewMeasureCatalog
    {
        public ValueTask<ViewMeasureDescriptor?> ResolveAsync(string name, CancellationToken ct = default) => ValueTask.FromResult<ViewMeasureDescriptor?>(null);
        public ValueTask<ViewMeasureResult> EvaluateAsync(ViewMeasureBinding binding, IReadOnlyList<ViewRow> rows, DateTimeOffset at,
            string tenant, string principal, CancellationToken ct = default) => throw new InvalidOperationException("No measures declared.");
    }

    private sealed class NoInteractions : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken ct = default) => ValueTask.FromResult<ViewWidgetDescriptor?>(null);
        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken ct = default) => ValueTask.FromResult(false);
        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken ct = default) => ValueTask.FromResult(false);
    }
}
