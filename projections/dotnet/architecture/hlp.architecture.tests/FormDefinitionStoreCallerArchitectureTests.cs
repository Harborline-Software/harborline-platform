using System.Linq.Expressions;
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;
using System.Xml.Linq;

using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms;
using Harborline.Foundation.Forms.Models;

using Xunit;

namespace Harborline.Architecture.Tests;

/// <summary>
/// T-1187/forms-store-written-only-through-the-publisher. ADR-0071 decision 3 makes direct store publication outside the
/// definition-write pipeline a named defect class, and DES-0029 §7 asks for an architecture test that forbids such a caller.
/// Forms keeps its own store (T-620), so the fence is on who calls it: no production assembly calls a content-writing
/// member of <see cref="IFormDefinitionStore"/> except the Forms authoring publisher. The member names and the allowed
/// caller are the slice record's literals, not read from the code under test.
/// <para>
/// The scan reads IL: a call, a method group (ldftn) and an expression tree (ldtoken) are seen. A member named by a string
/// (reflection's GetMethod and Invoke) or reached through <c>dynamic</c> carries no token for the member in the caller's IL,
/// so it is out of reach of this test.
/// </para>
/// </summary>
public sealed class FormDefinitionStoreCallerArchitectureTests
{
    // The seven members that store or publish a definition's content. DeprecateAsync and WithdrawAsync retire content and
    // admit none, so they stay outside the fence.
    private static readonly HashSet<string> WritingMembers = new(StringComparer.Ordinal)
    {
        "RegisterAsync",
        "RegisterAndPublishAsync",
        "CreateAsync",
        "PublishAsync",
        "SaveNextAsync",
        "RestoreAsDraftAsync",
        "RestorePackProjectionAsync",
    };

    // The publisher alone. A caller that needs to write a form definition goes through it, so it passes the same validate
    // step; a new entry here is a new way round that step and needs the ruling that admits it.
    private static readonly HashSet<string> AllowedCallers = new(StringComparer.Ordinal)
    {
        "Harborline.Foundation.Forms.Engine.Authoring.FormDefinitionAuthoringPublisher",
    };

    // The store implementation itself, as DefinitionStoreOwnershipArchitectureTests.Retained names it. Its own members are the
    // thing being written, not callers of it. Any other store, a wrapping or abstract one included, is a caller like any other.
    private static readonly HashSet<string> ExemptStores = new(StringComparer.Ordinal)
    {
        "Harborline.Foundation.Forms.InMemoryFormDefinitionStore",
    };

    private const string FormsProject = "projections/dotnet/foundation/hlp.foundation.forms/Harborline.Foundation.Forms.csproj";

    private static readonly Dictionary<short, OpCode> OpCodesByValue = typeof(OpCodes)
        .GetFields(BindingFlags.Public | BindingFlags.Static)
        .Select(field => (OpCode)field.GetValue(null)!)
        .ToDictionary(code => code.Value);

    [Fact(DisplayName = "T-1187 store fence: no production type outside the Forms authoring publisher writes the Forms definition store")]
    public void OnlyThePublisherWritesTheFormsDefinitionStore()
    {
        var types = ProductionTypes();
        var calls = WritingCalls(types);

        var violations = calls
            .Where(call => !AllowedCallers.Contains(call.Caller))
            .Select(call => $"{call.Caller}.{call.Method} calls IFormDefinitionStore.{call.Member}")
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.Ordinal)
            .ToArray();
        Assert.True(violations.Length == 0,
            "Only the Forms authoring publisher may write the Forms definition store (ADR-0071 decision 3); route these through "
            + "IFormDefinitionAuthoringPublisher: " + string.Join("; ", violations));

        // The scan is not vacuous: it sees the publisher's own writes, through its async state machines and method groups.
        var observed = calls.Select(call => call.Caller).ToHashSet(StringComparer.Ordinal);
        foreach (var allowed in AllowedCallers)
            Assert.True(observed.Contains(allowed), $"Stale allowed caller, or the scan no longer sees its writes: {allowed}.");

        // Nor is the exemption: each exempt store is a scanned production type that still implements the store contract.
        var stores = types.Where(type => typeof(IFormDefinitionStore).IsAssignableFrom(type))
            .Select(type => type.FullName!)
            .ToHashSet(StringComparer.Ordinal);
        foreach (var exempt in ExemptStores)
            Assert.True(stores.Contains(exempt), $"Stale exempt store, or the scan no longer loads it: {exempt}.");
    }

    [Fact(DisplayName = "T-1187 store fence: a direct store write is found and named, through an async method, a lambda and a method group")]
    public void FenceNamesADirectWriterWhereverTheCallSits()
    {
        var calls = WritingCalls(WithNested(typeof(DirectStoreWriter)));
        var caller = typeof(DirectStoreWriter).FullName!;

        Assert.Equal(
            [
                (caller, "PublishLaterAsync", "PublishAsync"),
                (caller, "RegisterAsync", "RegisterAndPublishAsync"),
                (caller, "SaveThrough", "SaveNextAsync"),
                (caller, "WriteConcrete", "CreateAsync"),
            ],
            calls.Select(call => (call.Caller, call.Method, call.Member)).Distinct().Order().ToArray());
        Assert.DoesNotContain(caller, AllowedCallers);
    }

    [Fact(DisplayName = "T-1187 store fence: a wrapping store, an abstract store's helper, a struct store, a re-declared interface member and an expression tree are each found and named")]
    public void FenceNamesWritesThroughEveryStoreShape()
    {
        var types = new[]
        {
            typeof(ForwardingStore), typeof(AbstractStore), typeof(StructStoreCaller), typeof(DerivedStoreCaller),
            typeof(IDerivedStoreWithDefault), typeof(ExpressionTreeWriter),
        };
        var calls = WritingCalls(types.SelectMany(WithNested));

        string Name(Type type) => type.FullName!;
        Assert.Equal(
            [
                (Name(typeof(AbstractStore)), "SeedThrough", "CreateAsync"),
                (Name(typeof(DerivedStoreCaller)), "Write", "CreateAsync"),
                (Name(typeof(DerivedStoreCaller)), "Write", "PublishAsync"),
                (Name(typeof(ExpressionTreeWriter)), "Describe", "RegisterAndPublishAsync"),
                (Name(typeof(ForwardingStore)), "CreateAsync", "CreateAsync"),
                (Name(typeof(ForwardingStore)), "PublishAsync", "PublishAsync"),
                (Name(typeof(ForwardingStore)), "RegisterAndPublishAsync", "RegisterAndPublishAsync"),
                (Name(typeof(ForwardingStore)), "RegisterAsync", "RegisterAsync"),
                (Name(typeof(ForwardingStore)), "RestorePackProjectionAsync", "RestorePackProjectionAsync"),
                (Name(typeof(IDerivedStoreWithDefault)), "CreateAsync", "RegisterAsync"),
                (Name(typeof(StructStoreCaller)), "Write", "SaveNextAsync"),
            ],
            calls.Select(call => (call.Caller, call.Method, call.Member)).Distinct().Order().ToArray());
    }

    [Fact(DisplayName = "T-1187 store fence: reads and retirements are not writes")]
    public void ReadsAndRetirementsAreOutsideTheFence()
    {
        Assert.Empty(WritingCalls(WithNested(typeof(ReadingCaller))));
    }

    // Every kernel, foundation and blocks assembly (the tier loader fails if one is not loaded), and every production
    // project anywhere in the repository that reaches Forms through a project reference, whatever its name or folder. A
    // project that could call the store but is not loaded here fails the test rather than going unscanned.
    private static Type[] ProductionTypes()
    {
        var assemblies = TierDirectionArchitectureTests.LoadTierAssemblies().Values
            .SelectMany(tier => tier.Values)
            .ToDictionary(assembly => assembly.GetName().Name!, StringComparer.Ordinal);
        foreach (var (project, assemblyName) in ProjectsReachingForms())
        {
            if (assemblies.ContainsKey(assemblyName)) continue;
            var assemblyPath = Path.Combine(AppContext.BaseDirectory, assemblyName + ".dll");
            Assert.True(File.Exists(assemblyPath),
                $"store fence could not load {assemblyName} from {assemblyPath}; production project {project} reaches Forms, "
                + "so register it in Harborline.Architecture.Tests.csproj");
            assemblies.Add(assemblyName, Assembly.LoadFrom(assemblyPath));
        }

        return assemblies.Values.SelectMany(assembly => assembly.GetTypes()).ToArray();
    }

    private static List<(string Project, string AssemblyName)> ProjectsReachingForms()
    {
        var root = TierDirectionArchitectureTests.RepositoryRoot();
        var forms = Path.GetFullPath(Path.Combine(root, FormsProject));
        Assert.True(File.Exists(forms), $"store fence could not find the Forms project at {forms}");

        var references = new Dictionary<string, string[]>(StringComparer.Ordinal);
        var names = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var project in ProjectFiles(root))
        {
            var document = XDocument.Load(project);
            references[project] = document.Descendants("ProjectReference")
                .Select(reference => reference.Attribute("Include")?.Value)
                .OfType<string>()
                .Select(include => Path.GetFullPath(Path.Combine(Path.GetDirectoryName(project)!, include.Replace('\\', '/'))))
                .ToArray();
            names[project] = document.Descendants("AssemblyName").Select(element => element.Value.Trim()).LastOrDefault()
                ?? Path.GetFileNameWithoutExtension(project);
        }

        var reaching = new Dictionary<string, bool>(StringComparer.Ordinal);
        bool Reaches(string project, HashSet<string> path)
        {
            if (string.Equals(project, forms, StringComparison.Ordinal)) return true;
            if (reaching.TryGetValue(project, out var known)) return known;
            if (!path.Add(project)) return false;
            var result = references.TryGetValue(project, out var next) && next.Any(reference => Reaches(reference, path));
            path.Remove(project);
            return reaching[project] = result;
        }

        return names.Keys
            .Where(project => !TierDirectionArchitectureTests.IsAuxiliaryProject(project) && Reaches(project, []))
            .Select(project => (Path.GetRelativePath(root, project), names[project]))
            .Order()
            .ToList();
    }

    private static IEnumerable<string> ProjectFiles(string directory)
    {
        foreach (var project in Directory.EnumerateFiles(directory, "*.csproj")) yield return Path.GetFullPath(project);
        foreach (var child in Directory.EnumerateDirectories(directory))
        {
            if (Path.GetFileName(child) is "node_modules" or "bin" or "obj" or ".git" or "StrykerOutput") continue;
            foreach (var project in ProjectFiles(child)) yield return project;
        }
    }

    // A type and the state machines and closures the compiler nests in it, as Assembly.GetTypes lists them.
    private static IEnumerable<Type> WithNested(Type type)
        => type.GetNestedTypes(BindingFlags.Public | BindingFlags.NonPublic).SelectMany(WithNested).Prepend(type);

    private static List<(string Caller, string Method, string Member)> WritingCalls(IEnumerable<Type> types)
    {
        var contract = typeof(IFormDefinitionStore);
        var calls = new List<(string, string, string)>();
        foreach (var type in types)
        {
            var owner = UserType(type);
            if (ExemptStores.Contains(owner.FullName!)) continue;
            foreach (var method in type.GetMethods(Declared).Cast<MethodBase>().Concat(type.GetConstructors(Declared)))
            {
                foreach (var target in CalledMethods(method))
                {
                    if (WritingMember(contract, target) is { } member)
                        calls.Add((owner.FullName!, UserMethodName(type, method), member));
                }
            }
        }

        return calls;
    }

    private const BindingFlags Declared =
        BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;

    // The member of the store contract that a call reaches: the interface member itself, a class's or a struct's
    // implementation of it (the interface map covers explicit implementations), or a member of a type that implements or
    // extends the contract under a writing member's name, such as a derived interface's re-declaration. The last match is
    // by name, so it errs towards naming a call rather than missing one.
    private static string? WritingMember(Type contract, MethodBase target)
    {
        if (target is not MethodInfo method || method.DeclaringType is not { } declaring) return null;
        if (!contract.IsAssignableFrom(declaring)) return null;
        if (declaring == contract) return WritingMembers.Contains(method.Name) ? method.Name : null;
        if (!declaring.IsInterface)
        {
            var map = declaring.GetInterfaceMap(contract);
            var index = Array.FindIndex(map.TargetMethods, implementation => implementation.MetadataToken == method.MetadataToken
                && implementation.Module == method.Module);
            if (index >= 0) return WritingMembers.Contains(map.InterfaceMethods[index].Name) ? map.InterfaceMethods[index].Name : null;
        }

        var name = method.Name.Split('.')[^1];
        return WritingMembers.Contains(name) ? name : null;
    }

    private static IEnumerable<MethodBase> CalledMethods(MethodBase method)
    {
        var il = method.GetMethodBody()?.GetILAsByteArray();
        if (il is null) yield break;
        var typeArguments = method.DeclaringType is { IsGenericType: true } generic ? generic.GetGenericArguments() : null;
        var methodArguments = method.IsGenericMethod ? method.GetGenericArguments() : null;
        var offset = 0;
        while (offset < il.Length)
        {
            short value = il[offset++];
            if (value == 0xFE) value = unchecked((short)(0xFE00 | il[offset++]));
            var code = OpCodesByValue[value];
            if (code.OperandType == OperandType.InlineMethod)
            {
                yield return method.Module.ResolveMethod(BitConverter.ToInt32(il, offset), typeArguments, methodArguments)!;
            }
            else if (code.OperandType == OperandType.InlineTok
                && method.Module.ResolveMember(BitConverter.ToInt32(il, offset), typeArguments, methodArguments) is MethodBase named)
            {
                // ldtoken of a method: an expression tree names the member it will call.
                yield return named;
            }

            offset += code.OperandType switch
            {
                OperandType.InlineNone => 0,
                OperandType.ShortInlineBrTarget or OperandType.ShortInlineI or OperandType.ShortInlineVar => 1,
                OperandType.InlineVar => 2,
                OperandType.InlineI8 or OperandType.InlineR => 8,
                OperandType.InlineSwitch => 4 + 4 * BitConverter.ToInt32(il, offset),
                _ => 4,
            };
        }
    }

    // Async state machines, iterators and lambda closures are nested compiler-generated types; their calls belong to the
    // user type that declared the method.
    private static Type UserType(Type type)
    {
        while (type.DeclaringType is { } declaring && IsCompilerGenerated(type)) type = declaring;
        return type;
    }

    private static string UserMethodName(Type type, MethodBase method)
    {
        if (IsCompilerGenerated(type)) return SourceName(type.Name) ?? SourceName(method.Name) ?? method.Name;
        return SourceName(method.Name) ?? method.Name;
    }

    // "<PublishAsync>d__4", "<Save>b__0_0" and a lambda's state machine "<<Save>b__0>d" carry the source method inside the
    // innermost angle brackets; a closure class "<>c__DisplayClass3_0" carries none.
    private static string? SourceName(string generated)
    {
        var name = generated.TrimStart('<');
        if (name.Length == generated.Length) return null;
        var end = name.IndexOf('>', StringComparison.Ordinal);
        return end > 0 ? name[..end] : null;
    }

    private static bool IsCompilerGenerated(Type type)
        => type.IsDefined(typeof(CompilerGeneratedAttribute), inherit: false) || type.Name is ['<', ..];

    // A canary outside every production assembly: each method writes the store a different way.
    private sealed class DirectStoreWriter(IFormDefinitionStore store, InMemoryFormDefinitionStore concrete)
    {
        public async Task RegisterAsync(FormDefinition definition)
        {
            await Task.Yield();
            await store.RegisterAndPublishAsync(definition);
        }

        public Func<Task> PublishLaterAsync(FormDefinition definition)
            => async () => await store.PublishAsync(definition.Tenant, definition.Id, definition.Version);

        public Func<FormDefinition, CancellationToken, ValueTask<FormDefinition>> SaveThrough() => store.SaveNextAsync;

        public ValueTask<FormDefinition> WriteConcrete(FormDefinition definition) => concrete.CreateAsync(definition);
    }

    private sealed class ReadingCaller(IFormDefinitionStore store)
    {
        public async Task ReadAndRetireAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version)
        {
            await store.GetAsync(tenant, id, version);
            await store.GetCurrentPublishedAsync(tenant, id);
            await store.DeprecateAsync(tenant, id, version);
            await store.WithdrawAsync(tenant, id, version);
            await foreach (var _ in store.ListByTenantAsync(tenant)) { }
        }
    }

    // A store that wraps another is a writer like any other: only the named store implementation is exempt.
    private sealed class ForwardingStore(IFormDefinitionStore inner) : IFormDefinitionStore
    {
        public ValueTask<FormDefinition> GetAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.GetAsync(tenant, id, version, ct);
        public ValueTask<FormDefinition?> GetCurrentPublishedAsync(TenantId tenant, FormDefinitionId id, CancellationToken ct = default) => inner.GetCurrentPublishedAsync(tenant, id, ct);
        public ValueTask<FormDefinition> RegisterAsync(FormDefinition schema, CancellationToken ct = default) => inner.RegisterAsync(schema, ct);
        public ValueTask<FormDefinition> RegisterAndPublishAsync(FormDefinition schema, CancellationToken ct = default) => inner.RegisterAndPublishAsync(schema, ct);
        public ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default) => inner.CreateAsync(schema, ct);
        public ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.PublishAsync(tenant, id, version, ct);
        public ValueTask<FormDefinition> DeprecateAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.DeprecateAsync(tenant, id, version, ct);
        public ValueTask<FormDefinition> WithdrawAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.WithdrawAsync(tenant, id, version, ct);
        public ValueTask<FormDefinition> RestorePackProjectionAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => inner.RestorePackProjectionAsync(tenant, id, version, ct);
        public IAsyncEnumerable<FormDefinition> ListByTenantAsync(TenantId tenant, CancellationToken ct = default) => inner.ListByTenantAsync(tenant, ct);
        public IAsyncEnumerable<FormDefinition> ListCurrentPublishedByTenantAsync(TenantId tenant, CancellationToken ct = default) => inner.ListCurrentPublishedByTenantAsync(tenant, ct);
    }

    // An abstract store whose static helper writes another store.
    private abstract class AbstractStore : IFormDefinitionStore
    {
        public static ValueTask<FormDefinition> SeedThrough(IFormDefinitionStore other, FormDefinition definition) => other.CreateAsync(definition);
        public abstract ValueTask<FormDefinition> GetAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition?> GetCurrentPublishedAsync(TenantId tenant, FormDefinitionId id, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> RegisterAsync(FormDefinition schema, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> RegisterAndPublishAsync(FormDefinition schema, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> DeprecateAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> WithdrawAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
        public abstract ValueTask<FormDefinition> RestorePackProjectionAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
        public abstract IAsyncEnumerable<FormDefinition> ListByTenantAsync(TenantId tenant, CancellationToken ct = default);
        public abstract IAsyncEnumerable<FormDefinition> ListCurrentPublishedByTenantAsync(TenantId tenant, CancellationToken ct = default);
    }

    // A struct store, called on the struct itself rather than through the interface.
    private struct StructStore : IFormDefinitionStore
    {
        public readonly ValueTask<FormDefinition> GetAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition?> GetCurrentPublishedAsync(TenantId tenant, FormDefinitionId id, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> RegisterAsync(FormDefinition schema, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> RegisterAndPublishAsync(FormDefinition schema, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> SaveNextAsync(FormDefinition definition, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> DeprecateAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> WithdrawAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public readonly ValueTask<FormDefinition> RestorePackProjectionAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public readonly IAsyncEnumerable<FormDefinition> ListByTenantAsync(TenantId tenant, CancellationToken ct = default) => null!;
        public readonly IAsyncEnumerable<FormDefinition> ListCurrentPublishedByTenantAsync(TenantId tenant, CancellationToken ct = default) => null!;
    }

    private sealed class StructStoreCaller
    {
        public static ValueTask<FormDefinition> Write(StructStore store, FormDefinition definition) => store.SaveNextAsync(definition);
    }

    // A derived interface that re-declares writing members, one of them with a default body that writes.
    private interface IDerivedStore : IFormDefinitionStore
    {
        new ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default);
    }

    private interface IDerivedStoreWithDefault : IFormDefinitionStore
    {
        new ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default) => RegisterAsync(schema, ct);
    }

    private sealed class DerivedStoreCaller
    {
        public static async Task Write(IDerivedStore derived, IDerivedStoreWithDefault withDefault, FormDefinition definition)
        {
            await derived.PublishAsync(definition.Tenant, definition.Id, definition.Version);
            await withDefault.CreateAsync(definition);
        }
    }

    // An expression tree names the member with ldtoken rather than calling it.
    private sealed class ExpressionTreeWriter
    {
        public static Expression<Func<IFormDefinitionStore, ValueTask<FormDefinition>>> Describe(FormDefinition definition)
            => store => store.RegisterAndPublishAsync(definition, default);
    }
}
