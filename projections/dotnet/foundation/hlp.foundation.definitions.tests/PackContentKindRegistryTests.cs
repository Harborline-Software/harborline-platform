using System.Text;
using System.Text.Json;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Foundation.Definitions.Tests;

public sealed class PackContentKindRegistryTests
{
    // harborline-api packages/foundation-packs/Model/PackEnums.cs PackContentKind and Graph/PackPillar.cs
    // PackPillarMap.ForKind at 9e7ebb1e. These values are serialized and never move (owner ruling 2026-09-29).
    public static TheoryData<string, int, string> ApiShippedKinds => new()
    {
        { "FormDefinition", 0, "Forms" },
        { "WorkflowDefinition", 1, "Automations" },
        { "StandardsCatalog", 2, "Rules" },
        { "NavWorkspaceConfig", 3, "Navigation" },
        { "CascadeDefaults", 4, "Settings" },
        { "AssetTypeDefinition", 5, "Records" },
        { "TerminologyOverride", 6, "Settings" },
        { "TemplateDefinition", 7, "Documents" },
        { "TaxonomyDefinition", 8, "Taxonomy" },
        { "ReportDefinition", 9, "Reports" },
        { "ViewDefinition", 10, "Views" },
        { "ScheduleDefinition", 11, "Scheduling" },
        { "DataExchangeDefinition", 12, "DataExchange" },
        { "StandingRuleDefinition", 13, "Rules" },
        { "RoleDefinition", 14, "Other" },
        { "AuthorizationCapabilityBinding", 15, "Other" },
        { "RecordType", 16, "Other" },
        { "Layout", 17, "Layout" },
        { "Resource", 18, "Booking" },
        { "Bookable", 19, "Booking" },
    };

    // Active on the wire because the platform seed 2.0.0 emits it; the api adds it at this value when it takes 2.0.0 in
    // (T-584/api-installs-released-navigation).
    public static TheoryData<string, int, string> PlatformReleasedKinds => new()
    {
        { "ReleasedNavigationDefinition", 21, "Navigation" },
    };

    [Theory]
    [MemberData(nameof(ApiShippedKinds))]
    [MemberData(nameof(PlatformReleasedKinds))]
    public void Every_kind_the_api_ships_keeps_the_api_value_and_pillar(string name, int value, string pillar)
    {
        Assert.Equal(new PackContentKindEntry(name, value, pillar, PackContentKindStatus.Shipped), PackContentKindRegistry.Kind(name));
    }

    [Fact(DisplayName = "T-738/platform-generated-pack-identities A7 Assistance 20 stays reserved and exclusive")]
    public void Assistance_reserved_value_is_never_reassigned()
    {
        Assert.Equal(new PackContentKindEntry("AssistanceDefinition", 20, "Other", PackContentKindStatus.Reserved),
            Assert.Single(PackContentKindRegistry.Kinds, kind => kind.Value == 20));
    }

    [Fact]
    public void The_registry_ships_exactly_the_api_kinds_and_reserves_the_rest()
    {
        var shipped = ApiShippedKinds.Concat(PlatformReleasedKinds).Select(row => (string)row[0]).ToHashSet(StringComparer.Ordinal);
        Assert.Equal(
            shipped.Order(StringComparer.Ordinal),
            PackContentKindRegistry.Kinds.Where(kind => kind.Status == PackContentKindStatus.Shipped).Select(kind => kind.Name).Order(StringComparer.Ordinal));
        Assert.Equal(
            ["AssistanceDefinition", "RecordSetDefinition"],
            PackContentKindRegistry.Kinds.Where(kind => kind.Status == PackContentKindStatus.Reserved).Select(kind => kind.Name));
    }

    [Fact]
    public void Released_navigation_took_the_next_free_value_after_every_kind_allocated_before_it()
    {
        // Owner ruling 2026-09-29: 21 was the next free value then, so 0 through 21 are contiguous. A kind allocated
        // later (RecordSetDefinition 22, ADR-0214 decision 6) does not move it.
        var navigation = PackContentKindRegistry.Kind("ReleasedNavigationDefinition");
        Assert.Equal(new PackContentKindEntry("ReleasedNavigationDefinition", 21, "Navigation", PackContentKindStatus.Shipped), navigation);
        Assert.Equal(Enumerable.Range(0, 22), PackContentKindRegistry.Kinds.Where(kind => kind.Value <= 21).Select(kind => kind.Value));
        Assert.Equal(new PackContentKindEntry("AssistanceDefinition", 20, "Other", PackContentKindStatus.Reserved), PackContentKindRegistry.Kind("AssistanceDefinition"));
    }

    [Fact(DisplayName = "T-486/record-set-content-kind ADR-0214 decision 6 views-ck-1: RecordSetDefinition is 22 under Views and Reserved, alone at its value")]
    [Trait("Holds", "views-ck-1")]
    public void T486_record_set_content_kind_ADR0214_decision6_views_ck_1_RecordSetDefinition_is_22_under_Views_and_reserved()
    {
        // Oracle, literal: ADR-0214 decision 6 (owner ruling 2026-12-07, question 40) names RecordSetDefinition, Views and
        // 22; the slice derives Reserved until the kind can travel. Views is pillar 9 (api PackPillar.Views).
        Assert.Equal(new PackContentKindEntry("RecordSetDefinition", 22, "Views", PackContentKindStatus.Reserved),
            Assert.Single(PackContentKindRegistry.Kinds, kind => kind.Value == 22));
        Assert.Equal(new PackPillarEntry("Views", 9), PackContentKindRegistry.PillarOf("RecordSetDefinition"));
        Assert.Equal(["ViewDefinition", "RecordSetDefinition"],
            PackContentKindRegistry.Kinds.Where(kind => kind.Pillar == "Views").Select(kind => kind.Name));

        // The checked-in export the api consumes carries the row as the last kind, spelled as a literal here.
        Assert.EndsWith(
            "    {\n      \"name\": \"RecordSetDefinition\",\n      \"value\": 22,\n      \"pillar\": \"Views\",\n      \"status\": \"reserved\"\n    }\n  ]\n}\n",
            Encoding.UTF8.GetString(PackContentKindRegistry.LoadCheckedInExport()), StringComparison.Ordinal);
    }

    [Fact(DisplayName = "T-486/record-set-content-kind ADR-0213 decision 5: the registry resolves the closure-v1 name RecordSetDefinition to its row")]
    [Trait("Holds", "T-486/record-set-content-kind")]
    public void T486_record_set_content_kind_ADR0213_decision5_the_name_RecordSetDefinition_resolves_to_its_row()
    {
        // Oracle, literal: ADR-0213 decision 5 makes the registry name the closure-v1 spelling; the row is ADR-0214 decision 6's.
        Assert.Equal(new PackContentKindEntry("RecordSetDefinition", 22, "Views", PackContentKindStatus.Reserved),
            PackContentKindRegistry.Kind("RecordSetDefinition"));
        Assert.Throws<KeyNotFoundException>(() => PackContentKindRegistry.Kind("RecordSet"));
        Assert.Throws<KeyNotFoundException>(() => PackContentKindRegistry.Kind("recordsetdefinition"));
    }

    [Fact]
    public void Pillars_are_the_api_pillars()
    {
        Assert.Equal(
            [("Records", 0), ("Forms", 1), ("Automations", 2), ("Navigation", 3), ("Rules", 4), ("Settings", 5), ("Documents", 6),
             ("Taxonomy", 7), ("Reports", 8), ("Views", 9), ("Scheduling", 10), ("DataExchange", 11), ("Layout", 12), ("Booking", 13), ("Other", 99)],
            PackContentKindRegistry.Pillars.Select(pillar => (pillar.Name, pillar.Value)));
    }

    [Fact]
    public void Names_and_values_are_unique_ordered_and_every_pillar_resolves()
    {
        var kinds = PackContentKindRegistry.Kinds;
        Assert.Equal(kinds.Count, kinds.Select(kind => kind.Name).Distinct(StringComparer.Ordinal).Count());
        Assert.Equal(kinds.Select(kind => kind.Value).Order(), kinds.Select(kind => kind.Value));
        Assert.Equal(kinds.Count, kinds.Select(kind => kind.Value).Distinct().Count());
        Assert.Equal(PackContentKindRegistry.Pillars.Select(pillar => pillar.Value).Order(), PackContentKindRegistry.Pillars.Select(pillar => pillar.Value));
        Assert.All(kinds, kind => Assert.Equal(kind.Pillar, PackContentKindRegistry.PillarOf(kind.Name).Name));
        Assert.Equal(new PackPillarEntry("Booking", 13), PackContentKindRegistry.PillarOf("Bookable"));
        Assert.Equal(new PackPillarEntry("Navigation", 3), PackContentKindRegistry.PillarOf("ReleasedNavigationDefinition"));
        Assert.Equal(new PackPillarEntry("Views", 9), PackContentKindRegistry.PillarOf("RecordSetDefinition"));
    }

    [Fact]
    public void An_unknown_kind_is_refused_rather_than_defaulted()
    {
        Assert.Throws<KeyNotFoundException>(() => PackContentKindRegistry.Kind("GrantDefinition"));
        Assert.Throws<KeyNotFoundException>(() => PackContentKindRegistry.PillarOf("templatedefinition"));
    }

    [Fact]
    public void The_checked_in_export_is_the_registry_byte_for_byte()
    {
        Assert.True(
            PackContentKindRegistry.VerifyCheckedInExport(),
            "_shared/content-kinds/content-kinds.json is stale; regenerate it with "
            + "dotnet run --project tooling/content-kind-export -- --root .; check with dotnet run --project tooling/content-kind-export -- --root . --check");
        Assert.Equal(PackContentKindRegistry.Export(), PackContentKindRegistry.LoadCheckedInExport());
    }

    [Fact]
    public void The_export_states_every_pillar_and_kind_with_its_status()
    {
        var bytes = PackContentKindRegistry.Export();
        Assert.Equal((byte)'\n', bytes[^1]);
        Assert.DoesNotContain((byte)'\r', bytes);
        Assert.StartsWith("{\n  \"schemaVersion\": 1,\n  \"pillars\": [\n    {\n      \"name\": \"Records\",", Encoding.UTF8.GetString(bytes), StringComparison.Ordinal);

        using var document = JsonDocument.Parse(bytes);
        var root = document.RootElement;
        Assert.Equal(1, root.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(
            PackContentKindRegistry.Pillars,
            root.GetProperty("pillars").EnumerateArray().Select(pillar => new PackPillarEntry(pillar.GetProperty("name").GetString()!, pillar.GetProperty("value").GetInt32())));
        Assert.Equal(
            PackContentKindRegistry.Kinds,
            root.GetProperty("kinds").EnumerateArray().Select(kind => new PackContentKindEntry(
                kind.GetProperty("name").GetString()!,
                kind.GetProperty("value").GetInt32(),
                kind.GetProperty("pillar").GetString()!,
                kind.GetProperty("status").GetString() switch
                {
                    "shipped" => PackContentKindStatus.Shipped,
                    "reserved" => PackContentKindStatus.Reserved,
                    var other => throw new InvalidDataException(other),
                })));
        Assert.Equal(4, root.GetProperty("kinds")[0].EnumerateObject().Count());
    }
}
