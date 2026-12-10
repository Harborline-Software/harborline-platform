using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetGeneratedShapeTests
{
    private const string Record = """{"envelope":{"tenant":"a","section":"s","contract":{"major":1,"minor":0},"requires":[{"capability":"pkg@1"}]},"name":"Pump","record_type_id":"pump","fields":[{"field_key":"title","display_name":"Title"}],"traits":[{"trait_id":"eam.locatable","version":"1.0.0","slot_bindings":[]}]}""";
    private const string Trait = """{"envelope":{"tenant":"a","section":"eam","contract":{"major":1,"minor":0},"requires":[{"capability":"pkg@1"}]},"name":"Locatable","trait_id":"eam.locatable","slots":[{"slot_key":"location","constraints":{"required":false,"minimum_count":0,"read_role_ids":["reader"]},"required":false,"blocks_release":false}]}""";
    private static string Digest(string s) => "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(s)));
    private static string Entry(string? traitDigest = null) => RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", traitDigest ?? Digest(Trait))), [new("location"), new("title", "pump")], [], [new("location", ViewSortDirection.Ascending)], ResultLimit: 10, AllowOrderOverride: false, PackageId: "pkg"));
    private static DefinitionRevision Revision(DefinitionKind kind, string id, string body) => new(new(new("a", kind, id), "1.0.0", "1.0.0", body), 1, DefinitionStatus.Published, Digest(body)[7..]);
    private static IEnumerable<(string Path, string Variant, string Json)> Mutants(string body)
    {
        var paths = new List<string>();
        void Walk(JsonNode? node, string path)
        {
            if (node is JsonObject obj) foreach (var item in obj) { var p = path + "/" + item.Key; paths.Add(p); Walk(item.Value, p); }
            else if (node is JsonArray array) for (var i = 0; i < array.Count; i++) { var p = path + "/" + i; paths.Add(p); Walk(array[i], p); }
        }
        Walk(JsonNode.Parse(body), "");
        foreach (var (label, value) in new (string, string)[] { ("removed", "null"), ("null", "null"), ("string", "\"x\""), ("number", "42"), ("boolean", "true"), ("array", "[]"), ("object", "{}") })
            yield return ("/", label, value);
        foreach (var path in paths)
        foreach (var (label, value) in new (string, string?)[] { ("removed", null), ("null", "null"), ("string", "\"x\""), ("number", "42"), ("boolean", "true"), ("array", "[]"), ("object", "{}") })
        {
            var root = JsonNode.Parse(body)!; var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries); var parent = root;
            foreach (var part in parts[..^1]) parent = parent is JsonArray a ? a[int.Parse(part, System.Globalization.CultureInfo.InvariantCulture)]! : parent[part]!;
            var last = parts[^1];
            if (parent is JsonArray array) { var index = int.Parse(last, System.Globalization.CultureInfo.InvariantCulture); if (value is null) array.RemoveAt(index); else array[index] = JsonNode.Parse(value); }
            else if (value is null) parent.AsObject().Remove(last); else parent[last] = JsonNode.Parse(value);
            yield return (path, label, root.ToJsonString());
        }
        foreach (var path in paths)
        {
            var root = JsonNode.Parse(body)!; JsonNode? item = root;
            foreach (var part in path.Split('/', StringSplitOptions.RemoveEmptyEntries)) item = item is JsonArray a ? a[int.Parse(part, System.Globalization.CultureInfo.InvariantCulture)] : item?[part];
            if (item is JsonArray array) { array.Add((JsonNode?)null); yield return (path, "append-null", root.ToJsonString()); }
        }
    }
    private static IEnumerable<(string Path, string Variant, string Json)> TraitUnusedBlankSlot(string body)
    {
        var root = JsonNode.Parse(body)!;
        var slot = root["slots"]![0]!.DeepClone();
        slot["slot_key"] = "";
        root["slots"]!.AsArray().Add(slot);
        yield return ("/slots/unused-slot-key", "blank", root.ToJsonString());
    }
    [Fact]
    public async Task ADR0210_Decision2_GeneratedMalformedShapesRefuseOrMatchDocumentedLimits()
    {
        var entry = Entry(); var pinJson = JsonSerializer.Serialize(new RecordSetPin("set", "1.0.0", Digest(entry))); var failures = new List<string>(); var count = 0;
        foreach (var (kind, body) in new[] { ("entry", entry), ("record", Record), ("trait", Trait), ("pin", pinJson) })
        foreach (var (path, variant, json) in Mutants(body).Concat(kind == "trait" ? TraitUnusedBlankSlot(body) : []))
        {
            count++; var recordBody = kind == "record" ? json : Record; var traitBody = kind == "trait" ? json : Trait; var entryBody = kind == "entry" ? json : kind == "trait" ? Entry(Digest(traitBody)) : entry;
            var closure = new[] { Revision(DefinitionKind.Records, "pump", recordBody), Revision(DefinitionKind.Traits, "eam.locatable", traitBody) };
            RecordSetPin? pin = new("set", "1.0.0", Digest(entryBody));
            if (kind == "pin") { try { pin = JsonSerializer.Deserialize<RecordSetPin>(json); } catch (JsonException) { pin = null; } }
            bool install = false; bool publish = false;
            try { install = RecordSetInstallAdmission.Check("a", [pin], [new("set", "1.0.0", entryBody)], closure).Refusals.Count == 0; }
            catch (Exception e) { failures.Add($"install {kind}{path} {variant}: {e.GetType().Name}"); }
            try
            {
                var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = (_, _) => [] }, new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission, [DefinitionKind.Records] = (_, _, _) => [] });
                foreach (var revision in closure) { await store.SaveDraftAsync(revision.Document, 0, "draft-" + revision.Document.Key.DefinitionId); await store.PublishAsync(revision.Document.Key, "1.0.0", 1, "publish-" + revision.Document.Key.DefinitionId); }
                var key = RecordSetDefinitionCatalogue.KeyOf("a", "set");
                await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", entryBody), 0, "set");
                await store.PublishAsync(key, "1.0.0", 1, "set-publish");
                if (kind == "pin") await new RecordSetPinResolver(store).ResolveAsync("a", "pkg", pin);
                publish = true;
            }
            catch (DefinitionRefusalException) { publish = false; }
            catch (Exception e) { failures.Add($"publish {kind}{path} {variant}: {e.GetType().Name}"); }
            if (kind == "entry" && path == "/name" && variant == "string") Assert.True(install && publish, "Valid baseline query must install and publish.");
            if ((install || publish) && !Allowed(kind, path, variant)) failures.Add($"admit {kind}{path} {variant}: install={install} publish={publish}");
        }
        var validClosure = new[] { Revision(DefinitionKind.Records, "pump", Record), Revision(DefinitionKind.Traits, "eam.locatable", Trait) };
        var validEntry = new RecordSetInstallEntry("set", "1.0.0", entry);
        var validPin = new RecordSetPin("set", "1.0.0", Digest(entry));
        var hosts = new (RecordSetPin? Pin, RecordSetInstallEntry Entry, DefinitionRevision[] Closure)[]
        {
            (validPin, null!, validClosure), (null, validEntry, validClosure),
            (validPin, validEntry, [null!, validClosure[1]]),
            (validPin, validEntry with { BodyJson = null! }, validClosure),
            (validPin, validEntry with { Version = null! }, validClosure),
            (validPin, validEntry, [validClosure[0] with { Document = validClosure[0].Document with { BodyJson = null! } }, validClosure[1]]),
            (validPin, validEntry, [new(null!, 1, DefinitionStatus.Published, "digest"), validClosure[1]]),
            (validPin, validEntry, [validClosure[0] with { Document = validClosure[0].Document with { Version = null! } }, validClosure[1]])
        };
        foreach (var host in hosts)
        {
            count++;
            try { if (RecordSetInstallAdmission.Check("a", [host.Pin], [host.Entry], host.Closure).Refusals.Count == 0) failures.Add("host null was admitted"); }
            catch (Exception e) { failures.Add("host null threw " + e.GetType().Name); }
        }
        Assert.Equal(509, count);
        Assert.True(failures.Count == 0, $"{count} mutants, {failures.Count} failures:\n" + string.Join("\n", failures.Take(100)));
    }
    // Each row identifies a valid authored alternative or an ownership boundary described in the PR's known limits.
    private static readonly (string Kind, string Path, string[] Variants, string Reason)[] AllowList =
    [
        ("entry", "/name", ["string"], "a different display name is valid"),
        ("entry", "/projection", ["array"], "an empty projection is valid"),
        ("entry", "/projection/0", ["removed"], "projection members are optional"),
        ("entry", "/projection/1", ["removed"], "projection members are optional"),
        ("entry", "/traversals", ["array"], "an empty traversal list is valid"),
        ("entry", "/order", ["array"], "ordering is optional"),
        ("entry", "/order/0", ["removed"], "ordering is optional"),
        ("entry", "/resultLimit", ["removed", "null", "number"], "limit is optional and positive numbers are valid"),
        ("entry", "/allowOrderOverride", ["removed", "null", "boolean"], "override is optional and boolean"),
        ("entry", "/packageId", ["removed", "null", "string"], "package identity is caller-authored and optional"),
        ("record", "/envelope", ["object"], "Records admission owns envelope validation"),
        ("record", "/envelope/tenant", ["removed", "string"], "Records admission owns envelope identity"),
        ("record", "/envelope/section", ["removed", "string"], "Records admission owns envelope identity"),
        ("record", "/envelope/contract", ["removed", "null", "object"], "Records admission owns contract validation"),
        ("record", "/envelope/contract/major", ["removed", "number"], "Records admission owns contract validation"),
        ("record", "/envelope/contract/minor", ["removed", "number"], "Records admission owns contract validation"),
        ("record", "/envelope/requires", ["removed", "null", "array"], "Records admission owns package requirements"),
        ("record", "/envelope/requires/0", ["removed", "object"], "Records admission owns package requirements"),
        ("record", "/envelope/requires/0/capability", ["removed", "string"], "Records admission owns package requirements"),
        ("record", "/name", ["string"], "a different Record Type name is valid"),
        ("record", "/fields/0/display_name", ["string"], "a different field name is valid"),
        ("record", "/traits/0/slot_bindings", ["removed", "array"], "Records admission owns slot binding validation"),
        ("trait", "/envelope", ["object"], "Trait admission owns envelope validation"),
        ("trait", "/envelope/tenant", ["removed", "string"], "Trait admission owns envelope identity"),
        ("trait", "/envelope/section", ["removed", "string"], "Trait admission owns envelope identity"),
        ("trait", "/envelope/contract", ["removed", "null", "object"], "Trait admission owns contract validation"),
        ("trait", "/envelope/contract/major", ["removed", "number"], "Trait admission owns contract validation"),
        ("trait", "/envelope/contract/minor", ["removed", "number"], "Trait admission owns contract validation"),
        ("trait", "/envelope/requires", ["removed", "null", "array"], "Trait admission owns package requirements"),
        ("trait", "/envelope/requires/0", ["removed", "object"], "Trait admission owns package requirements"),
        ("trait", "/envelope/requires/0/capability", ["removed", "string"], "Trait admission owns package requirements"),
        ("trait", "/name", ["string"], "a different Trait name is valid"),
        ("trait", "/slots/0/constraints/required", ["removed", "boolean"], "Trait admission owns constraint defaults"),
        ("trait", "/slots/0/constraints/minimum_count", ["removed", "number"], "Trait admission owns constraint bounds"),
        ("trait", "/slots/0/constraints/read_role_ids", ["array", "append-null"], "Trait admission owns role constraint elements"),
        ("trait", "/slots/0/constraints/read_role_ids/0", ["removed", "null", "string"], "Trait admission owns role constraint elements"),
        ("trait", "/slots/0/required", ["removed", "boolean"], "Trait admission owns slot required flags"),
        ("trait", "/slots/0/blocks_release", ["removed", "boolean"], "Trait admission owns release flags")
    ];
    private static bool Allowed(string kind, string path, string variant) =>
        AllowList.Any(row => row.Kind == kind && row.Path == path && row.Variants.Contains(variant, StringComparer.Ordinal));
}