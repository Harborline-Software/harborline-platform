using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

public sealed class InstalledPlatformCatalogueSnapshotTests
{
    [Theory]
    [InlineData(0xd800)]
    [InlineData(0xdc00)]
    public void T615_views_eng_18_install_refuses_unpaired_surrogate_identities_before_apply(int codeUnit)
    {
        var invalid = new string((char)codeUnit, 1);
        Assert.Throws<ArgumentException>(() => new InstalledPlatformCatalogue(invalid, "operation"));
        Assert.Throws<ArgumentException>(() => new InstalledPlatformCatalogue("tenant", invalid));
    }

    [Fact]
    public async Task T615_views_eng_18_reads_wait_for_atomic_install_publication()
    {
        var node = new InstalledPlatformCatalogue("tenant-a", "operation-a");
        Assert.True((await PlatformPackageReplayer.ReplayAsync(PlatformPackageSeed.Manifest, node)).Succeeded);
        var sync = typeof(InstalledPlatformCatalogue).GetField("applyLock", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(node)!;
        using var started = new ManualResetEventSlim();
        Task<InstalledState> read;
        lock (sync)
        {
            read = Task.Run(async () => { started.Set(); return await node.ReadInstalledStateAsync(); });
            Assert.True(started.Wait(TimeSpan.FromSeconds(5)));
            Thread.Sleep(100);
            Assert.False(read.IsCompleted);
        }
        var state = await read;
        Assert.NotEmpty(Assert.Single(state.Packages).Witness);
        Assert.Equal(node.SnapshotId(), state.Activation!.ClosureDigest);
    }

    private static async Task<InstalledPlatformCatalogue> Install(PlatformPackageManifest manifest)
    {
        var catalogue = new InstalledPlatformCatalogue();
        Assert.True((await PlatformPackageReplayer.ReplayAsync(manifest, catalogue)).Succeeded);
        return catalogue;
    }

    private static PlatformPackageManifest Modify(string? id = null, Action<JsonObject>? edit = null, string? key = null, string? revision = null)
    {
        var seed = PlatformPackageSeed.Manifest;
        var items = seed.Items.Select(item =>
        {
            if (item.Id != id) return item;
            var body = JsonNode.Parse(item.Content.Payload.Span)!.AsObject();
            edit!(body);
            return new PlatformPackageItem(item.Id, item.Stage, item.Dependencies, PlatformPackageContent.PresentJson(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(body)));
        });
        return new PlatformPackageManifest(seed.SchemaVersion, key ?? seed.PackageKey, revision ?? seed.Revision, items) { CapabilityRequirements = seed.CapabilityRequirements };
    }

    [Fact]
    public async Task T615_views_eng_18_ADR0214_decision1_acceptance2_3_4_real_seed_definitions_are_registry_named_and_structural_items_excluded()
    {
        var catalogue = await Install(PlatformPackageSeed.Manifest);
        var tuples = catalogue.SnapshotDefinitions();
        Assert.Equal(49, tuples.Count);
        Assert.All(tuples, tuple => Assert.Contains(PackContentKindRegistry.Kinds, kind => kind.Name == tuple.Kind));
        Assert.DoesNotContain(tuples, tuple => tuple.Id.StartsWith("platform-package-ck-", StringComparison.Ordinal));
        Assert.Equal("2.1.0", Assert.Single(tuples, tuple => tuple.Id == "platform.navigation.workshop").Version);
        Assert.Equal("03fb6f1b7511ed05758f2620c2f360619e59e60d744ec1160078cd46aad9a87f", catalogue.SnapshotId());
        Assert.Equal(63, (await catalogue.ReadInstalledStateAsync()).Records.Count);
    }

    [Fact]
    public async Task T615_views_eng_18_committed_apply_writes_one_activation_receipt_with_installed_closure()
    {
        var node = new InstalledPlatformCatalogue("tenant-a", "operation-a");
        var manifest = PlatformPackageSeed.Manifest;
        Assert.True((await PlatformPackageReplayer.ReplayAsync(manifest, node)).Succeeded);
        var state = await node.ReadInstalledStateAsync();
        Assert.NotNull(state.Activation);
        Assert.Equal("install", state.Activation.Operation);
        Assert.Equal("tenant-a", state.Activation.Tenant);
        Assert.Equal("operation-a", state.Activation.OperationId);
        Assert.Equal("03fb6f1b7511ed05758f2620c2f360619e59e60d744ec1160078cd46aad9a87f", state.Activation.ClosureDigest);
        Assert.Equal(node.SnapshotId(), (await node.ReadInstalledStateAsync()).Activation!.ClosureDigest);
        var artifact = PublishedArtifact.FromExport(PlatformPackageExporter.Export(manifest));
        var document = await InstallReceiptWriter.WriteAsync(artifact, node);
        Assert.Equal(state.Activation, InstallReceiptDocument.Parse(document).Receipt!.Activation);
        Assert.False((await PlatformPackageReplayer.ReplayAsync(manifest, node)).Succeeded);
        Assert.Equal(state.Activation, (await node.ReadInstalledStateAsync()).Activation);
    }

    [Fact]
    public async Task T615_views_eng_18_refused_apply_writes_no_activation_receipt()
    {
        var node = new InstalledPlatformCatalogue("tenant-a", "operation-a");
        var bad = Modify("platform.role.administrator", root => root["contentKind"] = "UnknownKind");
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await PlatformPackageReplayer.ReplayAsync(bad, node));
        Assert.Empty(node.Witness);
        Assert.Null(typeof(InstalledPlatformCatalogue).GetField("activation", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(node));
        Assert.Throws<InvalidOperationException>(() => node.ReadInstalledStateAsync());
    }

    [Fact]
    public async Task T615_views_eng_18_rejected_second_apply_writes_no_activation_receipt()
    {
        var node = new InstalledPlatformCatalogue("tenant-a", "operation-a");
        Assert.True((await PlatformPackageReplayer.ReplayAsync(PlatformPackageSeed.Manifest, node)).Succeeded);
        var receipt = (await node.ReadInstalledStateAsync()).Activation;
        Assert.NotNull(receipt);
        Assert.False((await PlatformPackageReplayer.ReplayAsync(PlatformPackageSeed.Manifest, node)).Succeeded);
        Assert.Same(receipt, (await node.ReadInstalledStateAsync()).Activation);
    }

    [Theory]
    [InlineData("", "operation-a")]
    [InlineData("tenant-a", " ")]
    public void T615_views_eng_18_activation_context_refuses_blank_values(string tenant, string operationId)
        => Assert.Throws<ArgumentException>(() => new InstalledPlatformCatalogue(tenant, operationId));

    [Fact]
    public async Task T615_views_eng_18_ADR0214_platform_package_ck_1_to_ck_14_installed_definitions_and_receipt_items()
    {
        var manifest = PlatformPackageSeed.Manifest;
        var catalogue = await Install(manifest);
        var definitions = manifest.Items.Where(item => !Enumerable.Range(1, 14).Any(n => item.Id == $"platform-package-ck-{n}"));
        var expectedIds = definitions.Select(item =>
        {
            using var json = JsonDocument.Parse(item.Content.Payload);
            return item.Id == PlatformPackageSeed.ReleasedNavigationIdentity
                ? ReleasedNavigationDefinitionJson.Deserialize(item.Content.Payload.Span).Identity
                : json.RootElement.GetProperty("definitionKey").GetString()!;
        }).Order(StringComparer.Ordinal).ToArray();
        var tuples = catalogue.SnapshotDefinitions();
        Assert.Equal(expectedIds, tuples.Select(tuple => tuple.Id).Order(StringComparer.Ordinal));
        Assert.DoesNotContain(tuples, tuple => Enumerable.Range(1, 14).Any(n => tuple.Id == $"platform-package-ck-{n}"));
        var artifact = PublishedArtifact.FromExport(PlatformPackageExporter.Export(manifest));
        var (receipt, refusal) = InstallReceiptDocument.Parse(await InstallReceiptWriter.WriteAsync(artifact, catalogue));
        Assert.Null(refusal);
        Assert.NotNull(receipt);
        Assert.Equal(manifest.Items.Count, receipt.Records.Count);
        foreach (var item in manifest.Items)
            Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(item.Content.Payload.Span)), Assert.Single(receipt.Records, record => record.Id == item.Id).Digest);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("UnknownKind")]
    [InlineData("Records")]
    [InlineData("16")]
    public async Task T615_views_eng_18_ADR0213_decision5_acceptance3_kills_enum_name_and_ordinal_fallback_and_unknown_drop(string? kind)
    {
        var catalogue = await Install(Modify("platform.role.administrator", root => root["contentKind"] = kind));
        Assert.Equal("catalogue-snapshot-unknown-kind", Assert.Throws<InvalidOperationException>(() => catalogue.SnapshotId()).Message);
    }

    [Theory]
    [InlineData("contentKind")]
    [InlineData("definitionKey")]
    public async Task T615_views_eng_18_structural_id_cannot_silently_discard_a_definition(string property)
    {
        var forged = Modify("platform-package-ck-5", root =>
        {
            root.Clear(); root[property] = property == "contentKind" ? "FormDefinition" : "forged";
        });
        var catalogue = await Install(forged);
        Assert.Equal("catalogue-snapshot-structural-id-definition", Assert.Throws<InvalidOperationException>(() => catalogue.SnapshotId()).Message);
    }

    [Fact]
    public async Task T615_views_eng_18_navigation_published_version_is_independent_of_package_revision()
    {
        var versionField = typeof(PlatformPackageSeed).GetField("ReleasedNavigationVersion", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
        Assert.NotNull(versionField);
        Assert.Equal("2.1.0", versionField.GetRawConstantValue());
        // The seed inputs are compile-time constants: test their dependency in source as well as
        // the installed tuple, because equal constants compile to indistinguishable IL.
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        string? seedSource = null;
        while (directory is not null && seedSource is null)
        {
            var candidate = Path.Combine(directory.FullName, "projections", "dotnet", "blocks", "hlp.blocks.builder-definitions", "PlatformPackageSeed.cs");
            if (File.Exists(candidate)) seedSource = File.ReadAllText(candidate);
            directory = directory.Parent;
        }
        Assert.NotNull(seedSource);
        Assert.Contains("new(ReleasedNavigationIdentity, ReleasedNavigationVersion, Workshop,", seedSource, StringComparison.Ordinal);
        var seed = PlatformPackageSeed.Manifest;
        // The perturbed revision is an input, derived as the next major after the seed's own so the two can never
        // coincide; a revision equal to the seed's would install the seed twice and prove nothing.
        var revision = $"{int.Parse(seed.Revision.Split('.')[0], System.Globalization.CultureInfo.InvariantCulture) + 1}.0.0";
        Assert.NotEqual(seed.Revision, revision);
        var items = seed.Items.Select(item =>
        {
            if (item.Id is not ("platform-package-ck-1" or "platform-package-ck-14")) return item;
            var json = JsonNode.Parse(item.Content.Payload.Span)!.AsObject();
            if (item.Id == "platform-package-ck-1") json["version"] = revision;
            else json["creationGate"] = PlatformCreationGateCompatibility.SeedSpelling(revision);
            return new PlatformPackageItem(item.Id, item.Stage, item.Dependencies, PlatformPackageContent.PresentJson(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(json)));
        });
        var bumped = new PlatformPackageManifest(seed.SchemaVersion, seed.PackageKey, revision, items) { CapabilityRequirements = seed.CapabilityRequirements };
        var first = await Install(seed);
        var second = await Install(bumped);
        // The perturbation took effect: the two installs carry different package records.
        var firstPackage = Assert.Single((await first.ReadInstalledStateAsync()).Packages);
        var secondPackage = Assert.Single((await second.ReadInstalledStateAsync()).Packages);
        Assert.NotEqual(firstPackage.Version, secondPackage.Version);
        Assert.NotEqual(firstPackage.Digest, secondPackage.Digest);
        Assert.Equal("2.1.0", Assert.Single(first.SnapshotDefinitions(), tuple => tuple.Id == PlatformPackageSeed.ReleasedNavigationIdentity).Version);
        Assert.Equal("2.1.0", Assert.Single(second.SnapshotDefinitions(), tuple => tuple.Id == PlatformPackageSeed.ReleasedNavigationIdentity).Version);
        Assert.Equal(first.SnapshotId(), second.SnapshotId());
        var navigation = Modify(PlatformPackageSeed.ReleasedNavigationIdentity, root => root["workspace"] = "platform.workspace.changed");
        Assert.NotEqual(first.SnapshotId(), (await Install(navigation)).SnapshotId());
    }

    [Fact]
    public async Task T615_views_eng_18_ADR0214_decision4_acceptance5_repackaging_does_not_move_closure()
    {
        var first = await Install(PlatformPackageSeed.Manifest);
        var second = await Install(Modify("platform-package-ck-1", root => { root["id"] = "other.package"; root["version"] = "9.9.9"; }, "other.package", "9.9.9"));
        Assert.NotEqual((await first.ReadInstalledStateAsync()).Packages[0].Digest, (await second.ReadInstalledStateAsync()).Packages[0].Digest);
        Assert.Equal(first.SnapshotId(), second.SnapshotId());
    }

    [Theory]
    [InlineData("platform-package-ck-5")]
    [InlineData("platform-package-ck-6")]
    public async Task T615_views_eng_18_ADR0214_decision1_acceptance4_structural_payload_does_not_move_closure(string id)
    {
        var original = PlatformPackageSeed.Manifest;
        var repackaged = Modify(id, root => root["packagingOnly"] = "changed");
        var first = await Install(original);
        var changed = await Install(repackaged);
        var firstArtifact = PublishedArtifact.FromExport(PlatformPackageExporter.Export(original));
        var changedArtifact = PublishedArtifact.FromExport(PlatformPackageExporter.Export(repackaged));
        var (firstReceipt, firstRefusal) = InstallReceiptDocument.Parse(await InstallReceiptWriter.WriteAsync(firstArtifact, first));
        var (changedReceipt, changedRefusal) = InstallReceiptDocument.Parse(await InstallReceiptWriter.WriteAsync(changedArtifact, changed));
        Assert.Null(firstRefusal);
        Assert.Null(changedRefusal);
        Assert.NotNull(firstReceipt);
        Assert.NotNull(changedReceipt);
        Assert.NotEqual(firstReceipt.Artifact.Digest, changedReceipt.Artifact.Digest);
        Assert.Equal(first.SnapshotId(), changed.SnapshotId());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task T615_views_eng_18_ADR0214_Q66_Q67_acceptance1_changed_body_or_reference_moves_version_and_closure(bool reference)
    {
        var first = await Install(PlatformPackageSeed.Manifest);
        var changed = await Install(Modify("platform.workshop", root =>
        {
            var body = root["body"]!.AsObject();
            if (reference) body["seedWorkspaces"]![0]!["workspaceItem"] = "different-reference";
            else body["newProperty"] = "changed";
        }));
        var original = Assert.Single(first.SnapshotDefinitions(), tuple => tuple.Id == "platform.workshop");
        var updated = Assert.Single(changed.SnapshotDefinitions(), tuple => tuple.Id == "platform.workshop");
        Assert.NotEqual(original.Version, updated.Version);
        Assert.NotEqual(first.SnapshotId(), changed.SnapshotId());
    }
}
