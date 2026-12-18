using System.Text;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Foundation.Assistance.Tests;

public sealed class AssistanceBindingPackEntryTests
{
    // Tenant-authored input deliberately differs from wire order, including within the envelope.
    private const string Binding = """
        {
          "version": "2.3.1",
          "key": "assistance.sample",
          "surface": "fixture-panel",
          "route": "/fixture/panel",
          "tenant": "fixture-tenant",
          "provider": { "provider_id": "local-fixture", "model_id": "sample-model" },
          "recipients": ["alice"],
          "commands": [{
            "command_id": "ap", "classification": { "undoable": true, "tier": "ap" },
            "args_schema": { "type": "object" }, "aliases": ["zeta", "alpha"]
          }],
          "context_allowlist": [{
            "redaction": "presence", "field": "status", "definition": "records.customer"
          }],
          "envelope": {
            "version": "2.3.1", "tenant": "fixture-tenant", "retention_class": "sample",
            "requires": [], "provenance": { "source": "fixture" }, "legal_hold": false,
            "identity": "assistance.sample", "contract": { "minor": 0, "major": 1 },
            "cascade_layer": "tenant"
          },
          "schema_version": 1
        }
        """;

    // Revision 4 uses ordinal member order and keeps array order. The last byte is LF on every OS.
    private const string ExpectedContent = """
        {"commands":[{"aliases":["zeta","alpha"],"args_schema":{"type":"object"},"classification":{"tier":"ap","undoable":true},"command_id":"ap"}],"context_allowlist":[{"definition":"records.customer","field":"status","redaction":"presence"}],"envelope":{"cascade_layer":"tenant","contract":{"major":1,"minor":0},"identity":"assistance.sample","legal_hold":false,"provenance":{"source":"fixture"},"requires":[],"retention_class":"sample","tenant":"fixture-tenant","version":"2.3.1"},"key":"assistance.sample","provider":{"model_id":"sample-model","provider_id":"local-fixture"},"recipients":["alice"],"route":"/fixture/panel","schema_version":1,"surface":"fixture-panel","tenant":"fixture-tenant","version":"2.3.1"}
        """ + "\n";

    [Fact(DisplayName = "pilot-ck-2: the exported binding retains its identity and canonical bytes through re-export")]
    public void Binding_pack_entry_preserves_identity_and_canonical_bytes_through_reexport()
    {
        var window = new DefinitionContractWindow(1, 0, 1);
        var catalogue = new FixtureCommandCatalogueRegistry();
        var fields = new FixtureFieldGovernance();
        var binding = AssistanceDefinitionJson.Deserialize(Binding);
        var first = AssistanceDefinitionPackExporter.Export(binding, window, catalogue, fields);
        AssertEntry(first);

        var fromPack = AssistanceDefinitionJson.Deserialize(first.Content.Span);
        var second = AssistanceDefinitionPackExporter.Export(fromPack, window, catalogue, fields);
        AssertEntry(second);
    }

    private static void AssertEntry(AssistanceDefinitionPackageEntry entry)
    {
        Assert.Equal(20, entry.ContentKind);
        Assert.Equal("assistance.sample", entry.DefinitionId);
        Assert.Equal("2.3.1", entry.Version);
        Assert.Equal(Encoding.UTF8.GetBytes(ExpectedContent), entry.Content.ToArray());
    }
}
