using System.Text.Json;

using Harborline.Blocks.EntityViews;

using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class ViewDefinitionAdmissionTests
{
    [Fact(DisplayName = "aggregation, row visibility, and viewer-relative scope are refused together")]
    public async Task ForbiddenQueryAuthorityIsRefusedTogether()
    {
        var admission = Admission();
        var draft = new ViewDefinitionDraft(
            Definition(),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }),
            AggregationExpression: "sum(cost)",
            RowVisibilityRule: "owner = current_user()",
            ScopeToken: "mine");

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await admission.ValidateAsync(draft));

        Assert.Equal("definition.validate", error.Stage);
        Assert.Equal(
            [
                $"{ViewDefinitionCodes.AggregationExpressionForbidden}:/aggregationExpression",
                $"{ViewDefinitionCodes.RowVisibilityRuleForbidden}:/rowVisibilityRule",
                $"{ViewDefinitionCodes.ViewerRelativeScopeForbidden}:/scopeToken",
            ],
            error.Refusals.Select(refusal => $"{refusal.Code}:{refusal.Pointer}"));
    }

    [Fact(DisplayName = "structural admission runs before the definition-store write")]
    public async Task StructuralAdmissionRunsBeforeTheDefinitionStoreWrite()
    {
        var store = ViewStores.Catalogue();
        var authoring = new ViewDefinitionAuthoring(
            Admission(),
            store);
        var invalid = new ViewDefinitionDraft(
            Definition(),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }),
            RowVisibilityRule: "owner = current_user()");

        await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await authoring.CreateDraftAsync(invalid));

        Assert.Empty(await store.ListHistoryAsync("tenant-a", "work.queue"));
    }

    [Fact(DisplayName = "T-572 slice 2 (ruling 85): authoring stamps the platform seed's contract window on a new draft; authors never type it")]
    public async Task AuthoringStampsTheSeedContractWindowOnANewDraft()
    {
        var authoring = new ViewDefinitionAuthoring(Admission(), ViewStores.Catalogue());
        var unstamped = Definition() with { Envelope = Definition().Envelope with { Contract = null } };
        var created = await authoring.CreateDraftAsync(new ViewDefinitionDraft(
            unstamped,
            new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" })));

        var window = Harborline.Blocks.BuilderDefinitions.PlatformPackageSeed.ContractWindow;
        Assert.Equal(new Harborline.Foundation.Definitions.DefinitionContractVersion(window.Major, window.Minor), created.Definition.Envelope.Contract);
    }

    [Theory(DisplayName = "T-572 slice 3 (rulings 85-88): View admission refuses a missing or out-of-window contract at /envelope/contract; the seed's {1, 0} is admitted")]
    [InlineData(null, null, "definition.contract.missing")]
    [InlineData(-1, 0, "definition.contract.missing")]
    [InlineData(2, 0, "definition.contract.out_of_window")]
    [InlineData(1, 1, "definition.contract.out_of_window")]
    [InlineData(1, 0, null)]
    public async Task ContractOutsideTheSeedWindowIsRefused(int? major, int? minor, string? code)
    {
        var contract = major is null ? null : new Harborline.Foundation.Definitions.DefinitionContractVersion(major.Value, minor!.Value);
        var draft = new ViewDefinitionDraft(
            Definition() with { Envelope = Definition().Envelope with { Contract = contract } },
            new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));

        if (code is null)
        {
            await Admission().ValidateAsync(draft);
            return;
        }
        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await Admission().ValidateAsync(draft));
        Assert.Equal("definition.validate", error.Stage);
        Assert.Equal([$"{code}:/envelope/contract"], error.Refusals.Select(refusal => $"{refusal.Code}:{refusal.Pointer}"));
    }

    [Fact(DisplayName = "T-572 slice 3 (ruling 85): authoring stamps the seed contract over an out-of-window one before admission, so the author never types it")]
    public async Task AuthoringStampsOverAnOutOfWindowContract()
    {
        var authoring = new ViewDefinitionAuthoring(Admission(), ViewStores.Catalogue());
        var created = await authoring.CreateDraftAsync(new ViewDefinitionDraft(
            Definition() with { Envelope = Definition().Envelope with { Contract = new(9, 9) } },
            new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" })));

        Assert.Equal(new Harborline.Foundation.Definitions.DefinitionContractVersion(1, 0), created.Definition.Envelope.Contract);
    }

    [Fact(DisplayName = "measure bindings are validated against catalogue parameters")]
    public async Task MeasureBindingsAreValidatedAgainstCatalogueParameters()
    {
        var admission = Admission();
        var draft = new ViewDefinitionDraft(
            Definition(new ViewMeasureBinding(
                "work.open-count",
                new Dictionary<string, string> { ["bogus"] = "value" })),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await admission.ValidateAsync(draft));

        Assert.Equal(
            [
                ViewDefinitionCodes.MeasureParameterMissing,
                ViewDefinitionCodes.MeasureParameterUnknown,
            ],
            error.Refusals.Select(refusal => refusal.Code));
    }

    [Fact(DisplayName = "an unregistered filter function is refused before persistence")]
    public async Task UnregisteredFilterFunctionIsRefusedBeforePersistence()
    {
        var draft = new ViewDefinitionDraft(
            Definition(filter: ViewFilter.Call(
                "pack.missing",
                ViewFilter.FieldValue("title"))),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await Admission().ValidateAsync(draft));

        Assert.Contains(
            error.Refusals,
            refusal => refusal.Code == ViewDefinitionCodes.FilterFunctionUnknown
                && refusal.Pointer == "/definition/parameters/filter/function");
    }

    [Fact(DisplayName = "nested unregistered filter functions retain their distinct JSON pointers")]
    public async Task NestedUnregisteredFilterFunctionsRetainTheirDistinctJsonPointers()
    {
        var filter = ViewFilter.All(
            ViewFilter.Not(ViewFilter.Call("pack.first", ViewFilter.FieldValue("title"))),
            ViewFilter.Any("tags", ViewFilter.Call("pack.second", ViewFilter.FieldValue("$"))));
        var draft = new ViewDefinitionDraft(
            Definition(filter: filter),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await Admission().ValidateAsync(draft));

        Assert.Equal(
            [
                "/definition/parameters/filter/filters/0/filter/function",
                "/definition/parameters/filter/filters/1/predicate/function",
            ],
            error.Refusals
                .Where(refusal => refusal.Code == ViewDefinitionCodes.FilterFunctionUnknown)
                .Select(refusal => refusal.Pointer));
    }

    [Fact(DisplayName = "the offered kind set uses the admission compatibility predicate")]
    public async Task OfferedKindSetUsesAdmissionCompatibilityPredicate()
    {
        var admission = new ViewDefinitionAdmission(
            new OfferingKinds(),
            new RecordTypes(),
            new Measures(),
            new ViewExpressionFunctionRegistry(),
            new Interactions(), ViewsExpressionEnvironment.Admitted);

        var offered = await admission.ListOfferedKindsAsync("work-item");

        Assert.Collection(offered, kind => Assert.Equal("layout.table", kind.Kind));
    }

    [Fact(DisplayName = "views-bound-5: authoring and store refuse a missing host widget parameter")]
    public async Task HelmHostRequiredParameterIsRefusedByAuthoringAndStore()
    {
        var helm = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var host = new KnownInteractions();
        var registers = await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, host);
        var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(),
            new ViewExpressionFunctionRegistry(), new HelmViewInteractionRegistry(registers, host), ViewsExpressionEnvironment.Admitted);
        var catalogue = ViewStores.Create(registers).Catalogue;
        var draft = new ViewDefinitionDraft(Definition(), new ViewBinding("layout.table",
            new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
            Widget: new("helm.counter", new Dictionary<string, string>())));

        var authoringError = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await admission.ValidateAsync(draft));
        Assert.Equal(["view_definition.widget_parameter_missing:/binding/widget/parameters/measure"],
            authoringError.Refusals.Select(r => $"{r.Code}:{r.Pointer}"));
        var storeError = await Assert.ThrowsAsync<Harborline.Blocks.BuilderDefinitions.DefinitionRefusalException>(async () =>
        {
            await catalogue.CreateDraftAsync(draft.Definition, draft.Binding);
            await catalogue.PublishAsync("tenant-a", "work.queue", "1.0.0");
        });
        Assert.Equal(["view_definition.widget_parameter_missing:/binding/widget/parameters/measure"],
            storeError.Refusals.Select(r => $"{r.Code}:{r.Pointer}"));
    }

    [Theory(DisplayName = "views-bound-5: authoring and store admit described and fallback Helm widgets")]
    [InlineData("helm.counter", true)]
    [InlineData("helm.plain", false)]
    public async Task HelmHostAndFallbackWidgetsAdmit(string widget, bool supplyParameter)
    {
        var helm = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter"), new("helm.plain", "Plain")]);
        var host = new DescribedCounter();
        var registers = await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, host);
        var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(),
            new ViewExpressionFunctionRegistry(), new HelmViewInteractionRegistry(registers, host), ViewsExpressionEnvironment.Admitted);
        var catalogue = ViewStores.Create(registers).Catalogue;
        var parameters = supplyParameter ? new Dictionary<string, string> { ["measure"] = "work.count" } : new();
        var draft = new ViewDefinitionDraft(Definition(), new ViewBinding("layout.table",
            new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }, Widget: new(widget, parameters)));
        await admission.ValidateAsync(draft);
        await catalogue.CreateDraftAsync(draft.Definition, draft.Binding);
        var published = await catalogue.PublishAsync("tenant-a", "work.queue", "1.0.0");
        Assert.Equal(ViewDefinitionStatus.Published, published.Status);
    }

    [Theory(DisplayName = "views-bound-5: the store keeps the host widget parameters it was composed with")]
    [InlineData(false)]
    [InlineData(true)]
    public async Task HostParameterListChangedAfterCompositionDoesNotChangeStoreAdmission(bool addToList)
    {
        var parameters = new List<string> { "measure" };
        var helm = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var registers = await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(helm, new MutableCounter(parameters));
        var refusing = ViewStores.Create(registers).Catalogue;
        var admitting = ViewStores.Create(registers).Catalogue;
        if (addToList)
            parameters.Add("extra");
        else
            parameters.Clear();

        var omitted = new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
            Widget: new("helm.counter", new Dictionary<string, string>()));
        var storeError = await Assert.ThrowsAsync<Harborline.Blocks.BuilderDefinitions.DefinitionRefusalException>(async () =>
        {
            await refusing.CreateDraftAsync(Definition(), omitted);
            await refusing.PublishAsync("tenant-a", "work.queue", "1.0.0");
        });
        Assert.Equal(["view_definition.widget_parameter_missing:/binding/widget/parameters/measure"],
            storeError.Refusals.Select(r => $"{r.Code}:{r.Pointer}"));

        var supplied = omitted with { Widget = new("helm.counter", new Dictionary<string, string> { ["measure"] = "work.count" }) };
        await admitting.CreateDraftAsync(Definition(), supplied);
        var published = await admitting.PublishAsync("tenant-a", "work.queue", "1.0.0");
        Assert.Equal(ViewDefinitionStatus.Published, published.Status);
    }

    private sealed class MutableCounter(List<string> parameters) : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewWidgetDescriptor?>(widget == "helm.counter" ? new(widget, parameters) : null);
        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
    }

    private sealed class DescribedCounter : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewWidgetDescriptor?>(widget == "helm.counter" ? new(widget, ["measure"]) : null);
        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
    }

    [Fact(DisplayName = "views-bound-5: the Helm registry admits a known widget and refuses an unknown widget")]
    public async Task ViewsBound5HelmRegistryControlsWidgetAdmission()
    {
        var registry = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var interactions = new HelmViewInteractionRegistry(await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(registry, new KnownInteractions()), new KnownInteractions());
        var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(),
            new ViewExpressionFunctionRegistry(), interactions, ViewsExpressionEnvironment.Admitted);
        ViewDefinitionDraft Draft(string widget) => new(Definition(), new ViewBinding("layout.table",
            new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
            RowBehavior: new("work.open", false), Widget: new(widget, new Dictionary<string, string> { ["measure"] = "work.open-count" }),
            BoardMoveTransition: "work.advance"));

        await admission.ValidateAsync(Draft("helm.counter"));
        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () => await admission.ValidateAsync(Draft("helm.missing")));
        Assert.Equal(["view_definition.widget_unknown:/binding/widget/widget"], error.Refusals.Select(r => $"{r.Code}:{r.Pointer}"));
    }

    [Fact(DisplayName = "views-bound-5: fallback widget and forwarded interactions are admitted or refused")]
    public async Task ViewsBound5FallbackAndForwardedInteractions()
    {
        var registry = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var interactions = new HelmViewInteractionRegistry(await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(registry, new Interactions()), new Interactions());
        var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(),
            new ViewExpressionFunctionRegistry(), interactions, ViewsExpressionEnvironment.Admitted);
        ViewDefinitionDraft Draft(Dictionary<string, string> parameters, bool actions = false) => new(Definition(),
            new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
                RowBehavior: actions ? new("work.open", false) : null, Widget: new("helm.counter", parameters),
                BoardMoveTransition: actions ? "work.advance" : null));

        Assert.Null(await interactions.ResolveWidgetAsync(" "));
        Assert.Null(await interactions.ResolveWidgetAsync(null!));
        await admission.ValidateAsync(Draft([]));
        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await admission.ValidateAsync(Draft(new() { ["extra"] = "value" }, true)));
        Assert.Equal(["view_definition.widget_parameter_unknown:/binding/widget/parameters/extra",
            "view_definition.row_action_unknown:/binding/rowBehavior/openAction",
            "view_definition.workflow_transition_unknown:/binding/boardMoveTransition"],
            error.Refusals.Select(r => $"{r.Code}:{r.Pointer}"));
    }

    [Fact(DisplayName = "views-bound-5: registry rejects null constructor arguments")]
    public void ViewsBound5RegistryRejectsNullArguments()
    {
        var registry = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        Assert.Equal("registers", Assert.Throws<ArgumentNullException>(() => new HelmViewInteractionRegistry(null!, new Interactions())).ParamName);
        Assert.Equal("interactions", Assert.Throws<ArgumentNullException>(() => new HelmViewInteractionRegistry(ViewStores.Registers(), null!)).ParamName);
    }

    [Fact(DisplayName = "views-bound-5: cancellation precedes unknown widget lookup")]
    public async Task ViewsBound5CancellationPrecedesUnknownWidgetLookup()
    {
        var registry = new Harborline.Blocks.BuilderDefinitions.HelmWidgetRegistry([new("helm.counter", "Counter")]);
        var interactions = new HelmViewInteractionRegistry(await (ViewStores.Registers() with { Widgets = [] }).WithHelmWidgetsAsync(registry, new Interactions()), new Interactions());
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await interactions.ResolveWidgetAsync("helm.missing", cancellation.Token));
    }

    [Fact(DisplayName = "unknown widget, row action, and Board transition bindings refuse together")]
    public async Task UnknownInteractionBindingsRefuseTogether()
    {
        var draft = new ViewDefinitionDraft(
            Definition(),
            new ViewBinding(
                Kind: "layout.table",
                ShapeRoles: new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
                RowBehavior: new(OpenAction: "work.open", InlineEdit: false),
                Density: ViewDensity.Compact,
                Widget: new(
                    "helm.counter",
                    new Dictionary<string, string> { ["measure"] = "work.open-count" }),
                BoardMoveTransition: "work.advance"));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await Admission().ValidateAsync(draft));

        Assert.Equal(
            [
                ViewDefinitionCodes.WidgetUnknown,
                ViewDefinitionCodes.RowActionUnknown,
                ViewDefinitionCodes.WorkflowTransitionUnknown,
            ],
            error.Refusals.Select(refusal => refusal.Code));
    }

    [Fact(DisplayName = "widget parameters are validated against the registered descriptor")]
    public async Task WidgetParametersAreValidatedAgainstRegisteredDescriptor()
    {
        var admission = new ViewDefinitionAdmission(
            new Kinds(),
            new RecordTypes(),
            new Measures(),
            new ViewExpressionFunctionRegistry(),
            new KnownInteractions(), ViewsExpressionEnvironment.Admitted);
        var draft = new ViewDefinitionDraft(
            Definition(),
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" },
                Widget: new(
                    "helm.counter",
                    new Dictionary<string, string> { ["bogus"] = "value" })));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await admission.ValidateAsync(draft));

        Assert.Equal(
            [ViewDefinitionCodes.WidgetParameterMissing, ViewDefinitionCodes.WidgetParameterUnknown],
            error.Refusals.Select(refusal => refusal.Code));
    }

    [Fact(DisplayName = "columns, sort, grouping, and filter fields resolve against the record type")]
    public async Task AuthoredFieldsResolveAgainstTheRecordType()
    {
        var definition = Definition() with
        {
            Parameters = new(
                Columns: [new("missing_column", 100)],
                Sort: [new("missing_sort", ViewSortDirection.Ascending)],
                Filter: ViewFilter.Equal("missing_filter", "x"),
                GroupBy: "missing_group",
                Measure: null),
        };
        var draft = new ViewDefinitionDraft(
            definition,
            new ViewBinding(
                "layout.table",
                new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));

        var error = await Assert.ThrowsAsync<ViewDefinitionAdmissionException>(async () =>
            await Admission().ValidateAsync(draft));

        Assert.Equal(
            [
                "/definition/parameters/columns/0/field",
                "/definition/parameters/sort/0/field",
                "/definition/parameters/groupBy",
                "/definition/parameters/filter/field",
            ],
            error.Refusals
                .Where(refusal => refusal.Code == ViewDefinitionCodes.FieldUnknown)
                .Select(refusal => refusal.Pointer));
    }

    [Fact]
    public async Task Views_ck_14_authoring_refuses_missing_environment()
    {
        var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(), new ViewExpressionFunctionRegistry(), new Interactions());
        var draft = new ViewDefinitionDraft(Definition(), new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));
        var error = await Assert.ThrowsAsync<Harborline.Foundation.RuleEngine.Environments.BorrowerEnvironmentException>(async () => await admission.ValidateAsync(draft));
        Assert.Equal("rule.environment.not_admitted", error.Code);
    }

    [Fact]
    public async Task Views_ck_14_authoring_refuses_mismatched_evidence()
    {
        foreach (var environment in new[] { ViewsExpressionEnvironmentTests.OtherBorrower(), ViewsExpressionEnvironmentTests.OtherDeclaration() })
        {
            var admission = new ViewDefinitionAdmission(new Kinds(), new RecordTypes(), new Measures(), new ViewExpressionFunctionRegistry(), new Interactions(), environment);
            var draft = new ViewDefinitionDraft(Definition(), new ViewBinding("layout.table", new Dictionary<ViewShapeRole, string> { [ViewShapeRole.Title] = "title" }));
            var error = await Assert.ThrowsAsync<Harborline.Foundation.RuleEngine.Environments.BorrowerEnvironmentException>(async () => await admission.ValidateAsync(draft));
            Assert.Equal("rule.environment.not_admitted", error.Code);
        }
    }

    internal static ViewDefinitionAdmission AdmissionWith(IViewInteractionRegistry interactions) => new(
        new Kinds(), new RecordTypes(), new Measures(), new ViewExpressionFunctionRegistry(), interactions, ViewsExpressionEnvironment.Admitted);

    private static ViewDefinitionAdmission Admission() => new(
        new Kinds(),
        new RecordTypes(),
        new Measures(),
        new ViewExpressionFunctionRegistry(),
        new Interactions(), ViewsExpressionEnvironment.Admitted);

    private static ViewDefinition Definition(
        ViewMeasureBinding? measure = null,
        ViewFilter? filter = null) => new(
        new(
            "work.queue",
            "1.0.0",
            "tenant-a",
            ViewCascadeLayer.Tenant,
            JsonSerializer.SerializeToElement(new { source = "authoring" }),
            [], new(1, 0)),
        SchemaVersion: 1,
        Title: "Work queue",
        RecordType: "work-item",
        Ownership: ViewOwnershipTier.Public,
        OpenPermission: "work:read",
        Parameters: new(
            Columns: [new("title", 240)],
            Sort: [],
            Filter: filter,
            GroupBy: null,
            Measure: measure));

    private sealed class Kinds : IViewKindRegistry
    {
        public ValueTask<ViewKindDescriptor?> ResolveAsync(string kind, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewKindDescriptor?>(new(kind, "hlp.ui.data-grid", [ViewShapeRole.Title]));

        public ValueTask<IReadOnlyList<ViewKindDescriptor>> ListAsync(CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<IReadOnlyList<ViewKindDescriptor>>([
                new("layout.table", "hlp.ui.data-grid", [ViewShapeRole.Title]),
            ]);
    }

    private sealed class OfferingKinds : IViewKindRegistry
    {
        private static readonly ViewKindDescriptor[] All =
        [
            new("layout.table", "hlp.ui.data-grid", [ViewShapeRole.Title]),
            new("layout.timeline", "hlp.ui.timeline", [ViewShapeRole.Title, ViewShapeRole.PlacedBy]),
        ];

        public ValueTask<ViewKindDescriptor?> ResolveAsync(string kind, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewKindDescriptor?>(All.SingleOrDefault(candidate => candidate.Kind == kind));

        public ValueTask<IReadOnlyList<ViewKindDescriptor>> ListAsync(CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<IReadOnlyList<ViewKindDescriptor>>(All);
    }

    private sealed class RecordTypes : IViewRecordTypeRegistry
    {
        public ValueTask<ViewRecordTypeDescriptor?> ResolveAsync(string recordType, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewRecordTypeDescriptor?>(new(
                recordType,
                new Dictionary<string, ViewRecordFieldKind> { ["title"] = ViewRecordFieldKind.Text }));
    }

    private sealed class Measures : IViewMeasureCatalog
    {
        public ValueTask<ViewMeasureDescriptor?> ResolveAsync(string name, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewMeasureDescriptor?>(new(name, ["format"]));

        public ValueTask<ViewMeasureResult> EvaluateAsync(
            ViewMeasureBinding binding,
            IReadOnlyList<ViewRow> rows,
            DateTimeOffset evaluatedAt,
            string tenant,
            string principal,
            CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    private sealed class Interactions : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(
            string widget,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewWidgetDescriptor?>(null);

        public ValueTask<bool> HasRowActionAsync(
            string action,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(false);

        public ValueTask<bool> HasWorkflowTransitionAsync(
            string transition,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(false);
    }

    private sealed class KnownInteractions : IViewInteractionRegistry
    {
        public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(
            string widget,
            CancellationToken cancellationToken = default) =>
            ValueTask.FromResult<ViewWidgetDescriptor?>(new(widget, ["measure"]));

        public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(true);

        public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) =>
            ValueTask.FromResult(true);
    }
}
