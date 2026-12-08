using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;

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

    [Fact(DisplayName = "T-1187 store fence: reads and retirements are not writes, and a store implementation is not a caller")]
    public void ReadsRetirementsAndTheStoreItselfAreOutsideTheFence()
    {
        Assert.Empty(WritingCalls(WithNested(typeof(ReadingCaller)).Concat(WithNested(typeof(ForwardingStore)))));
    }

    private static Type[] ProductionTypes() => Directory.EnumerateFiles(AppContext.BaseDirectory, "Harborline.*.dll")
        .Where(file => !Path.GetFileNameWithoutExtension(file).EndsWith(".Tests", StringComparison.Ordinal))
        .Select(Assembly.LoadFrom)
        .SelectMany(assembly => assembly.GetTypes())
        .ToArray();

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
            // The store's own implementation is the thing being written, not a caller of it.
            if (owner.IsClass && contract.IsAssignableFrom(owner)) continue;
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

    // The member of the store contract that a call reaches, whether it names the interface member or a class's
    // implementation of it (the interface map covers explicit implementations).
    private static string? WritingMember(Type contract, MethodBase target)
    {
        if (target is not MethodInfo method || method.DeclaringType is not { } declaring) return null;
        if (declaring == contract) return WritingMembers.Contains(method.Name) ? method.Name : null;
        if (!declaring.IsClass || !contract.IsAssignableFrom(declaring)) return null;
        var map = declaring.GetInterfaceMap(contract);
        var index = Array.FindIndex(map.TargetMethods, implementation => implementation.MetadataToken == method.MetadataToken
            && implementation.Module == method.Module);
        return index >= 0 && WritingMembers.Contains(map.InterfaceMethods[index].Name) ? map.InterfaceMethods[index].Name : null;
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
}
