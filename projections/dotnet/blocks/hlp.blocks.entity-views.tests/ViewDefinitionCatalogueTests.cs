using System.Text.Json;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;

using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

/// <summary>
/// DES-0017 <c>views-eng-16</c> (ADR 0071; the owner's ruling of 2026-11-07): Views admission runs inside the shared
/// definition store, so a caller that writes through <see cref="IVersionedDefinitionStore"/> directly, skipping Views
/// authoring, is refused the same way. Expected codes and pointers are DES-0017 and store-contract literals.
/// </summary>
public sealed class ViewDefinitionCatalogueTests
{
    private const string Tenant = "tenant-a";

    [Fact(DisplayName = "views-bound-5: Helm-backed store admits known widget and refuses unknown widget")]
    public async Task ViewsBound5StoreUsesHelmBackedWidgets()
    {
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var registers = await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, new EmptyInteractions());
        var (_, shared) = ViewStores.Create(registers);
        var draft = Draft();
        var known = draft with { Binding = draft.Binding with { Widget = new("helm.counter", new Dictionary<string, string>()) } };
        await shared.SaveDraftAsync(Document(known), 0, "known");
        await shared.PublishAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue"), "1.0.0", 1, "publish-known");
        var unknown = draft with { Binding = draft.Binding with { Widget = new("helm.missing", new Dictionary<string, string>()) } };
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(Document(unknown) with { VersionId = "1.0.1", Version = "1.0.1" }, 2, "unknown"));
        Assert.Equal([new DefinitionRefusal("view_definition.widget_unknown", "/binding/widget/widget")], refused.Refusals);
    }

    [Fact]
    public async Task HelmCompositionRefusesHostWidgetMissingFromHelm()
    {
        var registers = ViewStores.Registers() with { Widgets = [new("helm.missing", [])] };
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var error = await Assert.ThrowsAsync<ViewQueryException>(async () => await registers.WithHelmWidgetsAsync(helm, new EmptyInteractions()));
        Assert.Equal("view_definition.widget_unknown", error.Code);
    }

    [Fact]
    public async Task HelmCompositionKeepsHostWidgetsAndPublishesKnownWidget()
    {
        var registers = ViewStores.Registers() with { Widgets = [new("helm.counter", ["measure"])] };
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter"), new("helm.extra", "Extra")]);
        var composed = await registers.WithHelmWidgetsAsync(helm, new EmptyInteractions());
        Assert.Collection(composed.Widgets, widget => { Assert.Equal("helm.counter", widget.Widget); Assert.Equal(["measure"], widget.ParameterNames); });
        var (_, shared) = ViewStores.Create(composed);
        var draft = Draft();
        var known = draft with { Binding = draft.Binding with { Widget = new("helm.counter", new Dictionary<string, string> { ["measure"] = "work.count" }) } };
        var extra = draft with { Binding = draft.Binding with { Widget = new("helm.extra", new Dictionary<string, string>()) } };
        var authoring = ViewDefinitionAdmissionTests.AdmissionWith(new HelmViewInteractionRegistry(composed, new EmptyInteractions()));
        var authoringRefusal = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await authoring.ValidateAsync(extra));
        Assert.Contains(authoringRefusal.Refusals, refusal => refusal.Code == "view_definition.widget_unknown");
        var storeRefusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await shared.SaveDraftAsync(Document(extra), 0, "extra"));
        Assert.Contains(storeRefusal.Refusals, refusal => refusal.Code == "view_definition.widget_unknown");
        await shared.SaveDraftAsync(Document(known), 0, "known-host");
        await shared.PublishAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue"), "1.0.0", 1, "publish-host");
        Assert.NotNull(await shared.GetPublishedHeadAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue")));
    }

    [Fact(DisplayName = "views-bound-5: authoring and store retain the configured host widget snapshot")]
    public async Task ViewsBound5ConfiguredHelmWidgetListIsACompositionSnapshot()
    {
        var parameters = new List<string> { "measure" };
        var configured = new List<ViewWidgetDescriptor> { new("helm.counter", parameters) };
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter"), new("helm.extra", "Extra")]);
        var host = new EmptyInteractions();
        var composed = await (ViewStores.Registers() with { Widgets = configured }).WithHelmWidgetsAsync(helm, host);
        var (_, store) = ViewStores.Create(composed);
        var authoring = ViewDefinitionAdmissionTests.AdmissionWith(new HelmViewInteractionRegistry(composed, host));

        parameters.Clear();
        configured.Clear();
        configured.Add(new("helm.extra", []));

        var draft = Draft();
        var missingMeasure = draft with { Binding = draft.Binding with { Widget = new("helm.counter", new Dictionary<string, string>()) } };
        var extra = draft with { Binding = draft.Binding with { Widget = new("helm.extra", new Dictionary<string, string>()) } };
        foreach (var (candidate, code) in new[] { (missingMeasure, "view_definition.widget_parameter_missing"), (extra, "view_definition.widget_unknown") })
        {
            var authoringRefusal = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await authoring.ValidateAsync(candidate));
            Assert.Contains(authoringRefusal.Refusals, refusal => refusal.Code == code);
            var storeRefusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.SaveDraftAsync(Document(candidate), 0, code));
            Assert.Contains(storeRefusal.Refusals, refusal => refusal.Code == code);
        }

        var known = draft with { Binding = draft.Binding with { Widget = new("helm.counter", new Dictionary<string, string> { ["measure"] = "work.count" }) } };
        await authoring.ValidateAsync(known);
        await store.SaveDraftAsync(Document(known), 0, "known-host");
        await store.PublishAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue"), "1.0.0", 1, "publish-host");
        Assert.NotNull(await store.GetPublishedHeadAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue")));
    }

    [Fact]
    public async Task HelmCompositionRefusesRegistryThatCannotResolveItsOwnWidget()
    {
        var registers = ViewStores.Registers() with { Widgets = [] };
        var error = await Assert.ThrowsAsync<ViewQueryException>(async () => await registers.WithHelmWidgetsAsync(new BrokenHelm(), new EmptyInteractions()));
        Assert.Equal("view_definition.widget_unknown", error.Code);
    }

    [Fact]
    public async Task HelmCompositionHonorsCancellationWithHostWidgets()
    {
        var registers = ViewStores.Registers() with { Widgets = [new("helm.counter", [])] };
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter")]);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await registers.WithHelmWidgetsAsync(helm, new EmptyInteractions(), cancellation.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await (registers with { Widgets = [] }).WithHelmWidgetsAsync(helm, new EmptyInteractions(), cancellation.Token));
    }
    private sealed class BrokenHelm : IHelmWidgetRegistry
    {
        public IReadOnlyList<HelmWidgetDescriptor> Widgets => [new("helm.counter", "Counter")];
        public HelmWidgetDescriptor? Resolve(string id) => null;
    }
    private sealed class EmptyInteractions : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default) => ValueTask.FromResult<ViewWidgetDescriptor?>(null);
        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
    }

    [Fact(DisplayName = "views-bound-5: composition does not resume on the caller's synchronization context")]
    public async Task HelmCompositionDoesNotPostToTheCallersContext()
    {
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var host = new LateInteractions();
        var context = new RecordingContext();
        var previous = SynchronizationContext.Current;
        SynchronizationContext.SetSynchronizationContext(context);
        ValueTask<ViewAdmissionRegisters> composing;
        try
        {
            composing = (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, host);
        }
        finally
        {
            SynchronizationContext.SetSynchronizationContext(previous);
        }
        host.Widget.SetResult(new("helm.counter", ["measure"]));
        await composing;
        Assert.Equal(0, context.Posts);
    }

    private sealed class LateInteractions : IViewInteractionRegistry
    {
        public TaskCompletionSource<ViewWidgetDescriptor?> Widget { get; } = new();
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default) => new(Widget.Task);
        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
    }

    private sealed class RecordingContext : SynchronizationContext
    {
        private int _posts;
        public int Posts => Volatile.Read(ref _posts);
        public override void Post(SendOrPostCallback d, object? state)
        {
            Interlocked.Increment(ref _posts);
            ThreadPool.QueueUserWorkItem(_ => d(state));
        }
    }

    [Fact(DisplayName = "views-bound-5: composition rejects null registries")]
    public async Task HelmCompositionRejectsNullRegistries()
    {
        var helm = new HelmWidgetRegistry([new("helm.counter", "Counter")]);
        Assert.Equal("helm", (await Assert.ThrowsAsync<ArgumentNullException>(async () => await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(null!, new EmptyInteractions()))).ParamName);
        Assert.Equal("interactions", (await Assert.ThrowsAsync<ArgumentNullException>(async () => await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, null!))).ParamName);
    }

    [Fact(DisplayName = "views-eng-16: a draft saved straight through the shared store is refused by Views admission, and nothing is stored")]
    public async Task ADraftSavedStraightThroughTheSharedStoreIsAdmittedByViews()
    {
        var (_, shared) = ViewStores.Create();
        var key = ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(Document(Draft(kind: "views.not-registered")), 0, "bypass"));

        Assert.Contains(refused.Refusals, refusal => refusal == new DefinitionRefusal("view_definition.kind_unknown", "/binding/kind"));
        Assert.Empty(await shared.ListHistoryAsync(key));
    }

    [Fact(DisplayName = "views-eng-16: a body that is not the draft wire, or that names another definition, is refused at the store")]
    public async Task ABodyThatIsNotTheWireOrNamesAnotherDefinitionIsRefused()
    {
        var (_, shared) = ViewStores.Create();
        var key = ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue");

        var malformed = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(new DefinitionDocument(key, "1.0.0", "1.0.0", """{"definition":{}}"""), 0, "malformed"));
        var elsewhere = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(Document(Draft(), ViewDefinitionCatalogue.KeyOf(Tenant, "other.view")), 0, "elsewhere"));

        Assert.Contains(new DefinitionRefusal("view_definition.body_invalid", ""), malformed.Refusals);
        Assert.Contains(new DefinitionRefusal("definition.catalogue_mismatch", "/definition/envelope"), elsewhere.Refusals);
    }

    [Fact(DisplayName = "views-eng-16: a draft with a null column is refused at the store as an invalid body, so it never reaches publication")]
    public async Task ADraftWithANullColumnIsRefusedAtTheStore()
    {
        var (_, shared) = ViewStores.Create();
        var key = ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue");
        var body = System.Text.Json.Nodes.JsonNode.Parse(ViewDefinitionDraftJson.Serialize(Draft()))!;
        body["definition"]!["parameters"]!["columns"] = new System.Text.Json.Nodes.JsonArray((System.Text.Json.Nodes.JsonNode?)null);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(new DefinitionDocument(key, "1.0.0", "1.0.0", body.ToJsonString()), 0, "null-column"));

        Assert.Equal([new DefinitionRefusal("view_definition.body_invalid", "")], refused.Refusals);
        Assert.Empty(await shared.ListHistoryAsync(key));
    }

    [Fact(DisplayName = "views-eng-16: a draft whose filter has no kind is refused at the store as an invalid body, not thrown through")]
    public async Task ADraftWithAKindlessFilterIsRefusedAtTheStore()
    {
        var (_, shared) = ViewStores.Create();
        var key = ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue");
        var body = System.Text.Json.Nodes.JsonNode.Parse(ViewDefinitionDraftJson.Serialize(Draft()))!;
        body["definition"]!["parameters"]!["filter"] = new System.Text.Json.Nodes.JsonObject();

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(new DefinitionDocument(key, "1.0.0", "1.0.0", body.ToJsonString()), 0, "kindless-filter"));

        Assert.Equal([new DefinitionRefusal("view_definition.body_invalid", "")], refused.Refusals);
        Assert.Empty(await shared.ListHistoryAsync(key));
    }

    [Fact(DisplayName = "views-eng-16: publishing a view whose record type has no published version is refused at the commit, and no head appears")]
    public async Task PublishingAViewOverAnUnpublishedRecordTypeIsRefused()
    {
        var (catalogue, shared) = ViewStores.Create();
        await catalogue.CreateDraftAsync(Draft(recordType: "not-published").Definition, Draft().Binding);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.PublishAsync(ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue"), "1.0.0", 1, "publish"));

        Assert.Equal([new DefinitionRefusal("view_definition.record_type_unresolved", "/definition/recordType")], refused.Refusals);
        Assert.Null(await catalogue.ResolvePublishedHeadAsync(Tenant, "work.queue"));
    }

    [Fact(DisplayName = "views-eng-16: publishing a view that names a field its record type does not declare is refused at that field's pointer")]
    public async Task PublishingAViewOverAnUndeclaredFieldIsRefused()
    {
        var catalogue = ViewStores.Catalogue();
        var draft = Draft(column: "not-a-field");
        await catalogue.CreateDraftAsync(draft.Definition, draft.Binding);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await catalogue.PublishAsync(Tenant, "work.queue", "1.0.0"));

        Assert.Equal([new DefinitionRefusal("view_definition.field_unknown", "/definition/parameters/columns/0/field")], refused.Refusals);
        Assert.Equal(ViewDefinitionStatus.Draft, Assert.Single(await catalogue.ListHistoryAsync(Tenant, "work.queue")).Status);
    }

    [Fact(DisplayName = "views-eng-16: a published view records its dependency on the record type it reads")]
    public async Task APublishedViewRecordsItsRecordTypeDependency()
    {
        var (catalogue, shared) = ViewStores.Create();
        var draft = Draft();
        await catalogue.CreateDraftAsync(draft.Definition, draft.Binding);

        await catalogue.PublishAsync(Tenant, "work.queue", "1.0.0");

        var dependencies = await shared.ReadDependenciesAsync(Tenant, "platform.definition-type.view", "work.queue");
        var edge = Assert.Single(dependencies.DependsOn);
        Assert.Equal(new CatalogueDefinitionReference("platform.definition-type.record-type", "work-item"), edge.ToDefinitionId);
        Assert.Equal(("record_type", DefinitionDependencyKind.Derived), (edge.EdgeReason, edge.Kind));
        Assert.Equal("1.0.0", (await catalogue.ResolvePublishedHeadAsync(Tenant, "work.queue"))!.Version);
    }

    [Fact(DisplayName = "views-eng-16: the store refuses a binding that leaves a role its kind requires unbound")]
    public async Task TheStoreRefusesAnUnboundRequiredRole()
    {
        var registers = ViewStores.Registers([new("views.timeline", "hlp.ui.timeline", [ViewShapeRole.Title, ViewShapeRole.PlacedBy])]);
        var (_, shared) = ViewStores.Create(registers);
        var draft = Draft(kind: "views.timeline");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await shared.SaveDraftAsync(Document(draft), 0, "roles"));

        Assert.Equal([new DefinitionRefusal("view_definition.shape_role_field_missing", "/binding/shapeRoles")], refused.Refusals);
    }

    [Fact(DisplayName = "views-eng-16: publication refuses a shape role bound to a field the record type does not declare")]
    public async Task PublicationRefusesAShapeRoleOnAnUndeclaredField()
    {
        var catalogue = ViewStores.Catalogue();
        var draft = Draft();
        await catalogue.CreateDraftAsync(draft.Definition, draft.Binding with
        {
            ShapeRoles = new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "not-a-field" },
        });

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync(Tenant, "work.queue", "1.0.0"));

        Assert.Equal([new DefinitionRefusal("view_definition.shape_role_field_missing", "/binding/shapeRoles/title")], refused.Refusals);
    }

    [Fact(DisplayName = "views-eng-16: a registered row action and board transition are admitted, and unregistered ones are refused")]
    public async Task RowActionsAndTransitionsAreCheckedAgainstTheRegisters()
    {
        var registers = ViewStores.Registers() with { RowActions = ["work.open"], WorkflowTransitions = ["work.close"] };
        var (_, shared) = ViewStores.Create(registers);
        var registered = Draft() with
        {
            Binding = Draft().Binding with { RowBehavior = new("work.open", false), BoardMoveTransition = "work.close" },
        };
        var unregistered = registered with
        {
            Binding = registered.Binding with { RowBehavior = new("work.delete", false), BoardMoveTransition = "work.reopen" },
        };

        await shared.SaveDraftAsync(Document(registered), 0, "registered");
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await shared.SaveDraftAsync(Document(unregistered, ViewDefinitionCatalogue.KeyOf(Tenant, "work.queue")) with { VersionId = "1.0.1", Version = "1.0.1" }, 1, "unregistered"));

        Assert.Equal(
            [new DefinitionRefusal("view_definition.row_action_unknown", "/binding/rowBehavior/openAction"),
             new DefinitionRefusal("view_definition.workflow_transition_unknown", "/binding/boardMoveTransition")],
            refused.Refusals);
    }

    [Fact(DisplayName = "the Views catalogue refuses a reused version, a missing version, and a restore onto an existing version")]
    public async Task TheCatalogueRefusesReusedAndMissingVersions()
    {
        var catalogue = ViewStores.Catalogue();
        var draft = Draft();
        await catalogue.CreateDraftAsync(draft.Definition, draft.Binding);
        await catalogue.PublishAsync(Tenant, "work.queue", "1.0.0");

        var reused = await Assert.ThrowsAsync<ViewQueryException>(async () => await catalogue.CreateDraftAsync(draft.Definition, draft.Binding));
        var missing = await Assert.ThrowsAsync<ViewQueryException>(async () => await catalogue.PublishAsync(Tenant, "work.queue", "9.9.9"));
        var missingSource = await Assert.ThrowsAsync<ViewQueryException>(async () => await catalogue.RestoreAsDraftAsync(Tenant, "work.queue", "9.9.9", "1.0.1"));
        var occupied = await Assert.ThrowsAsync<ViewQueryException>(async () => await catalogue.RestoreAsDraftAsync(Tenant, "work.queue", "1.0.0", "1.0.0"));

        Assert.Equal(("view_definition.revision_conflict", "The view-definition revision already exists."), (reused.Code, reused.Message));
        Assert.Equal(("view_definition.not_found", "The view-definition revision does not exist."), (missing.Code, missing.Message));
        Assert.Equal("view_definition.not_found", missingSource.Code);
        Assert.Equal("view_definition.revision_conflict", occupied.Code);
        var only = Assert.Single(await catalogue.ListHistoryAsync(Tenant, "work.queue"));
        Assert.Equal(("1.0.0", ViewDefinitionStatus.Published, (string?)null), (only.Definition.Version, only.Status, only.RestoredFromVersion));
    }

    private static DefinitionDocument Document(ViewDefinitionDraft draft, DefinitionKey? key = null) =>
        new(key ?? ViewDefinitionCatalogue.KeyOf(Tenant, draft.Definition.Key), draft.Definition.Version, draft.Definition.Version,
            ViewDefinitionDraftJson.Serialize(draft));

    private static ViewDefinitionDraft Draft(string kind = "layout.table", string recordType = "work-item", string column = "title") => new(
        new ViewDefinition(
            new("work.queue", "1.0.0", Tenant, ViewCascadeLayer.Tenant, JsonSerializer.SerializeToElement(new { source = "test" }), [], new(1, 0)),
            SchemaVersion: 1,
            Title: "Work queue",
            RecordType: recordType,
            Ownership: ViewOwnershipTier.Public,
            OpenPermission: "work:read",
            Parameters: new([new(column, 240)], [new("title", ViewSortDirection.Ascending)], null, null, null)),
        new ViewBinding(kind, new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));
}
