using System.Security.Cryptography;
using System.Text.Json;
using Harborline.Contracts.CatalogueSnapshot;
using Harborline.Foundation.Definitions;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>
/// The catalogue a replay installed, seen as an installed node. It keeps the items the replay
/// committed. Installed artifact and record digests are recomputed from stored items; the activation
/// receipt and its closure digest are retained from the committing apply.
/// </summary>
public sealed class InstalledPlatformCatalogue : IPlatformPackageReplayTarget, IInstalledNode
{
    private readonly Func<string, bool> gate;
    private readonly List<PlatformPackageItem> stored = [];
    private IReadOnlyList<string> capabilityRequirements = [];
    private string witness = string.Empty;
    private readonly object applyLock = new();
    private readonly string? tenant;
    private readonly string? operationId;
    private ActivationReceipt? activation;

    /// <summary>
    /// Creates a catalogue whose authorization answers come from this node's gate. A host with a real
    /// gate supplies it; the parameterless form answers from the installed grants, which is the only
    /// authority a clean node has.
    /// </summary>
    public InstalledPlatformCatalogue(Func<string, bool> nodeGate)
    {
        ArgumentNullException.ThrowIfNull(nodeGate);
        gate = nodeGate;
    }

    /// <summary>Creates a catalogue that answers authorization from its own installed grants.</summary>
    public InstalledPlatformCatalogue() => gate = capability => GrantedRoles().Overlaps(OfferedRoles(capability));

    /// <summary>Creates a catalogue for an install with a caller-supplied tenant and operation identity.</summary>
    public InstalledPlatformCatalogue(string tenant, string operationId) : this()
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenant);
        ArgumentException.ThrowIfNullOrWhiteSpace(operationId);
        _ = ActivationReceiptDocument.Export(new ActivationReceipt("install", tenant, operationId, new string('0', 64)));
        this.tenant = tenant;
        this.operationId = operationId;
    }

    /// <summary>The node's witness for the install that wrote this catalogue; empty until one has.</summary>
    public string Witness => witness;

    /// <summary>Returns the activated definition tuples held by the installed platform catalogue.</summary>
    public IReadOnlyList<CatalogueSnapshotTuple> SnapshotDefinitions() => SnapshotDefinitions(stored);

    private static IReadOnlyList<CatalogueSnapshotTuple> SnapshotDefinitions(IReadOnlyList<PlatformPackageItem> items)
    {
        if (items.Count == 0) throw new InvalidOperationException("install-receipt-node-not-installed");
        var kinds = PackContentKindRegistry.Kinds.Select(kind => kind.Name).ToHashSet(StringComparer.Ordinal);
        var tuples = new List<CatalogueSnapshotTuple>();
        foreach (var item in items)
        {
            using var payload = JsonDocument.Parse(item.Content.Payload);
            var root = payload.RootElement;
            if (Enumerable.Range(1, 14).Any(number => item.Id == $"platform-package-ck-{number}"))
            {
                if (root.ValueKind == JsonValueKind.Object && (root.TryGetProperty("contentKind", out _) || root.TryGetProperty("definitionKey", out _)))
                    throw new InvalidOperationException("catalogue-snapshot-structural-id-definition");
                continue;
            }
            if (item.Id == PlatformPackageSeed.ReleasedNavigationIdentity)
            {
                var navigation = ReleasedNavigationDefinitionJson.Deserialize(item.Content.Payload.Span);
                tuples.Add(CatalogueSnapshotEncoding.Definition(PackContentKindRegistry.Kind("ReleasedNavigationDefinition").Name, navigation.Identity, root, navigation.Version));
                continue;
            }
            if (!root.TryGetProperty("contentKind", out var kindElement) || kindElement.ValueKind != JsonValueKind.String ||
                kindElement.GetString() is not { } kind || !kinds.Contains(kind))
                throw new InvalidOperationException("catalogue-snapshot-unknown-kind");
            if (!root.TryGetProperty("definitionKey", out var keyElement) || keyElement.ValueKind != JsonValueKind.String ||
                keyElement.GetString() is not { Length: > 0 } key || !root.TryGetProperty("body", out var body))
                throw new InvalidOperationException("catalogue-snapshot-invalid-definition");
            tuples.Add(CatalogueSnapshotEncoding.Definition(kind, key, body));
        }
        return tuples;
    }

    /// <summary>Returns the closure id of the installed platform definitions.</summary>
    public string SnapshotId() => CatalogueSnapshotEncoding.Digest(SnapshotDefinitions(), PackContentKindRegistry.Kinds.Select(kind => kind.Name).ToHashSet(StringComparer.Ordinal));

    /// <inheritdoc />
    public ValueTask<bool> TryApplyToEmptyAsync(IReadOnlyList<PlatformPackageItem> items, CancellationToken cancellationToken = default)
        => TryApplyCore(items, [], cancellationToken);

    private ValueTask<bool> TryApplyCore(IReadOnlyList<PlatformPackageItem> items, IReadOnlyList<string> requirements, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(items);
        cancellationToken.ThrowIfCancellationRequested();
        lock (applyLock)
        {
            if (stored.Count != 0) return ValueTask.FromResult(false);
            ActivationReceipt? next = null;
            if (tenant is not null && operationId is not null)
            {
                var kinds = PackContentKindRegistry.Kinds.Select(kind => kind.Name).ToHashSet(StringComparer.Ordinal);
                var digest = CatalogueSnapshotEncoding.Digest(SnapshotDefinitions(items), kinds);
                next = new ActivationReceipt("install", tenant, operationId, digest);
            }
            var nextWitness = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
            stored.AddRange(items);
            witness = nextWitness;
            activation = next;
            capabilityRequirements = requirements;
            return ValueTask.FromResult(true);
        }
    }

    /// <inheritdoc />
    public ValueTask<bool> TryApplyToEmptyAsync(PlatformPackageManifest manifest, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        return TryApplyCore(manifest.Items, manifest.CapabilityRequirements, cancellationToken);
    }

    /// <inheritdoc />
    public ValueTask<InstalledState> ReadInstalledStateAsync(CancellationToken cancellationToken = default)
    {
        lock (applyLock)
        {
            if (stored.Count == 0) throw new InvalidOperationException("install-receipt-node-not-installed");
            using var record = Read("platform-package-ck-1");
            var key = record.RootElement.GetProperty("id").GetString()!;
            var version = record.RootElement.GetProperty("version").GetString()!;
            // Re-exported from the stored items and requirements. The published digest is never remembered,
            // so a stored value that differs from the published one moves this value and the checker refuses.
            var digest = PublishedArtifact
                .FromExport(PlatformPackageExporter.Export(new PlatformPackageManifest(1, key, version, stored) { CapabilityRequirements = capabilityRequirements }))
                .Digest;

            return ValueTask.FromResult(new InstalledState(
                [new InstalledPackage(key, version, digest, witness)],
                [.. Capabilities().Select(name => new DeclaredCapability(name, GrantedRoles().Overlaps(OfferedRoles(name))))],
                [.. Members("platform-package-ck-3")],
                [.. Members("platform-package-ck-4")],
                [.. stored.Select(item => new InstalledRecord(
                    item.Id, Convert.ToHexStringLower(SHA256.HashData(item.Content.Payload.Span))))]) { Activation = activation });
        }
    }

    /// <inheritdoc />
    public ValueTask<bool> AuthorizeAsync(string capability, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(capability);
        return ValueTask.FromResult(gate(capability));
    }

    private JsonDocument Read(string itemId)
    {
        var item = stored.FirstOrDefault(candidate => candidate.Id == itemId)
            ?? throw new InvalidOperationException($"install-receipt-item-not-installed:{itemId}");
        return JsonDocument.Parse(item.Content.Payload);
    }

    private string[] Capabilities()
    {
        using var access = Read("platform-package-ck-10");
        return [.. access.RootElement.GetProperty("capabilities").EnumerateArray().Select(name => name.GetString()!)];
    }

    private HashSet<string> OfferedRoles(string capability)
    {
        using var access = Read("platform-package-ck-10");
        return [.. access.RootElement.GetProperty("bindings").EnumerateArray()
            .Select(binding => DefinitionBody(binding.GetString()!))
            .Where(binding => binding.GetProperty("operation").GetString() == capability)
            .SelectMany(binding => binding.GetProperty("offeredRoles").EnumerateArray().Select(role => role.GetString()!))];
    }

    private HashSet<string> GrantedRoles()
    {
        using var access = Read("platform-package-ck-9");
        var roles = access.RootElement.GetProperty("roles").EnumerateArray()
            .Select(role => $"sys.platform-roles/{DefinitionBody(role.GetString()!).GetProperty("role").GetString()}")
            .ToHashSet(StringComparer.Ordinal);
        return [.. access.RootElement.GetProperty("grants").EnumerateArray()
            .Select(grant => grant.TryGetProperty("role", out var role) ? role.GetString() : null)
            .OfType<string>().Where(roles.Contains)];
    }

    private JsonElement DefinitionBody(string itemId)
    {
        using var item = Read(itemId);
        return item.RootElement.GetProperty("body").Clone();
    }

    private string[] Members(string itemId)
    {
        using var item = Read(itemId);
        return [.. item.RootElement.GetProperty("members").EnumerateArray().Select(member => member.GetProperty("id").GetString()!)];
    }
}
