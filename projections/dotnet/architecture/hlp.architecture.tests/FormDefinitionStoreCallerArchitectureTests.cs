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
/// member of <see cref="IFormDefinitionStore"/>, or the store's unchecked seed seam, except the Forms authoring publisher.
/// The member names, the seam and the allowed caller are the slice record's literals, not read from the code under test.
/// <para>
/// The scan reads IL: a call, a method group (ldftn), an expression tree (ldtoken) and an UnsafeAccessor extern are seen,
/// including a call to a base-class method that a store takes as its implementation. A member named by a string
/// (reflection's GetMethod and Invoke) or reached through <c>dynamic</c> carries no token for the member in the caller's IL,
/// so it is out of reach of this test. Which assemblies are scanned is read from the project files; ScanProjects lists what
/// that read fails closed on and what it cannot see.
/// </para>
/// <para>
/// The read follows one rule: any item or property that bears on reference discovery or test classification, and that the
/// scan does not positively understand, is refused by file and reason, never guessed. MSBuild is not evaluated beyond that.
/// MSBuild element, attribute, item, metadata and property names are read without regard to case, as MSBuild reads them.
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

    // Write seams on the exempt store that sit outside the contract and store content without the authoring checks. Only the
    // store itself and Forms' own test project may call one; the test project is not scanned.
    private static readonly HashSet<(string Type, string Member)> WriteSeams =
    [
        ("Harborline.Foundation.Forms.InMemoryFormDefinitionStore", "SeedLegacyRevisionForTesting"),
    ];

    private const string FormsProject = "projections/dotnet/foundation/hlp.foundation.forms/Harborline.Foundation.Forms.csproj";

    // The project whose build output the fence loads: a production project is scanned only when this project references it.
    private const string LoaderProject = "projections/dotnet/architecture/hlp.architecture.tests/Harborline.Architecture.Tests.csproj";

    // Projects that reach Forms but are test hosts, not shipped code: each runs only under a test or a package-fixture check.
    // A new entry here takes a project out of the scan and needs the same scrutiny as a new allowed caller.
    private static readonly Dictionary<string, string> TestHosts = new(StringComparer.Ordinal)
    {
        ["projections/dotnet/foundation/hlp.foundation.forms-engine.restart-probe/Harborline.Foundation.Forms.Engine.RestartProbe.csproj"] =
            "child process that FormAcceptedCommandRestartTests starts and kills",
        ["tests/package-consumers/dynamic-forms-nuget/Consumer.csproj"] = "packed-package fixture run by tooling/verify-package-fixtures.mjs",
        ["tests/package-consumers/forms-engine-nuget/Consumer.csproj"] = "packed-package fixture run by tooling/verify-package-fixtures.mjs",
        ["tests/package-consumers/inspection-review-nuget/Consumer.csproj"] = "packed-package fixture run by tooling/verify-package-fixtures.mjs",
        ["tests/package-consumers/nuget/Consumer.csproj"] = "packed-package fixture run by tooling/verify-package-fixtures.mjs",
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
            .Select(call => $"{call.Caller}.{call.Method} calls {(WritingMembers.Contains(call.Member) ? "IFormDefinitionStore." : "")}{call.Member}")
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

        // Each fenced member name is still a member of the store contract, so a misspelt name cannot pass unnoticed.
        foreach (var member in WritingMembers)
            Assert.True(typeof(IFormDefinitionStore).GetMethods().Any(method => method.Name == member),
                $"Stale writing member, not a member of IFormDefinitionStore: {member}.");

        // And each fenced seam is still a method on a scanned type, so the name the fence matches is the seam's name.
        foreach (var (owner, member) in WriteSeams)
            Assert.True(types.Any(type => type.FullName == owner && type.GetMethod(member, Declared) is not null),
                $"Stale write seam, or the scan no longer loads it: {owner}.{member}.");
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
                (caller, "RestoreDraft", "RestoreAsDraftAsync"),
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

    [Fact(DisplayName = "T-1187 store fence: a write through a base-class method that a derived store uses as its implementation is found and named")]
    public void FenceNamesAWriteThroughAnInheritedImplementation()
    {
        var types = new[] { typeof(StoreBase), typeof(InheritingStore), typeof(InheritedStoreCaller) };
        var calls = WritingCalls(types.SelectMany(WithNested));

        var caller = typeof(InheritedStoreCaller).FullName!;
        Assert.Equal(
            [(caller, "Write", "CreateAsync"), (caller, "WriteThroughBase", "CreateAsync")],
            calls.Select(call => (call.Caller, call.Method, call.Member)).Distinct().Order().ToArray());
    }

    [Fact(DisplayName = "T-1187 store fence: a caller of the store's unchecked seed seam, or of a store member through UnsafeAccessor, is found and named")]
    public void FenceNamesACallerOfTheStoresWriteSeam()
    {
        var calls = WritingCalls(WithNested(typeof(SeamCaller)));

        var caller = typeof(SeamCaller).FullName!;
        Assert.Equal(
            [
                (caller, "Create", "CreateAsync"),
                (caller, "CreateOnUnresolvedType", "CreateAsync"),
                (caller, "Seed", "InMemoryFormDefinitionStore.SeedLegacyRevisionForTesting"),
                (caller, "SeedByTypeName", "InMemoryFormDefinitionStore.SeedLegacyRevisionForTesting"),
            ],
            calls.Select(call => (call.Caller, call.Method, call.Member)).Distinct().Order().ToArray());
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery follows package, assembly and project references, classifies test projects by what they are, and fails closed on what it cannot resolve")]
    public void ProjectScanFollowsEveryReferenceKindAndFailsClosed()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Write(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, body);
            }

            void Project(string path, string body) => Write(path, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            const string ReachesForms = "<ItemGroup><ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>";
            const string TestSdk = "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>";

            Project("forms/Acme.Forms.csproj", "<PropertyGroup><AssemblyName>Acme.Forms</AssemblyName></PropertyGroup>");
            Project("lib/Acme.Lib.csproj", "<PropertyGroup><AssemblyName>Acme.Lib</AssemblyName><PackageId>Acme.Lib.Package</PackageId></PropertyGroup>" + ReachesForms);
            Project("unrelated/Acme.Other.csproj", "<PropertyGroup><AssemblyName>Acme.Other</AssemblyName></PropertyGroup>");
            Project("package/Acme.Package.csproj", "<ItemGroup><PackageReference Include=\"Acme.Lib.Package\" /></ItemGroup>");
            Project("dll/Acme.Dll.csproj", "<ItemGroup><Reference Include=\"Acme.Lib, Version=1.0.0.0, Culture=neutral\" /></ItemGroup>");
            Project("hint/Acme.Hint.csproj", "<ItemGroup><Reference Include=\"Renamed\"><HintPath>../lib/out/Acme.Lib.dll</HintPath></Reference></ItemGroup>");
            Project("expanded/Acme.Expanded.csproj", "<ItemGroup><ProjectReference Include=\"$(FormsRoot)/Acme.Forms.csproj\" /></ItemGroup>");
            Project("imported/Acme.Imported.csproj", "<Import Project=\"refs.props\" /><Import Project=\"$(ExternalRoot)/refs.targets\" />");
            Write("imported/refs.props", "<Project>" + ReachesForms + "</Project>");
            Write("shared/Directory.Build.props", "<Project><ItemGroup><PackageReference Include=\"Acme.Lib.Package\" /></ItemGroup></Project>");
            Project("shared/inner/Acme.Inner.csproj", "");
            Project("unknown/Acme.Unknown.csproj", "<ItemGroup><PackageReference Include=\"Harborline.Unbuilt\" /></ItemGroup>");
            Project("fake.tests/Acme.Fake.Tests.csproj", ReachesForms);
            Project("real/Acme.Real.Tests.csproj", ReachesForms + TestSdk);
            Project("host/Acme.Host.csproj", ReachesForms);
            Project("twin/Acme.Twin.csproj", "<PropertyGroup><AssemblyName>Acme.Lib</AssemblyName></PropertyGroup>" + ReachesForms);
            Project("unregistered/Acme.Unregistered.csproj", ReachesForms);
            Project("loader/Acme.Loader.csproj", TestSdk + "<ItemGroup>"
                + string.Concat(new[] { "lib/Acme.Lib", "package/Acme.Package", "dll/Acme.Dll", "hint/Acme.Hint", "fake.tests/Acme.Fake.Tests", "twin/Acme.Twin" }
                    .Select(project => $"<ProjectReference Include=\"../{project}.csproj\" />"))
                + "</ItemGroup>");

            var hosts = new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["host/Acme.Host.csproj"] = "canary host",
                ["gone/Gone.csproj"] = "a host that no longer exists",
            };
            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", hosts);

            Assert.Equal(
                [
                    ("dll/Acme.Dll.csproj", "Acme.Dll"),
                    ("fake.tests/Acme.Fake.Tests.csproj", "Acme.Fake.Tests"),
                    ("forms/Acme.Forms.csproj", "Acme.Forms"),
                    ("lib/Acme.Lib.csproj", "Acme.Lib"),
                    ("package/Acme.Package.csproj", "Acme.Package"),
                    ("twin/Acme.Twin.csproj", "Acme.Lib"),
                    ("unregistered/Acme.Unregistered.csproj", "Acme.Unregistered"),
                ],
                scan.Production);
            Assert.Equal(
                [
                    "expanded/Acme.Expanded.csproj",
                    "gone/Gone.csproj",
                    "hint/Acme.Hint.csproj",
                    "imported/Acme.Imported.csproj",
                    "imported/refs.props",
                    "lib/Acme.Lib.csproj",
                    "shared/Directory.Build.props",
                    "twin/Acme.Twin.csproj",
                    "unknown/Acme.Unknown.csproj",
                    "unregistered/Acme.Unregistered.csproj",
                ],
                scan.Problems.Select(problem => problem[..problem.IndexOf(": ", StringComparison.Ordinal)]).Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery counts a test project only by an unconditional, unoverridden marker, matches package and assembly names without regard to case, refuses reference lists and follows imports, refusing what it cannot resolve")]
    public void ProjectScanRefusesWhatItCannotBeSureOf()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Write(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, body);
            }

            void Project(string path, string body) => Write(path, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            static string ReachesForms(string up) => $"<ItemGroup><ProjectReference Include=\"{up}forms/Acme.Forms.csproj\" /></ItemGroup>";
            const string TestSdk = "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>";

            Project("forms/Acme.Forms.csproj", "");
            Project("lib/Acme.Lib.csproj", "<PropertyGroup><PackageId>Acme.Lib.Package</PackageId></PropertyGroup>" + ReachesForms("../"));
            Project("unrelated/Acme.Other.csproj", "");

            // A test marker counts only when it is unconditional and nothing the project reads sets it otherwise.
            Project("real/Acme.Real.Tests.csproj", ReachesForms("../") + TestSdk);
            Project("conditional/Acme.Conditional.Tests.csproj", ReachesForms("../")
                + "<ItemGroup Condition=\"'$(CI)' == 'true'\"><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>");
            Project("chosen/Acme.Chosen.Tests.csproj", ReachesForms("../")
                + "<Choose><When Condition=\"'$(CI)' == 'true'\"><PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup></When></Choose>");
            Project("overridden/Acme.Overridden.Tests.csproj", ReachesForms("../") + TestSdk
                + "<PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup>");
            Project("removed/Acme.Removed.Tests.csproj", ReachesForms("../") + TestSdk
                + "<ItemGroup><PackageReference Remove=\"microsoft.net.test.sdk\" /></ItemGroup>");
            Project("importoverride/Acme.ImportOverride.Tests.csproj", ReachesForms("../") + TestSdk + "<Import Project=\"override.props\" />");
            Write("importoverride/override.props",
                "<Project><PropertyGroup><IsTestProject Condition=\"'$(CI)' == 'true'\">false</IsTestProject></PropertyGroup></Project>");
            Write("dirtargets/Directory.Build.targets", "<Project><PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup></Project>");
            Project("dirtargets/inner/Acme.DirTargets.Tests.csproj", ReachesForms("../../") + TestSdk);

            // NuGet ids and assembly simple names compare without regard to case.
            Project("casepackage/Acme.CasePackage.csproj", "<ItemGroup><PackageReference Include=\"acme.lib.package\" /></ItemGroup>");
            Project("casedll/Acme.CaseDll.csproj", "<ItemGroup><Reference Include=\"ACME.LIB\" /></ItemGroup>");
            Project("caseunknown/Acme.CaseUnknown.csproj", "<ItemGroup><PackageReference Include=\"harborline.unbuilt\" /></ItemGroup>");

            // A list, a wildcard or a missing project is refused, not split or dropped.
            Project("listed/Acme.Listed.csproj",
                "<ItemGroup><ProjectReference Include=\"../unrelated/Acme.Other.csproj;../forms/Acme.Forms.csproj\" /></ItemGroup>");
            Project("wild/Acme.Wild.csproj", "<ItemGroup><ProjectReference Include=\"../forms/*.csproj\" /></ItemGroup>");
            Project("missing/Acme.Missing.csproj", "<ItemGroup><ProjectReference Include=\"../nowhere/Acme.Nowhere.csproj\" /></ItemGroup>");

            // Imports are followed through shared files, whatever the extension, and back round a cycle.
            Project("chain/Acme.Chain.csproj", "<Import Project=\"first.props\" />");
            Write("chain/first.props", "<Project>"
                + "<Import Project=\"second.xml\" />"
                + "<Import Project=\"../../outside.props\" />"
                + "<Import Project=\"absent.props\" />"
                + "<Import Project=\"$(MSBuildThisFileDirectory)optional.props\" Condition=\"Exists('$(MSBuildThisFileDirectory)optional.props')\" />"
                + "</Project>");
            Write("chain/second.xml", "<Project><Import Project=\"first.props\" /><ItemGroup><PackageReference Include=\"Acme.Lib.Package\" /></ItemGroup></Project>");

            Project("loader/Acme.Loader.csproj", TestSdk + "<ItemGroup>"
                + string.Concat(new[]
                    {
                        "lib/Acme.Lib", "real/Acme.Real.Tests", "conditional/Acme.Conditional.Tests", "chosen/Acme.Chosen.Tests",
                        "overridden/Acme.Overridden.Tests", "removed/Acme.Removed.Tests", "importoverride/Acme.ImportOverride.Tests",
                        "dirtargets/inner/Acme.DirTargets.Tests", "casepackage/Acme.CasePackage", "casedll/Acme.CaseDll", "listed/Acme.Listed",
                    }
                    .Select(project => $"<ProjectReference Include=\"../{project}.csproj\" />"))
                + "</ItemGroup>");

            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());

            Assert.Equal(
                [
                    "casedll/Acme.CaseDll.csproj",
                    "casepackage/Acme.CasePackage.csproj",
                    "chosen/Acme.Chosen.Tests.csproj",
                    "conditional/Acme.Conditional.Tests.csproj",
                    "dirtargets/inner/Acme.DirTargets.Tests.csproj",
                    "forms/Acme.Forms.csproj",
                    "importoverride/Acme.ImportOverride.Tests.csproj",
                    "lib/Acme.Lib.csproj",
                    "overridden/Acme.Overridden.Tests.csproj",
                    "removed/Acme.Removed.Tests.csproj",
                ],
                scan.Production.Select(production => production.Project).Order(StringComparer.Ordinal));
            Assert.Equal(
                [
                    "caseunknown/Acme.CaseUnknown.csproj: PackageReference harborline.unbuilt",
                    "chain/first.props: Import ../../outside.props",
                    "chain/first.props: Import absent.props",
                    "chain/second.xml: PackageReference Acme.Lib.Package",
                    "listed/Acme.Listed.csproj: ProjectReference ../unrelated/Acme.Other.csproj;../forms/Acme.Forms.csproj",
                    "missing/Acme.Missing.csproj: ProjectReference ../nowhere/Acme.Nowhere.csproj",
                    "wild/Acme.Wild.csproj: ProjectReference ../forms/*.csproj",
                ],
                scan.Problems.Select(problem => problem[..problem.IndexOf(' ', problem.IndexOf(' ', problem.IndexOf(": ", StringComparison.Ordinal) + 2) + 1)])
                    .Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void ProjectScanSeparatesMetadataAndRefusesUnmodelledBuildInputs()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(root);
            void Write(string name, string body) => File.WriteAllText(Path.Combine(root, name), $"<Project>{body}</Project>");
            Write("Forms.csproj", "");
            Write("Loader.csproj", "<ItemGroup><ProjectReference Include='Writer.csproj' /></ItemGroup>");
            Write("Writer.csproj", "<ItemGroup><ProjectReference Include='Forms.csproj' />"
                + "<None Include='notes.txt'><IsTestProject>true</IsTestProject><AssemblyName>Other</AssemblyName></None></ItemGroup>");
            Write("Writer.csproj.user", "");
            Write("Other.fsproj", "");
            Write("Build.rsp", "");
            Write("Inputs.csproj", "<PropertyGroup><CompilerResponseFile>args</CompilerResponseFile>"
                + "<AdditionalLibPaths>lib</AdditionalLibPaths><_TargetFrameworkDirectories>dir</_TargetFrameworkDirectories></PropertyGroup>"
                + "<ItemGroup><AddModules Include='extra.netmodule' /><DesignTimeFacadeDirectoryRoots Include='lib' />"
                + "<Reference Include='System.Xml' /><None Include='../absent.dll' /><Content Include='a.dll;b.dll' /></ItemGroup>"
                + "<Target Name='T'><Task><Output ItemName=' AddModules ' TaskParameter='Items' /></Task></Target>");
            var scan = ScanProjects(root, "Forms.csproj", "Loader.csproj", new Dictionary<string, string>());
            Assert.Contains(("Writer.csproj", "Writer"), scan.Production);
            foreach (var prefix in new[] { "Writer.csproj.user:", "Other.fsproj:", "Build.rsp:", "Inputs.csproj: CompilerResponseFile",
                "Inputs.csproj: AdditionalLibPaths", "Inputs.csproj: _TargetFrameworkDirectories", "Inputs.csproj: AddModules",
                "Inputs.csproj: DesignTimeFacadeDirectoryRoots", "Inputs.csproj: Output AddModules",
                "Inputs.csproj: None ../absent.dll", "Inputs.csproj: Content a.dll;b.dll" })
                Assert.Contains(scan.Problems, problem => problem.StartsWith(prefix, StringComparison.Ordinal));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery places every assembly reference by the file or name it resolves to, and refuses any value, item, metadata or property bearing on references, names or test classification that it cannot read positively")]
    public void ProjectScanRefusesWhatItCannotPlace()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Write(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, body);
            }

            void Project(string path, string body) => Write(path, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");

            // A real assembly file, named in its own metadata, optionally referencing the assembly that declares a field type.
            void Binary(string path, string name, Type? field)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                var builder = new PersistedAssemblyBuilder(new AssemblyName(name), typeof(object).Assembly);
                var type = builder.DefineDynamicModule(name).DefineType("Probe", TypeAttributes.Public | TypeAttributes.Class);
                if (field is not null) type.DefineField("Store", field, FieldAttributes.Public);
                type.CreateType();
                builder.Save(file);
            }

            static string Hinted(string include, string hint)
                => $"<ItemGroup><Reference Include=\"{include}\"><HintPath>{hint}</HintPath></Reference></ItemGroup>";
            const string ReachesForms = "<ItemGroup><ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>";
            const string TestSdk = "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>";

            Project("forms/Acme.Forms.csproj", "");
            Project("lib/Acme.Lib.csproj", "<PropertyGroup><PackageId>Acme.Lib.Package</PackageId></PropertyGroup>" + ReachesForms);
            Project("unrelated/Acme.Other.csproj", "");
            Binary("forms/bin/Acme.Forms.dll", "Acme.Forms", null);
            Binary("fixtures/Acme.Other.dll", "Acme.Other", null);
            Binary("fixtures/Acme.Lib.dll", "Acme.Lib", null);
            Binary("fixtures/Acme.Uses.dll", "Acme.Uses", typeof(IFormDefinitionStore));

            // Two third-party assemblies outside the shared framework; the repository pins only the first as a package.
            var pinned = typeof(FactAttribute).Assembly.GetName().Name!;
            Assert.NotEqual(pinned, typeof(Assert).Assembly.GetName().Name);
            Write("Directory.Packages.props", $"<Project><ItemGroup><PackageVersion Include=\"{pinned}\" Version=\"1.0.0\" /></ItemGroup></Project>");
            Binary("fixtures/Acme.Pinned.dll", "Acme.Pinned", typeof(FactAttribute));
            var unpinned = typeof(Assert).Assembly.GetName().Name;
            Write("Unrelated.props", $"<Project><ItemGroup><PackageVersion Include=\"{unpinned}\" Version=\"1.0.0\" /></ItemGroup></Project>");
            Binary("fixtures/Acme.Unpinned.dll", "Acme.Unpinned", typeof(Assert));

            // An assembly reference, by path or by name with a HintPath or without, is placed by the file's own metadata or by a
            // name the repository builds or the shared framework ships; a prebuilt file that is or uses something reaching
            // Forms is refused, since the fence scans the repository's builds, not that file.
            Project("dllpath/Acme.DllPath.csproj", "<ItemGroup><Reference Include=\"../forms/bin/Acme.Forms.dll\" /></ItemGroup>");
            Project("hintforms/Acme.HintForms.csproj", Hinted("Acme.Forms", "../forms/bin/Acme.Forms.dll"));
            Project("hintlib/Acme.HintLib.csproj", Hinted("Acme.Lib", "../fixtures/Acme.Lib.dll"));
            Project("hintuses/Acme.HintUses.csproj", Hinted("Acme.Uses", "../fixtures/Acme.Uses.dll"));
            Project("hintmissing/Acme.HintMissing.csproj", Hinted("Acme.Other", "../fixtures/Absent.dll"));
            Project("hintoutside/Acme.HintOutside.csproj", Hinted("Acme.Other", "../../elsewhere/Acme.Other.dll"));
            Project("hintother/Acme.HintOther.csproj", Hinted("Acme.Other", "../fixtures/Acme.Other.dll"));
            Project("hintpinned/Acme.HintPinned.csproj", Hinted("Acme.Pinned", "../fixtures/Acme.Pinned.dll"));
            Project("hintunpinned/Acme.HintUnpinned.csproj", Hinted("Acme.Unpinned", "../fixtures/Acme.Unpinned.dll"));
            Project("framework/Acme.Framework.csproj",
                "<ItemGroup><Reference Include=\"System.Xml\" /><FrameworkReference Include=\"Microsoft.AspNetCore.App\" /></ItemGroup>");
            Project("unplaced/Acme.Unplaced.csproj", "<ItemGroup><Reference Include=\"Acme.Elsewhere\" /></ItemGroup>");
            Project("hframework/Acme.HFramework.csproj", "<ItemGroup><FrameworkReference Include=\"Harborline.Shared\" /></ItemGroup>");
            Write("sharedref/Directory.Build.props", "<Project>" + Hinted("Acme.Other", "../fixtures/Acme.Other.dll") + "</Project>");
            Project("sharedref/inner/Acme.SharedRef.csproj", "");

            // A wildcard, list or property-built Include, Update or Remove of a reference item, or IsTestProject value.
            Project("wildremove/Acme.WildRemove.Tests.csproj", ReachesForms + TestSdk
                + "<ItemGroup><PackageReference Remove=\"Microsoft.NET.*\" /></ItemGroup>");
            Project("listupdate/Acme.ListUpdate.csproj", "<ItemGroup><PackageReference Update=\"Acme.Lib.Package;Acme.Other\" /></ItemGroup>");
            Project("expandedremove/Acme.ExpandedRemove.csproj", "<ItemGroup><ProjectReference Remove=\"$(Excluded)\" /></ItemGroup>");
            Project("listed/Acme.Listed.csproj",
                "<ItemGroup><ProjectReference Include=\"../unrelated/Acme.Other.csproj;../forms/Acme.Forms.csproj\" /></ItemGroup>");
            Project("flag/Acme.Flag.Tests.csproj", TestSdk + "<PropertyGroup><IsTestProject>$(Flag)</IsTestProject></PropertyGroup>");

            // Anything else that bears on references, names or test classification and that the scan does not read positively.
            Project("pathitem/Acme.PathItem.csproj", "<ItemGroup><ReferencePath Include=\"../forms/bin/Acme.Forms.dll\" /></ItemGroup>");
            Project("metadata/Acme.Metadata.csproj",
                "<ItemGroup><ProjectReference Include=\"../unrelated/Acme.Other.csproj\" AdditionalProperties=\"AssemblyName=Acme.Forms\" /></ItemGroup>");
            Project("named/Acme.Named.csproj", "<PropertyGroup><AssemblyName>$(Prefix).Named</AssemblyName></PropertyGroup>");
            Project("condname/Acme.CondName.csproj", "<PropertyGroup Condition=\"'$(CI)' == 'true'\"><AssemblyName>Acme.Conditional</AssemblyName></PropertyGroup>");
            Write("sharedname/Directory.Build.props", "<Project><PropertyGroup><PackageId>Acme.Lib.Package</PackageId></PropertyGroup></Project>");
            Project("sharedname/inner/Acme.SharedName.csproj", "");
            Project("output/Acme.Output.csproj",
                "<Target Name=\"Add\"><CreateItem Include=\"../forms/bin/Acme.Forms.dll\"><Output TaskParameter=\"Include\" ItemName=\"Reference\" /></CreateItem></Target>");
            Project("hook/Acme.Hook.csproj", "<PropertyGroup>"
                + "<CustomAfterMicrosoftCommonTargets>$(MSBuildProjectDirectory)/late.xml</CustomAfterMicrosoftCommonTargets>"
                + "<CustomBeforeMicrosoftCommonProps>absent.props</CustomBeforeMicrosoftCommonProps>"
                + "</PropertyGroup>");
            Write("hook/late.xml", "<Project><ItemGroup><PackageReference Include=\"Acme.Lib.Package\" /></ItemGroup></Project>");

            string[] loaded = ["lib/Acme.Lib", "dllpath/Acme.DllPath", "hintforms/Acme.HintForms", "hintlib/Acme.HintLib"];
            Project("loader/Acme.Loader.csproj", TestSdk + "<ItemGroup>"
                + string.Concat(loaded.Select(project => $"<ProjectReference Include=\"../{project}.csproj\" />"))
                + "</ItemGroup>");

            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());

            Assert.Equal(
                ["dllpath/Acme.DllPath.csproj", "forms/Acme.Forms.csproj", "hintforms/Acme.HintForms.csproj", "hintlib/Acme.HintLib.csproj", "lib/Acme.Lib.csproj"],
                scan.Production.Select(production => production.Project).Order(StringComparer.Ordinal));
            string[] refused =
            [
                "dllpath/Acme.DllPath.csproj: Reference ../forms/bin/Acme.Forms.dll",
                "hintforms/Acme.HintForms.csproj: Reference Acme.Forms",
                "hintlib/Acme.HintLib.csproj: Reference Acme.Lib",
                "hintuses/Acme.HintUses.csproj: Reference Acme.Uses",
                "hintunpinned/Acme.HintUnpinned.csproj: Reference Acme.Unpinned",
                "hintmissing/Acme.HintMissing.csproj: Reference Acme.Other",
                "hintoutside/Acme.HintOutside.csproj: Reference Acme.Other",
                "unplaced/Acme.Unplaced.csproj: Reference Acme.Elsewhere",
                "hframework/Acme.HFramework.csproj: FrameworkReference Harborline.Shared",
                "sharedref/Directory.Build.props: Reference Acme.Other",
                "wildremove/Acme.WildRemove.Tests.csproj: PackageReference Remove=Microsoft.NET.*",
                "listupdate/Acme.ListUpdate.csproj: PackageReference Update=Acme.Lib.Package;Acme.Other",
                "expandedremove/Acme.ExpandedRemove.csproj: ProjectReference Remove=$(Excluded)",
                "listed/Acme.Listed.csproj: ProjectReference ../unrelated/Acme.Other.csproj;../forms/Acme.Forms.csproj",
                "flag/Acme.Flag.Tests.csproj: IsTestProject $(Flag)",
                "pathitem/Acme.PathItem.csproj: ReferencePath ../forms/bin/Acme.Forms.dll",
                "metadata/Acme.Metadata.csproj: ProjectReference ../unrelated/Acme.Other.csproj",
                "named/Acme.Named.csproj: AssemblyName $(Prefix).Named",
                "condname/Acme.CondName.csproj: AssemblyName Acme.Conditional",
                "sharedname/Directory.Build.props: PackageId Acme.Lib.Package",
                "output/Acme.Output.csproj: Output Reference",
                "hook/Acme.Hook.csproj: CustomBeforeMicrosoftCommonProps absent.props",
                "hook/late.xml: PackageReference Acme.Lib.Package",
            ];
            Assert.Equal(
                refused.Order(StringComparer.Ordinal),
                scan.Problems.Select(problem => string.Join(' ', problem.Split(' ').Take(3))).Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery reads MSBuild element, attribute, item, metadata and property names without regard to case, as MSBuild does")]
    public void ProjectScanReadsMsBuildNamesWithoutRegardToCase()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Write(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, body);
            }

            void Project(string path, string body) => Write(path, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            const string ReachesForms = "<ItemGroup><ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>";
            const string TestSdk = "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>";

            Project("forms/Acme.Forms.csproj", "");
            Project("unrelated/Acme.Other.csproj", "");

            // References, item types, metadata and property names in any case are read as MSBuild reads them.
            Project("lower/Acme.Lower.csproj", "<itemgroup><projectreference include=\"../forms/Acme.Forms.csproj\" privateassets=\"all\" /></itemgroup>");
            Project("upper/Acme.Upper.csproj", "<ItemGroup><PACKAGEREFERENCE INCLUDE=\"Acme.Forms\" /></ItemGroup>");
            Project("renamed/Acme.Renamed.csproj", "<propertygroup><assemblyname>Acme.Renamed.Lower</assemblyname></propertygroup>" + ReachesForms);

            // A test marker that is conditional, contradicted or removed in another case leaves the project in production, and
            // a marker in another case still marks a test project.
            Project("conditioned/Acme.Conditioned.Tests.csproj", ReachesForms
                + "<ItemGroup condition=\"'$(CI)' == 'true'\"><PackageReference Include=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>");
            Project("contradicted/Acme.Contradicted.Tests.csproj", ReachesForms + TestSdk);
            Write("contradicted/Directory.Build.targets", "<Project><PropertyGroup><istestproject>false</istestproject></PropertyGroup></Project>");
            Project("removed/Acme.Removed.Tests.csproj", ReachesForms + TestSdk
                + "<ItemGroup><packagereference remove=\"Microsoft.NET.Test.Sdk\" /></ItemGroup>");
            Project("lowertest/Acme.LowerTest.Tests.csproj", ReachesForms + "<PropertyGroup><istestproject>true</istestproject></PropertyGroup>");

            // What the scan refuses in one case it refuses in every case, and an attribute given twice in two cases is refused.
            Project("pathitem/Acme.PathItem.csproj", "<ItemGroup><referencepath Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>");
            Project("flag/Acme.Flag.csproj", "<PropertyGroup><ISTESTPROJECT>$(Flag)</ISTESTPROJECT></PropertyGroup>");
            Project("output/Acme.Output.csproj",
                "<target Name=\"Add\"><CreateItem Include=\"x\"><output TaskParameter=\"Include\" itemname=\"projectreference\" /></CreateItem></target>");
            Project("imported/Acme.Imported.csproj", "<import project=\"late.xml\" />");
            Write("imported/late.xml", "<Project><ItemGroup><PackageReference Include=\"Acme.Forms\" /></ItemGroup></Project>");
            Project("hook/Acme.Hook.csproj", "<PropertyGroup><customaftermicrosoftcommontargets>after.xml</customaftermicrosoftcommontargets></PropertyGroup>");
            Project("twice/Acme.Twice.csproj",
                "<ItemGroup><ProjectReference Include=\"../unrelated/Acme.Other.csproj\" include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>");

            string[] loaded =
            [
                "lower/Acme.Lower", "upper/Acme.Upper", "renamed/Acme.Renamed", "conditioned/Acme.Conditioned.Tests",
                "contradicted/Acme.Contradicted.Tests", "removed/Acme.Removed.Tests",
            ];
            Project("loader/Acme.Loader.csproj", TestSdk + "<ItemGroup>"
                + string.Concat(loaded.Select(project => $"<ProjectReference Include=\"../{project}.csproj\" />"))
                + "</ItemGroup>");

            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());

            Assert.Equal(
                [
                    ("conditioned/Acme.Conditioned.Tests.csproj", "Acme.Conditioned.Tests"),
                    ("contradicted/Acme.Contradicted.Tests.csproj", "Acme.Contradicted.Tests"),
                    ("forms/Acme.Forms.csproj", "Acme.Forms"),
                    ("lower/Acme.Lower.csproj", "Acme.Lower"),
                    ("removed/Acme.Removed.Tests.csproj", "Acme.Removed.Tests"),
                    ("renamed/Acme.Renamed.csproj", "Acme.Renamed.Lower"),
                    ("upper/Acme.Upper.csproj", "Acme.Upper"),
                ],
                scan.Production);
            string[] refused =
            [
                "pathitem/Acme.PathItem.csproj: referencepath ../forms/Acme.Forms.csproj",
                "flag/Acme.Flag.csproj: ISTESTPROJECT $(Flag)",
                "output/Acme.Output.csproj: Output projectreference",
                "imported/late.xml: PackageReference Acme.Forms",
                "hook/Acme.Hook.csproj: customaftermicrosoftcommontargets after.xml",
                "twice/Acme.Twice.csproj: ProjectReference Include/include",
            ];
            Assert.Equal(
                refused.Order(StringComparer.Ordinal),
                scan.Problems.Select(problem => string.Join(' ', problem.Split(' ').Take(3))).Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery finds every project that reaches Forms round a cycle of references, whichever project it asks about first")]
    public void ProjectScanReachabilityHoldsRoundACycle()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Project(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            }

            // A refers to B under a condition that is never true (the scan follows it anyway), then to Forms; B refers to A
            // unconditionally. B reaches Forms through A, whichever of the two is asked about first.
            Project("forms/Acme.Forms.csproj", "");
            Project("a/Acme.A.csproj", "<ItemGroup Condition=\"'$(Never)' == 'true'\"><ProjectReference Include=\"../b/Acme.B.csproj\" /></ItemGroup>"
                + "<ItemGroup><ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>");
            Project("b/Acme.B.csproj", "<ItemGroup><ProjectReference Include=\"../a/Acme.A.csproj\" /></ItemGroup>");
            Project("loader/Acme.Loader.csproj", "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" />"
                + "<ProjectReference Include=\"../b/Acme.B.csproj\" /></ItemGroup>");

            // Listed hosts are asked about before production, so listing A asks about A first and B second.
            var hosted = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj",
                new Dictionary<string, string>(StringComparer.Ordinal) { ["a/Acme.A.csproj"] = "canary host" });
            Assert.Equal(["b/Acme.B.csproj", "forms/Acme.Forms.csproj"], hosted.Production.Select(production => production.Project).Order(StringComparer.Ordinal));
            Assert.Empty(hosted.Problems);

            var unhosted = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());
            Assert.Equal(["a/Acme.A.csproj", "b/Acme.B.csproj", "forms/Acme.Forms.csproj"],
                unhosted.Production.Select(production => production.Project).Order(StringComparer.Ordinal));
            Assert.Empty(unhosted.Problems);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery reads a HintPath wherever MSBuild reads one on the reference that declares it, and refuses one an Update or an item definition supplies to references declared elsewhere")]
    public void ProjectScanRefusesAHintPathSuppliedFromElsewhere()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Project(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            }

            // Acme.Other is built here and does not reach Forms; the prebuilt file of the same name uses the store. A reference
            // that resolves to the file must be read as the file, and one the scan cannot place must be refused.
            Project("forms/Acme.Forms.csproj", "");
            Project("unrelated/Acme.Other.csproj", "");
            var prebuilt = Path.Combine(root, "fixtures/Acme.Other.dll");
            Directory.CreateDirectory(Path.GetDirectoryName(prebuilt)!);
            var builder = new PersistedAssemblyBuilder(new AssemblyName("Acme.Other"), typeof(object).Assembly);
            var type = builder.DefineDynamicModule("Acme.Other").DefineType("Probe", TypeAttributes.Public | TypeAttributes.Class);
            type.DefineField("Store", typeof(IFormDefinitionStore), FieldAttributes.Public);
            type.CreateType();
            builder.Save(prebuilt);
            const string ByName = "<ItemGroup><Reference Include=\"Acme.Other\" /></ItemGroup>";
            const string Hint = "<HintPath>../fixtures/Acme.Other.dll</HintPath>";

            // A HintPath given as an attribute is read as one given as an element is.
            Project("attribute/Acme.Attribute.csproj", "<ItemGroup><Reference Include=\"Acme.Other\" HintPath=\"../fixtures/Acme.Other.dll\" /></ItemGroup>");

            // An Update or an item definition that supplies a HintPath retargets a reference declared elsewhere, in any case.
            Project("update/Acme.Update.csproj", ByName + $"<ItemGroup><Reference Update=\"Acme.Other\">{Hint}</Reference></ItemGroup>");
            Project("lowerupdate/Acme.LowerUpdate.csproj", ByName
                + "<itemgroup><reference update=\"Acme.Other\"><hintpath>../fixtures/Acme.Other.dll</hintpath></reference></itemgroup>");
            Project("definition/Acme.Definition.csproj", $"<ItemDefinitionGroup><Reference>{Hint}</Reference></ItemDefinitionGroup>" + ByName);

            // An Update or an item definition that sets only metadata that cannot retarget the reference is read.
            Project("quiet/Acme.Quiet.csproj", "<ItemDefinitionGroup><Reference><Private>false</Private></Reference></ItemDefinitionGroup>" + ByName
                + "<ItemGroup><Reference Update=\"Acme.Other\" Private=\"false\" /></ItemGroup>");
            Project("loader/Acme.Loader.csproj", "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" />"
                + "<ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>");

            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());

            Assert.Equal(["forms/Acme.Forms.csproj"], scan.Production.Select(production => production.Project));
            string[] refused =
            [
                "attribute/Acme.Attribute.csproj: Reference Acme.Other",
                "update/Acme.Update.csproj: Reference Update=Acme.Other",
                "lowerupdate/Acme.LowerUpdate.csproj: reference Update=Acme.Other",
                "definition/Acme.Definition.csproj: Reference definition",
            ];
            Assert.Equal(
                refused.Order(StringComparer.Ordinal),
                scan.Problems.Select(problem => string.Join(' ', problem.Split(' ').Take(3))).Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact(DisplayName = "T-1187 store fence: project discovery refuses any property that changes where MSBuild looks for an assembly reference, and reads every candidate assembly file MSBuild offers a reference before its HintPath")]
    public void ProjectScanReadsWhereAReferenceResolves()
    {
        var root = Path.Combine(Path.GetTempPath(), "t1187-fence-" + Guid.NewGuid().ToString("N"));
        try
        {
            void Project(string path, string body)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                File.WriteAllText(file, $"<Project Sdk=\"Microsoft.NET.Sdk\">{body}</Project>");
            }

            // A real assembly file, named in its own metadata, optionally referencing the assembly that declares a field type.
            void Binary(string path, string name, Type? field)
            {
                var file = Path.Combine(root, path);
                Directory.CreateDirectory(Path.GetDirectoryName(file)!);
                var builder = new PersistedAssemblyBuilder(new AssemblyName(name), typeof(object).Assembly);
                var type = builder.DefineDynamicModule(name).DefineType("Probe", TypeAttributes.Public | TypeAttributes.Class);
                if (field is not null) type.DefineField("Store", field, FieldAttributes.Public);
                type.CreateType();
                builder.Save(file);
            }

            static string ByName(string name) => $"<ItemGroup><Reference Include=\"{name}\" /></ItemGroup>";
            Project("forms/Acme.Forms.csproj", "");
            Project("unrelated/Acme.Other.csproj", "");

            // The search list, the switches the SDK builds it from, the extensions taken as assemblies, the framework directories
            // searched and the references added by name, in any case and whether set in a property group or by a task.
            Project("searchpaths/Acme.SearchPaths.csproj", "<PropertyGroup><AssemblySearchPaths>../fixtures;$(AssemblySearchPaths)</AssemblySearchPaths></PropertyGroup>");
            Project("switch/Acme.Switch.csproj",
                "<PropertyGroup><assemblysearchpath_usecandidateassemblyfiles>false</assemblysearchpath_usecandidateassemblyfiles></PropertyGroup>");
            Project("frameworkdir/Acme.FrameworkDir.csproj", "<PropertyGroup><TargetFrameworkDirectory>../fixtures</TargetFrameworkDirectory>"
                + "<AllowedReferenceAssemblyFileExtensions>.bin</AllowedReferenceAssemblyFileExtensions></PropertyGroup>");
            Project("explicit/Acme.Explicit.csproj", "<PropertyGroup><AdditionalExplicitAssemblyReferences>Acme.Forms</AdditionalExplicitAssemblyReferences></PropertyGroup>");
            Project("facades/Acme.Facades.csproj", "<ItemGroup><DesignTimeFacadeDirectories Include=\"../fixtures/\" /></ItemGroup>");
            Project("output/Acme.Output.csproj", "<Target Name=\"Steer\"><CreateProperty Value=\"../fixtures\"><Output TaskParameter=\"Value\" "
                + "PropertyName=\"AssemblySearchPaths\" /></CreateProperty><CreateItem Include=\"../fixtures/Acme.Other.dll\"><Output "
                + "TaskParameter=\"Include\" ItemName=\"None\" /></CreateItem></Target>");

            // Content and None items are offered to a reference before its HintPath, and the SDK's default items take every file
            // under the project's folder: an assembly file of the reference's name there, or one a None item names, is read as
            // a prebuilt file, and a wildcard or expanded item that could name an assembly file is refused.
            Binary("candidate/lib/Acme.Other.dll", "Acme.Other", typeof(IFormDefinitionStore));
            Project("candidate/Acme.Candidate.csproj", ByName("Acme.Other"));
            Binary("fixtures/Acme.Other.dll", "Acme.Other", typeof(IFormDefinitionStore));
            Project("explicitnone/Acme.ExplicitNone.csproj", ByName("Acme.Other") + "<ItemGroup><None Include=\"../fixtures/Acme.Other.dll\" /></ItemGroup>");
            Project("wildcontent/Acme.WildContent.csproj", ByName("System.Xml") + "<ItemGroup><Content Include=\"../fixtures/**\" /></ItemGroup>");

            // The reference's own HintPath file, an assembly file of another name, an item that cannot name an assembly file and
            // a project without assembly references are read without refusal.
            Binary("hinted/lib/Acme.Kept.dll", "Acme.Kept", null);
            Binary("hinted/bin/Acme.Stray.dll", "Acme.Stray", typeof(IFormDefinitionStore));
            Project("hinted/Acme.Hinted.csproj", "<ItemGroup><Reference Include=\"Acme.Kept\"><HintPath>lib/Acme.Kept.dll</HintPath></Reference>"
                + "<None Include=\"data/*.json\" /></ItemGroup>");
            Project("noreference/Acme.NoReference.csproj", "<ItemGroup><Content Include=\"../fixtures/**\" /></ItemGroup>");
            Project("loader/Acme.Loader.csproj", "<ItemGroup><PackageReference Include=\"Microsoft.NET.Test.Sdk\" />"
                + "<ProjectReference Include=\"../forms/Acme.Forms.csproj\" /></ItemGroup>");

            var scan = ScanProjects(root, "forms/Acme.Forms.csproj", "loader/Acme.Loader.csproj", new Dictionary<string, string>());

            Assert.Equal(["forms/Acme.Forms.csproj"], scan.Production.Select(production => production.Project));
            string[] refused =
            [
                "searchpaths/Acme.SearchPaths.csproj: AssemblySearchPaths ../fixtures;$(AssemblySearchPaths)",
                "switch/Acme.Switch.csproj: assemblysearchpath_usecandidateassemblyfiles false",
                "frameworkdir/Acme.FrameworkDir.csproj: TargetFrameworkDirectory ../fixtures",
                "frameworkdir/Acme.FrameworkDir.csproj: AllowedReferenceAssemblyFileExtensions .bin",
                "explicit/Acme.Explicit.csproj: AdditionalExplicitAssemblyReferences Acme.Forms",
                "facades/Acme.Facades.csproj: DesignTimeFacadeDirectories ../fixtures/",
                "output/Acme.Output.csproj: Output AssemblySearchPaths",
                "output/Acme.Output.csproj: Output None",
                "candidate/Acme.Candidate.csproj: Reference Acme.Other",
                "explicitnone/Acme.ExplicitNone.csproj: Reference Acme.Other",
                "wildcontent/Acme.WildContent.csproj: Content ../fixtures/**",
            ];
            Assert.Equal(
                refused.Order(StringComparer.Ordinal),
                scan.Problems.Select(problem => string.Join(' ', problem.Split(' ').Take(3))).Order(StringComparer.Ordinal));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }


    // Every kernel, foundation and blocks assembly (the tier loader fails if one is not loaded), and every production
    // project anywhere in the repository that reaches Forms, whatever its name or folder. A project that could call the
    // store but cannot be loaded, or that the scan cannot resolve, fails the test rather than going unscanned.
    private static Type[] ProductionTypes()
    {
        var assemblies = TierDirectionArchitectureTests.LoadTierAssemblies().Values
            .SelectMany(tier => tier.Values)
            .ToDictionary(assembly => assembly.GetName().Name!, StringComparer.Ordinal);
        var scan = ScanProjects(TierDirectionArchitectureTests.RepositoryRoot(), FormsProject, LoaderProject, TestHosts);
        Assert.True(scan.Problems.Count == 0,
            "store fence cannot account for every project that reaches Forms: " + string.Join("; ", scan.Problems));

        foreach (var (project, assemblyName) in scan.Production)
        {
            // The scan proved only one project in the loader's references builds this name, so the file of that name in the
            // output directory is where that project's build lands; the loaded assembly must be that file, not a same-named
            // one from elsewhere. Nothing here proves the file is fresh: the fence assumes the architecture test project was
            // just built, as CI builds it, and a stale DLL left from an earlier build would be scanned in its place.
            var assemblyPath = Path.Combine(AppContext.BaseDirectory, assemblyName + ".dll");
            Assert.True(File.Exists(assemblyPath),
                $"store fence could not load {assemblyName} from {assemblyPath}; production project {project} reaches Forms, "
                + "so register it in Harborline.Architecture.Tests.csproj");
            if (!assemblies.TryGetValue(assemblyName, out var assembly))
                assemblies.Add(assemblyName, assembly = Assembly.LoadFrom(assemblyPath));
            Assert.True(string.Equals(Path.GetFullPath(assembly.Location), Path.GetFullPath(assemblyPath), StringComparison.Ordinal),
                $"store fence loaded {assemblyName} from {assembly.Location}, not from {assemblyPath}, the build of {project}");
        }

        return assemblies.Values.SelectMany(assembly => assembly.GetTypes()).ToArray();
    }

    private sealed record ProjectScan(List<(string Project, string AssemblyName)> Production, List<string> Problems);

    // Every project that reaches Forms through a project reference, a package reference or an assembly reference to a
    // project the repository builds. Package ids and assembly names compare without regard to case, as NuGet and the
    // runtime compare them. A test project and a listed test host are left out; everything else is production. A test
    // project is one whose own file references Microsoft.NET.Test.Sdk or sets IsTestProject to true, outside any
    // condition, Choose or Target, and where nothing the project reads (its file, its imports, the nearest
    // Directory.Build.props and Directory.Build.targets and theirs) sets IsTestProject to anything else or removes the
    // test SDK; a marker that is conditional or contradicted leaves the project in production.
    //
    // The rule: any item or property that bears on reference discovery or test classification, and that the scan does not
    // positively understand, is refused, naming the file and the reason. Every MSBuild name the scan reads (an element, an
    // attribute, an item type, a metadata or a property name) compares without regard to case, as MSBuild compares it, and an
    // element that carries one attribute twice in two cases is refused. What the scan understands:
    //  - an item whose name contains Reference is one of ProjectReference, PackageReference, GlobalPackageReference,
    //    Reference and FrameworkReference; its Include, Update or Remove is one literal value (no list, wildcard or
    //    expansion); and it carries only metadata that cannot rename or retarget it (KnownMetadata);
    //  - a project reference names a project file the scan reads, from a project file (a shared file's paths resolve against
    //    each importing project);
    //  - a package reference names a project the repository packs, or a package that is not Harborline's;
    //  - an assembly reference resolves to one file in the repository (a path Include or a single HintPath, read as an
    //    element or an attribute on the item that declares it, in a project file, whose assembly carries the Include's
    //    name), or by name to an assembly the repository builds or the shared framework ships. A HintPath that an Update or
    //    an item definition supplies to references declared elsewhere is refused. A prebuilt file is read for its name and
    //    references, since its code is not scanned: it may not be a copy of something that reaches Forms, and everything it
    //    references must be built here without reaching Forms, ship with the shared framework, or be a third-party package
    //    the repository pins;
    //  - where MSBuild looks for a reference is the SDK's default (Microsoft.NET.Sdk.props: candidate files, then the
    //    HintPath, then the framework directory, then the raw name): a property that changes the search paths, their
    //    switches, the framework directories, the allowed extensions, or adds a reference by name (SteersReferences) is
    //    refused, and so is a DesignTimeFacadeDirectories item. Candidate files come first, so in a project that declares
    //    an assembly reference every assembly file under its folder, and every file a Content or None item names, that
    //    carries the reference's name is read as a prebuilt file; a Content or None item that is expanded, listed or a
    //    wildcard and could name an assembly is refused;
    //  - a framework reference names a shared framework the runtime ships;
    //  - IsTestProject is literally true or false, wherever it is set; AssemblyName and PackageId are literal, unconditional
    //    and set in the project's own file;
    //  - an Import, or a property that names a file to import (NamesImport), resolves to an existing file in the repository:
    //    not expanded, listed or a wildcard, a property's path anchored to the file that sets it, and an Import on a missing
    //    file only under an Exists condition on that same path, which imports nothing;
    //  - no task Output sets a reference item, a Content, None or DesignTimeFacadeDirectories item, or one of those
    //    properties while the build runs.
    // Beyond the rule, the fence also refuses a reference in a shared file (any .props or .targets in the repository, or any
    // file an import reaches) that reaches Forms, since such a file applies to projects the scan cannot list; a production
    // project the loader project does not reference, or whose assembly name another project in the loader's references also
    // builds, so the loaded file could be either; and a listed test host that no longer exists or no longer reaches Forms.
    // Reachability is the set of projects from which Forms can be reached along the edges, walked backwards from Forms to a
    // fixpoint before any project is asked about, so no answer depends on the order of the questions or on a cycle.
    // Out of reach: a condition on a reference is not evaluated, so the reference is followed whether or not it applies,
    // which errs towards scanning. An Sdk import, and an MSBuild SDK or NuGet package that injects references, search
    // paths or Content and None items from its own build files, resolve outside the repository and are not read. A reference added by a command-line property, and an
    // unconditional test marker added to production code to leave the scan, are not seen.
    private static ProjectScan ScanProjects(string root, string formsProject, string loaderProject, IReadOnlyDictionary<string, string> hosts)
    {
        root = Path.GetFullPath(root);
        string Full(string relative) => Path.GetFullPath(Path.Combine(root, relative));
        string Relative(string full) => Path.GetRelativePath(root, full).Replace('\\', '/');
        bool InRepository(string full) => full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal);
        var forms = Full(formsProject);
        Assert.True(File.Exists(forms), $"store fence could not find the Forms project at {forms}");

        var problems = new List<string>();
        var inputs = MsBuildFiles(root, "*").Where(file =>
            file.EndsWith("proj", StringComparison.OrdinalIgnoreCase) && Path.GetExtension(file).Length > 0
            || file.EndsWith(".user", StringComparison.OrdinalIgnoreCase)
            || file.EndsWith(".rsp", StringComparison.OrdinalIgnoreCase)).ToArray();
        foreach (var file in inputs.Where(file => !file.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase)))
            problems.Add($"{Relative(file)}: unsupported project, user import or response file");
        var projects = inputs.Where(file => file.EndsWith(".csproj", StringComparison.OrdinalIgnoreCase)).ToDictionary(project => project, project => XDocument.Load(project), StringComparer.Ordinal);
        var names = projects.ToDictionary(entry => entry.Key,
            entry => Property(entry.Value, "AssemblyName") ?? Path.GetFileNameWithoutExtension(entry.Key), StringComparer.Ordinal);
        var packageIds = projects.ToDictionary(entry => entry.Key, entry => Property(entry.Value, "PackageId") ?? names[entry.Key],
            StringComparer.Ordinal);

        var documents = new Dictionary<string, XDocument?>(projects.Select(entry => KeyValuePair.Create(entry.Key, (XDocument?)entry.Value)),
            StringComparer.Ordinal);
        XDocument? Document(string file)
        {
            if (documents.TryGetValue(file, out var known)) return known;
            try
            {
                return documents[file] = XDocument.Load(file);
            }
            catch (System.Xml.XmlException exception)
            {
                problems.Add($"{Relative(file)}: is imported but is not XML the store fence can read ({exception.Message})");
                return documents[file] = null;
            }
        }

        static string[] Entries(string? list) => (list ?? string.Empty).Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        static bool Expanded(string text) => text.Contains("$(", StringComparison.Ordinal) || text.Contains("@(", StringComparison.Ordinal)
            || text.Contains("%(", StringComparison.Ordinal);
        static bool Literal(string text) => text.Length > 0 && !Expanded(text) && text.IndexOfAny(['*', '?', ';']) < 0;

        // A name is placed outside Harborline only when the running shared framework ships it, as an assembly file or as a
        // shared framework; the runtime is the one the architecture tests run on, so a name it does not ship is refused.
        var runtime = Path.GetDirectoryName(typeof(object).Assembly.Location)!;
        bool Plain(string name) => name.Length > 0 && name.IndexOfAny(['/', '\\']) < 0 && !name.StartsWith("Harborline.", StringComparison.OrdinalIgnoreCase);
        bool FrameworkAssembly(string name) => Plain(name) && File.Exists(Path.Combine(runtime, name + ".dll"));
        bool SharedFramework(string name) => Plain(name) && Directory.Exists(Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(runtime))!, name));

        // The metadata each reference item may carry: none of it renames or retargets what the reference resolves to.
        // Anything else (AdditionalProperties, SetTargetFramework, Aliases and the like) is refused.
        static string[] KnownMetadata(string kind) => kind switch
        {
            "PackageReference" or "GlobalPackageReference" => ["Version", "VersionOverride", "PrivateAssets", "IncludeAssets", "ExcludeAssets"],
            "ProjectReference" => ["PrivateAssets", "IncludeAssets", "ExcludeAssets", "ReferenceOutputAssembly", "Private"],
            "Reference" => ["HintPath", "Private"],
            _ => [],
        };

        string[] itemAttributes = ["Include", "Update", "Remove"];
        string[] referenceKinds = ["ProjectReference", "PackageReference", "GlobalPackageReference", "Reference", "FrameworkReference"];

        // Prebuilt assembly files a reference resolves to; their code is not scanned, so they are checked once edges are known.
        var binaries = new List<(string Subject, string Name, string[] References)>();

        // Every assembly reference the scan placed, by the file that declares it, with the file it names, if any.
        var assemblyReferences = new List<(string File, string Subject, string Name, string? Named)>();

        List<(string Subject, string[] Targets)> References(string file, XDocument document, bool shared)
        {
            var found = new List<(string, string[])>();
            var directory = Path.GetDirectoryName(file)!;
            foreach (var item in document.Descendants().Where(element => ElementIs(element.Parent, "ItemGroup", "ItemDefinitionGroup")
                && element.Name.LocalName.Contains("Reference", StringComparison.OrdinalIgnoreCase)))
            {
                var include = AttributeOf(item, "Include")?.Value.Trim();
                var written = include ?? (ElementIs(item.Parent, "ItemDefinitionGroup") ? "definition" : null) ?? string.Join(" ", itemAttributes
                    .Where(attribute => attribute != "Include" && AttributeOf(item, attribute) is not null).Select(attribute => $"{attribute}={AttributeOf(item, attribute)!.Value.Trim()}"));
                var subject = $"{Relative(file)}: {item.Name.LocalName} {written}";
                var kind = referenceKinds.FirstOrDefault(known => ElementIs(item, known));
                if (kind is null)
                {
                    problems.Add(subject + " is an item the store fence does not read, so it cannot tell what the item adds to the references");
                    continue;
                }

                // Include, Update and Remove each name one literal item; a list, a wildcard or an expansion is refused whole.
                var unread = itemAttributes
                    .Where(attribute => AttributeOf(item, attribute) is { } value && !Literal(value.Value.Trim()))
                    .ToArray();
                if (unread.Length > 0)
                {
                    problems.Add(subject + " is expanded, listed or a wildcard, so the store fence cannot tell which items it names");
                    continue;
                }

                var unknown = item.Attributes().Select(attribute => attribute.Name.LocalName).Concat(item.Elements().Select(element => element.Name.LocalName))
                    .Where(name => !itemAttributes.Append("Condition").Concat(KnownMetadata(kind)).Contains(name, StringComparer.OrdinalIgnoreCase))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToArray();
                if (unknown.Length > 0)
                    problems.Add(subject + " carries " + string.Join(", ", unknown) + ", which the store fence does not read and which could change what "
                        + "the reference resolves to");

                // Update and Remove change an item already declared, and an item definition only sets metadata; only Include adds one.
                // A HintPath decides which file a reference resolves to, so one supplied to references declared elsewhere is refused.
                if (include is null || ElementIs(item.Parent, "ItemDefinitionGroup"))
                {
                    if (kind == "Reference" && Metadata(item, "HintPath").Length > 0)
                        problems.Add(subject + " supplies a HintPath to references declared elsewhere, so the store fence cannot place what they "
                            + "resolve to");
                    continue;
                }

                switch (kind)
                {
                    case "ProjectReference":
                    {
                        var target = Path.GetFullPath(Path.Combine(directory, include.Replace('\\', '/')));
                        if (shared)
                            problems.Add(subject + " sits in a shared MSBuild file, whose item paths resolve against each importing project");
                        else if (!projects.ContainsKey(target))
                            problems.Add(subject + (File.Exists(target)
                                ? " is outside the projects the store fence reads"
                                : " names a project file that does not exist") + ", so the store fence cannot follow it");
                        else
                            found.Add((subject, [target]));
                        break;
                    }

                    case "FrameworkReference":
                        if (!SharedFramework(include))
                            problems.Add(subject + " names a shared framework the runtime does not ship, so the store fence cannot place it");
                        break;

                    case "Reference":
                    {
                        // An assembly reference resolves to a file (a path Include or a HintPath) or by name. A file is read for
                        // its own name and references; a name must be one the repository builds or the shared framework ships.
                        var byPath = include.IndexOfAny(['/', '\\']) >= 0 || include.EndsWith(".dll", StringComparison.OrdinalIgnoreCase)
                            || include.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);
                        string? name = null;
                        if (!byPath)
                        {
                            try
                            {
                                name = new AssemblyName(include).Name;
                            }
                            catch (Exception exception) when (exception is ArgumentException or FileLoadException)
                            {
                                problems.Add(subject + " is not an assembly name the store fence can read");
                                break;
                            }
                        }

                        string[] files = [.. byPath ? [include] : Array.Empty<string>(), .. Metadata(item, "HintPath")];
                        string? named = null;
                        if (files.Length > 0)
                        {
                            var reason = files.Length > 1 ? " names more than one file, so the store fence cannot tell which one MSBuild takes"
                                : shared ? " names a file from a shared MSBuild file, whose paths resolve against each importing project"
                                : !Literal(files[0]) ? " names a file by an expanded, listed or wildcard path"
                                : null;
                            var full = reason is null ? Path.GetFullPath(Path.Combine(directory, files[0].Replace('\\', '/'))) : string.Empty;
                            var binary = reason is null && InRepository(full) && File.Exists(full) ? ReadAssembly(full) : null;
                            reason ??= !InRepository(full) ? " names a file outside the repository"
                                : !File.Exists(full) ? " names a file that does not exist"
                                : binary is null ? " names a file that is not an assembly the store fence can read"
                                : name is not null && !string.Equals(binary.Value.Name, name, StringComparison.OrdinalIgnoreCase)
                                    ? $" names a file whose assembly is {binary.Value.Name}, which MSBuild passes over"
                                : null;
                            if (reason is not null)
                            {
                                problems.Add(subject + reason + ", so the store fence cannot place what the reference resolves to");
                                break;
                            }

                            name = binary!.Value.Name;
                            named = full;
                            binaries.Add((subject, name, binary.Value.References));
                        }

                        assemblyReferences.Add((file, subject, name!, named));

                        var matched = projects.Keys.Where(project => string.Equals(names[project], name, StringComparison.OrdinalIgnoreCase)).ToArray();
                        if (matched.Length == 0 && files.Length == 0 && !FrameworkAssembly(name!))
                            problems.Add(subject + " names an assembly the repository does not build and the shared framework does not ship, so the "
                                + "store fence cannot place it");
                        found.Add((subject, matched));
                        break;
                    }

                    default:
                    {
                        var matched = projects.Keys.Where(project => string.Equals(packageIds[project], include, StringComparison.OrdinalIgnoreCase)).ToArray();
                        if (matched.Length == 0 && include.StartsWith("Harborline.", StringComparison.OrdinalIgnoreCase))
                            problems.Add(subject + " names a Harborline package the repository does not build, so the store fence cannot see whether "
                                + "it reaches Forms");
                        found.Add((subject, matched));
                        break;
                    }
                }
            }

            return found;
        }

        // A property whose name says it names an MSBuild file to import (CustomAfterMicrosoftCommonTargets,
        // BeforeMicrosoftNETSdkTargets, DirectoryBuildPropsPath, ImportDirectoryBuildProps and the like).
        static bool NamesImport(string property) => property.Contains("Props", StringComparison.OrdinalIgnoreCase)
            || property.Contains("Targets", StringComparison.OrdinalIgnoreCase) || property.Contains("ExtensionsPath", StringComparison.OrdinalIgnoreCase)
            || property.StartsWith("Import", StringComparison.OrdinalIgnoreCase);

        // The properties that steer where ResolveAssemblyReference looks for an assembly reference, or that add one by name: the
        // search list and the switches the SDK builds it from (Microsoft.NET.Sdk.props), the extensions it takes as assemblies,
        // the framework directories it searches (GetReferenceAssemblyPaths) and the references it adds by name
        // (ResolveAssemblyReferences, both in Microsoft.Common.CurrentVersion.targets). The scan reads the SDK's default search
        // list, so any of them, set anywhere, is refused.
        static bool SteersReferences(string property) => property.StartsWith("AssemblySearchPath", StringComparison.OrdinalIgnoreCase)
            || new[]
            {
                "AllowedReferenceAssemblyFileExtensions", "TargetFrameworkDirectory", "TargetFrameworkRootPath", "TargetFrameworkFallbackSearchPaths",
                "TargetPlatformWinMDLocation", "WinFXAssemblyDirectory", "AdditionalExplicitAssemblyReferences",
                "AdditionalLibPaths", "CompilerResponseFile", "_TargetFrameworkDirectories", "DesignTimeFacadeDirectoryRoots", "AddModules",
            }.Contains(property, StringComparer.OrdinalIgnoreCase);

        // The properties that name the build, classify a test project or set a reference from a task are read only when literal
        // and set where the scan can see them; anything else is refused.
        void Properties(string file, XDocument document, bool shared)
        {
            foreach (var element in document.Descendants())
            {
                var name = element.Name.LocalName;
                var twice = element.Attributes().GroupBy(attribute => attribute.Name.LocalName, StringComparer.OrdinalIgnoreCase)
                    .Where(group => group.Count() > 1).Select(group => string.Join("/", group.Select(attribute => attribute.Name.LocalName))).ToArray();
                if (twice.Length > 0)
                    problems.Add($"{Relative(file)}: {name} {string.Join(", ", twice)} is one attribute given in more than one case, so the store "
                        + "fence cannot tell which value MSBuild reads");
                if (ElementIs(element.Parent, "PropertyGroup"))
                {
                    var value = element.Value.Trim();
                    var subject = $"{Relative(file)}: {name} {value}";
                    var names = ElementIs(element, "AssemblyName", "PackageId");
                    if (ElementIs(element, "IsTestProject") && !string.Equals(value, "true", StringComparison.OrdinalIgnoreCase)
                        && !string.Equals(value, "false", StringComparison.OrdinalIgnoreCase))
                        problems.Add(subject + " is not a literal true or false, so the store fence cannot tell whether it marks a test project");
                    else if (names && shared)
                        problems.Add(subject + " is set in a shared MSBuild file, so it names projects the store fence cannot list");
                    else if (names && (Conditional(element) || !Literal(value)))
                        problems.Add(subject + " is conditional, expanded, listed or a wildcard, so the store fence cannot tell what the project builds");
                    else if (SteersReferences(name))
                        problems.Add(subject + " changes where MSBuild looks for an assembly reference, or adds one by name, so the store fence "
                            + "cannot place what a reference resolves to");
                }
                else if (ElementIs(element.Parent, "ItemGroup") && ElementIs(element, "DesignTimeFacadeDirectories", "AddModules", "DesignTimeFacadeDirectoryRoots"))
                    problems.Add($"{Relative(file)}: {name} {AttributeOf(element, "Include")?.Value.Trim()} adds a compiler input or framework directory MSBuild searches "
                        + "for an assembly reference, so the store fence cannot place what a reference resolves to");
                else if (ElementIs(element, "Output"))
                {
                    var target = (AttributeOf(element, "ItemName")?.Value ?? AttributeOf(element, "PropertyName")?.Value ?? string.Empty).Trim();
                    if (target.Contains("Reference", StringComparison.OrdinalIgnoreCase)
                        || new[] { "IsTestProject", "AssemblyName", "PackageId", "None", "Content", "DesignTimeFacadeDirectories" }
                            .Contains(target, StringComparer.OrdinalIgnoreCase)
                        || NamesImport(target) || SteersReferences(target))
                        problems.Add($"{Relative(file)}: Output {target} is set by a task while the build runs, which the store fence cannot read");
                }
            }
        }

        // The files each file imports directly. Each import is resolved once, so each refusal is reported once.
        var imports = new Dictionary<string, string[]>(StringComparer.Ordinal);
        string[] Imports(string file)
        {
            if (imports.TryGetValue(file, out var known)) return known;
            imports[file] = [];
            var found = new List<string>();
            var directory = Path.GetDirectoryName(file)!;
            foreach (var import in Document(file)?.Descendants().Where(element => ElementIs(element, "Import")
                || (ElementIs(element.Parent, "PropertyGroup") && NamesImport(element.Name.LocalName))) ?? [])
            {
                if (AttributeOf(import, "Sdk") is not null) continue;
                var property = !ElementIs(import, "Import");
                var written = property ? import.Value.Trim() : AttributeOf(import, "Project")?.Value ?? string.Empty;
                var subject = $"{Relative(file)}: {import.Name.LocalName} {written}";

                // MSBuild imports a property's file from its own targets, so only a path anchored to the file that sets the
                // property, or to the project, names a file the scan can find.
                if (property && !written.StartsWith("$(MSBuildThisFileDirectory)", StringComparison.OrdinalIgnoreCase)
                    && !(projects.ContainsKey(file) && written.StartsWith("$(MSBuildProjectDirectory)", StringComparison.OrdinalIgnoreCase)))
                {
                    problems.Add(subject + " is not a path anchored to the file that sets it, so the store fence cannot resolve the file it imports");
                    continue;
                }

                var path = written.Replace("$(MSBuildThisFileDirectory)", directory + "/", StringComparison.OrdinalIgnoreCase);
                if (projects.ContainsKey(file)) path = path.Replace("$(MSBuildProjectDirectory)", directory, StringComparison.OrdinalIgnoreCase);
                if (path.Length == 0 || Expanded(path) || path.IndexOfAny(['*', '?', ';']) >= 0)
                {
                    problems.Add(subject + " is expanded, listed or a wildcard, so the store fence cannot resolve the file it imports");
                    continue;
                }

                var full = Path.GetFullPath(Path.Combine(directory, path.Replace('\\', '/')));
                if (!InRepository(full))
                {
                    problems.Add(subject + " is outside the repository, so the store fence cannot read the references it adds");
                    continue;
                }

                if (!File.Exists(full))
                {
                    // MSBuild skips a conditional import whose condition is false; Exists on the very path imports nothing.
                    var condition = AttributeOf(import, "Condition")?.Value;
                    if (condition is not null && string.Equals(Compact(condition), Compact($"Exists('{written}')"), StringComparison.Ordinal))
                        continue;
                    problems.Add(subject + " names a file that does not exist, so the store fence cannot read the references it adds");
                    continue;
                }

                found.Add(full);
            }

            return imports[file] = found.ToArray();
        }

        static string Compact(string text) => string.Concat(text.Where(character => !char.IsWhiteSpace(character)));

        // A file and everything its imports reach, followed transitively; the visited set ends a cycle.
        HashSet<string> Closure(string file)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal) { file };
            var pending = new Queue<string>([file]);
            while (pending.TryDequeue(out var next))
            {
                foreach (var imported in Imports(next))
                    if (seen.Add(imported)) pending.Enqueue(imported);
            }

            return seen;
        }

        var edges = new Dictionary<string, string[]>(StringComparer.Ordinal);
        foreach (var (project, document) in projects)
            edges[project] = References(project, document, shared: false).SelectMany(reference => reference.Targets).ToArray();

        // Every .props and .targets file in the repository, and every file any import reaches, whatever its extension.
        var shared = new HashSet<string>(MsBuildFiles(root, "*.props").Concat(MsBuildFiles(root, "*.targets")), StringComparer.Ordinal);
        foreach (var file in projects.Keys.Concat(shared.ToArray()))
            shared.UnionWith(Closure(file).Where(reached => !string.Equals(reached, file, StringComparison.Ordinal)));

        // Every project from which Forms can be reached, walked backwards along the edges from Forms until nothing new is added.
        // The set is complete before any project is asked about, so no answer depends on the order of the questions, and a
        // cycle cannot leave a project marked as not reaching Forms.
        var referrers = edges.SelectMany(edge => edge.Value.Select(target => (Target: target, Source: edge.Key)))
            .ToLookup(edge => edge.Target, edge => edge.Source, StringComparer.Ordinal);
        var reaching = new HashSet<string>(StringComparer.Ordinal) { forms };
        var frontier = new Queue<string>([forms]);
        while (frontier.TryDequeue(out var reached))
        {
            foreach (var source in referrers[reached])
                if (reaching.Add(source)) frontier.Enqueue(source);
        }

        bool Reaches(string project) => reaching.Contains(project);

        foreach (var file in shared.Order(StringComparer.Ordinal))
        {
            if (Document(file) is not { } document) continue;
            foreach (var (subject, targets) in References(file, document, shared: true))
            {
                if (targets.Any(target => Reaches(target)))
                    problems.Add(subject + " reaches Forms from a shared MSBuild file, which applies to projects the store fence cannot list");
            }
        }

        foreach (var (project, document) in projects)
            Properties(project, document, shared: false);
        foreach (var file in shared.Order(StringComparer.Ordinal))
        {
            if (Document(file) is { } document) Properties(file, document, shared: true);
        }

        // The non-Harborline packages the repository pins by a literal PackageVersion; a third-party package is trusted here as a
        // package reference is, since only a Harborline package could carry the store.
        var pinned = new HashSet<string>(shared.Where(file => file == Full("Directory.Packages.props"))
            .SelectMany(file => Document(file)?.Descendants().Where(element => ElementIs(element, "PackageVersion")
                && ElementIs(element.Parent, "ItemGroup") && !Conditional(element)
                && Literal(AttributeOf(element, "Version")?.Value.Trim() ?? string.Empty)) ?? [])
            .Select(element => AttributeOf(element, "Include")?.Value.Trim() ?? string.Empty)
            .Where(id => Literal(id) && Plain(id)), StringComparer.OrdinalIgnoreCase);

        // ResolveAssemblyReference offers each reference every Content and None item before its HintPath or the framework
        // ({CandidateAssemblyFiles} leads the SDK's search list), and takes an assembly file that carries the reference's name.
        // The SDK's default items take files under the project's folder, so every assembly file there, whatever the default
        // items leave out, and every assembly file a Content or None item names, is read as a prebuilt file when it carries the
        // name of one of the project's assembly references and is not the file that reference names. An item that could name an
        // assembly file but is expanded, listed or a wildcard is refused.
        string[] assemblyExtensions = [".dll", ".exe", ".winmd"];
        bool AssemblyFile(string path) => assemblyExtensions.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase);
        var everyFile = new EnumerationOptions { RecurseSubdirectories = true, AttributesToSkip = 0, IgnoreInaccessible = false };
        foreach (var project in projects.Keys)
        {
            var read = Reads(project);
            var declared = assemblyReferences.Where(reference => read.Contains(reference.File)).ToArray();
            if (declared.Length == 0) continue;
            var directory = Path.GetDirectoryName(project)!;
            var candidates = new HashSet<string>(Directory.EnumerateFiles(directory, "*", everyFile).Where(AssemblyFile).Select(Path.GetFullPath),
                StringComparer.Ordinal);
            foreach (var file in read.Order(StringComparer.Ordinal))
            {
                foreach (var item in Document(file)?.Descendants().Where(element => ElementIs(element.Parent, "ItemGroup")
                    && ElementIs(element, "Content", "None")) ?? [])
                {
                    var subject = $"{Relative(file)}: {item.Name.LocalName} {AttributeOf(item, "Include")?.Value.Trim()}";
                    var include = AttributeOf(item, "Include")?.Value;
                    if (include?.Contains(';') == true)
                    {
                        problems.Add(subject + " is a list of candidate files the store fence cannot place");
                        continue;
                    }
                    foreach (var entry in Entries(include))
                    {
                        var extension = Path.GetExtension(entry);
                        if (!Expanded(entry) && extension.Length > 0 && extension.IndexOfAny(['*', '?']) < 0 && !AssemblyFile(entry)) continue;
                        var full = Literal(entry) ? Path.GetFullPath(Path.Combine(directory, entry.Replace('\\', '/'))) : null;
                        var reason = full is null ? " is expanded, listed or a wildcard"
                            : !InRepository(full) ? " names a file outside the repository"
                            : null;
                        if (reason is not null)
                            problems.Add(subject + reason + $" and could name an assembly file MSBuild offers the assembly references of {Relative(project)}, "
                                + "so the store fence cannot place what they resolve to");
                        else if (File.Exists(full)) candidates.Add(full!);
                    }
                }
            }

            foreach (var candidate in candidates.Order(StringComparer.Ordinal))
            {
                if (ReadAssembly(candidate) is not { } binary) continue;
                foreach (var reference in declared.Where(reference => string.Equals(reference.Name, binary.Name, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(reference.Named, candidate, StringComparison.Ordinal)))
                    binaries.Add(($"{reference.Subject} (in {Relative(project)}, offered {Relative(candidate)})", binary.Name, binary.References));
            }
        }

        // A prebuilt assembly is not built from the repository, so the fence does not scan its code. It passes only when it is
        // not a copy of something that reaches Forms and every assembly it references is built here without reaching Forms,
        // ships with the shared framework, or is a pinned third-party package.
        foreach (var (subject, name, references) in binaries)
        {
            string[] Named(string assembly) => projects.Keys.Where(project => string.Equals(names[project], assembly, StringComparison.OrdinalIgnoreCase)).ToArray();
            var reasons = new List<string>();
            if (Named(name).Any(project => Reaches(project)))
                reasons.Add($"is a prebuilt {name}, which reaches Forms");
            foreach (var reference in references)
            {
                var placed = Named(reference);
                if (placed.Any(project => Reaches(project)))
                    reasons.Add($"uses {reference}, which reaches Forms");
                else if (placed.Length == 0 && !FrameworkAssembly(reference) && !pinned.Contains(reference))
                    reasons.Add($"uses {reference}, which the store fence cannot place");
            }

            if (reasons.Count > 0)
                problems.Add(subject + " resolves to a prebuilt assembly whose code the store fence does not scan, and it "
                    + string.Join(" and ", reasons));
        }

        foreach (var host in hosts.Keys)
        {
            if (!projects.ContainsKey(Full(host)))
                problems.Add($"{host}: listed as a test host but no longer exists");
            else if (!Reaches(Full(host)))
                problems.Add($"{host}: listed as a test host but no longer reaches Forms");
        }

        string? Nearest(string project, string fileName)
        {
            for (var directory = Path.GetDirectoryName(project); directory is not null; directory = Path.GetDirectoryName(directory))
            {
                if (!string.Equals(directory, root, StringComparison.Ordinal) && !InRepository(directory)) return null;
                var candidate = Path.Combine(directory, fileName);
                if (File.Exists(candidate)) return Path.GetFullPath(candidate);
            }

            return null;
        }

        // The files a project reads: its own, the nearest Directory.Build.props and Directory.Build.targets, and their imports.
        HashSet<string> Reads(string project) => new[] { project, Nearest(project, "Directory.Build.props"), Nearest(project, "Directory.Build.targets") }
            .OfType<string>()
            .SelectMany(Closure)
            .ToHashSet(StringComparer.Ordinal);

        static bool Conditional(XElement element) => element.AncestorsAndSelf().Any(ancestor =>
            AttributeOf(ancestor, "Condition") is not null || ElementIs(ancestor, "Choose", "Target"));
        static bool IsTrue(XElement element) => string.Equals(element.Value.Trim(), "true", StringComparison.OrdinalIgnoreCase);
        static bool NamesTestSdk(XElement element, string attribute, StringComparer comparer) => ElementIs(element.Parent, "ItemGroup") && ElementIs(element, "PackageReference")
            && Entries(AttributeOf(element, attribute)?.Value).Contains("Microsoft.NET.Test.Sdk", comparer);
        bool IsTestProject(string project)
        {
            var marked = projects[project].Descendants().Any(element => !Conditional(element)
                && (NamesTestSdk(element, "Include", StringComparer.Ordinal) || (ElementIs(element.Parent, "PropertyGroup") && ElementIs(element, "IsTestProject") && IsTrue(element))));
            if (!marked) return false;
            return !Reads(project).SelectMany(file => Document(file)?.Descendants() ?? []).Any(element =>
                (ElementIs(element.Parent, "PropertyGroup") && ElementIs(element, "IsTestProject") && !IsTrue(element))
                || NamesTestSdk(element, "Remove", StringComparer.OrdinalIgnoreCase));
        }

        var production = projects.Keys
            .Where(project => Reaches(project) && !IsTestProject(project) && !hosts.ContainsKey(Relative(project)))
            .ToList();

        // The loader's build output is what the fence loads, so each production project must be in the loader's references,
        // and no other project there may build the same assembly name.
        var loaded = new HashSet<string>(StringComparer.Ordinal);
        void Load(string project)
        {
            if (!edges.TryGetValue(project, out var next)) return;
            foreach (var reference in next)
                if (loaded.Add(reference)) Load(reference);
        }

        Load(Full(loaderProject));
        foreach (var project in production.Where(project => !loaded.Contains(project)))
            problems.Add($"{Relative(project)}: reaches Forms but {loaderProject} does not reference it, so the store fence cannot load it");
        foreach (var twins in loaded.GroupBy(project => names[project], StringComparer.OrdinalIgnoreCase).Where(group => group.Count() > 1))
        {
            if (!twins.Any(production.Contains)) continue;
            foreach (var project in twins)
                problems.Add($"{Relative(project)}: builds {twins.Key}, as "
                    + string.Join(" and ", twins.Where(other => other != project).Select(Relative)) + " does, so the store fence "
                    + "cannot tell which one it loads");
        }

        return new ProjectScan(
            production.Select(project => (Relative(project), names[project])).Order().ToList(),
            problems);
    }

    // An assembly file's own name and the names it references, from its metadata; null when the file is not an assembly.
    private static (string Name, string[] References)? ReadAssembly(string file)
    {
        try
        {
            using var stream = File.OpenRead(file);
            using var image = new System.Reflection.PortableExecutable.PEReader(stream);
            if (!image.HasMetadata) return null;
            var metadata = System.Reflection.Metadata.PEReaderExtensions.GetMetadataReader(image);
            if (!metadata.IsAssembly) return null;
            return (metadata.GetString(metadata.GetAssemblyDefinition().Name),
                metadata.AssemblyReferences.Select(handle => metadata.GetString(metadata.GetAssemblyReference(handle).Name)).ToArray());
        }
        catch (BadImageFormatException)
        {
            return null;
        }
    }

    private static string? Property(XDocument document, string name)
        => document.Descendants().Where(element => ElementIs(element.Parent, "PropertyGroup") && ElementIs(element, name)).Select(element => element.Value.Trim()).LastOrDefault();

    // MSBuild compares element, item type, metadata and property names, and attribute names, without regard to case.
    private static bool ElementIs(XElement? element, params string[] names)
        => element is not null && names.Contains(element.Name.LocalName, StringComparer.OrdinalIgnoreCase);

    private static XAttribute? AttributeOf(XElement element, string name)
        => element.Attributes().FirstOrDefault(attribute => string.Equals(attribute.Name.LocalName, name, StringComparison.OrdinalIgnoreCase));

    // An item's metadata of one name, as MSBuild reads it: from child elements and from an attribute of that name.
    private static string[] Metadata(XElement item, string name)
        => [.. item.Elements().Where(element => ElementIs(element, name)).Select(element => element.Value.Trim()),
            .. AttributeOf(item, name) is { } attribute ? [attribute.Value.Trim()] : Array.Empty<string>()];

    private static IEnumerable<string> MsBuildFiles(string directory, string pattern)
    {
        foreach (var file in Directory.EnumerateFiles(directory, pattern)) yield return Path.GetFullPath(file);
        foreach (var child in Directory.EnumerateDirectories(directory))
        {
            if (Path.GetFileName(child) is "node_modules" or "bin" or "obj" or ".git" or "StrykerOutput") continue;
            foreach (var file in MsBuildFiles(child, pattern)) yield return file;
        }
    }

    // A type and the state machines and closures the compiler nests in it, as Assembly.GetTypes lists them.
    private static IEnumerable<Type> WithNested(Type type)
        => type.GetNestedTypes(BindingFlags.Public | BindingFlags.NonPublic).SelectMany(WithNested).Prepend(type);

    private static List<(string Caller, string Method, string Member)> WritingCalls(IEnumerable<Type> types)
    {
        var contract = typeof(IFormDefinitionStore);
        var scanned = types.ToArray();
        var implementations = Implementations(contract, scanned);
        var calls = new List<(string, string, string)>();
        foreach (var type in scanned)
        {
            var owner = UserType(type);
            if (ExemptStores.Contains(owner.FullName!)) continue;
            foreach (var method in type.GetMethods(Declared).Cast<MethodBase>().Concat(type.GetConstructors(Declared)))
            {
                foreach (var target in CalledMethods(method))
                {
                    if (WritingMember(contract, implementations, target) is { } member)
                        calls.Add((owner.FullName!, UserMethodName(type, method), member));
                }
            }
        }

        return calls;
    }

    private const BindingFlags Declared =
        BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;

    // Every method that implements a writing member for a scanned store, keyed by module and metadata token (a constructed
    // generic method keeps its definition's token): the interface map's target, and the method of the same name and
    // parameter types on each of the store's base classes. A base class need not implement the contract itself, so a call
    // made through the base type names the base's method; this index is what ties that call back to the store.
    private static Dictionary<(Module Module, int Token), string> Implementations(Type contract, IEnumerable<Type> types)
    {
        var implementations = new Dictionary<(Module, int), string>();
        foreach (var store in types.Where(type => !type.IsInterface && contract.IsAssignableFrom(type)))
        {
            var map = store.GetInterfaceMap(contract);
            for (var index = 0; index < map.InterfaceMethods.Length; index++)
            {
                var member = map.InterfaceMethods[index];
                if (!WritingMembers.Contains(member.Name)) continue;
                implementations[(map.TargetMethods[index].Module, map.TargetMethods[index].MetadataToken)] = member.Name;
                var parameters = member.GetParameters().Select(parameter => parameter.ParameterType).ToArray();
                for (var baseType = store.BaseType; baseType is not null; baseType = baseType.BaseType)
                {
                    if (baseType.GetMethod(member.Name, Declared, parameters) is { } inherited)
                        implementations[(inherited.Module, inherited.MetadataToken)] = member.Name;
                }
            }
        }

        return implementations;
    }

    // The store member a call reaches. An UnsafeAccessor extern is followed to the member it names, on the type its first
    // parameter names: the parameter's own type, or the type an UnsafeAccessorType attribute names by string (.NET 10). If
    // that string names no loadable type, a writing member's or a write seam's name alone is enough. A write seam is named
    // with its type. Otherwise: the interface member itself, an implementation found in the index above, a class's or a
    // struct's implementation of it (the interface map covers explicit implementations), or a member of a type that
    // implements or extends the contract under a writing member's name, such as a derived interface's re-declaration. The
    // last match is by name, so it errs towards naming a call rather than missing one.
    private static string? WritingMember(Type contract, Dictionary<(Module Module, int Token), string> implementations, MethodBase target)
    {
        if (target is not MethodInfo method || method.DeclaringType is not { } declaring) return null;
        if (method.GetCustomAttribute<UnsafeAccessorAttribute>() is { Kind: UnsafeAccessorKind.Method or UnsafeAccessorKind.StaticMethod } accessor)
        {
            var name = accessor.Name ?? method.Name;
            var first = method.GetParameters().FirstOrDefault();
            var owner = first?.ParameterType;
            if (first?.GetCustomAttribute<UnsafeAccessorTypeAttribute>() is { } named)
            {
                owner = Type.GetType(named.TypeName, throwOnError: false);
                if (owner is null)
                {
                    var bare = name.Split('.')[^1];
                    return WritingMembers.Contains(bare) ? bare
                        : WriteSeams.Where(seam => seam.Member == bare).Select(seam => $"{seam.Type.Split('.')[^1]}.{seam.Member}").FirstOrDefault();
                }
            }

            if (owner is { IsByRef: true }) owner = owner.GetElementType();
            return owner?.GetMethods(Declared & ~BindingFlags.DeclaredOnly)
                .Where(candidate => candidate.Name == name)
                .Select(candidate => WritingMember(contract, implementations, candidate))
                .FirstOrDefault(member => member is not null);
        }

        if (WriteSeams.Contains((declaring.FullName ?? declaring.Name, method.Name))) return $"{declaring.Name}.{method.Name}";
        if (implementations.TryGetValue((method.Module, method.MetadataToken), out var implemented)) return implemented;
        if (!contract.IsAssignableFrom(declaring)) return null;
        if (declaring == contract) return WritingMembers.Contains(method.Name) ? method.Name : null;
        if (!declaring.IsInterface)
        {
            var map = declaring.GetInterfaceMap(contract);
            var index = Array.FindIndex(map.TargetMethods, implementation => implementation.MetadataToken == method.MetadataToken
                && implementation.Module == method.Module);
            if (index >= 0) return WritingMembers.Contains(map.InterfaceMethods[index].Name) ? map.InterfaceMethods[index].Name : null;
        }

        var simple = method.Name.Split('.')[^1];
        return WritingMembers.Contains(simple) ? simple : null;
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

        public ValueTask<FormDefinition> RestoreDraft(FormDefinition definition)
            => store.RestoreAsDraftAsync(definition.Tenant, definition.Id, definition.Version);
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

    // A base class that does not implement the contract, whose public method a derived store takes as its implementation.
    private class StoreBase
    {
        public ValueTask<FormDefinition> CreateAsync(FormDefinition schema, CancellationToken ct = default) => default;
    }

    private sealed class InheritingStore : StoreBase, IFormDefinitionStore
    {
        public ValueTask<FormDefinition> GetAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition?> GetCurrentPublishedAsync(TenantId tenant, FormDefinitionId id, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> RegisterAsync(FormDefinition schema, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> RegisterAndPublishAsync(FormDefinition schema, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> PublishAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> DeprecateAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> WithdrawAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public ValueTask<FormDefinition> RestorePackProjectionAsync(TenantId tenant, FormDefinitionId id, SemanticVersion version, CancellationToken ct = default) => default;
        public IAsyncEnumerable<FormDefinition> ListByTenantAsync(TenantId tenant, CancellationToken ct = default) => null!;
        public IAsyncEnumerable<FormDefinition> ListCurrentPublishedByTenantAsync(TenantId tenant, CancellationToken ct = default) => null!;
    }

    private sealed class InheritedStoreCaller
    {
        public static ValueTask<FormDefinition> Write(InheritingStore store, FormDefinition definition) => store.CreateAsync(definition);

        public static ValueTask<FormDefinition> WriteThroughBase(StoreBase store, FormDefinition definition) => store.CreateAsync(definition);
    }

    // The store's internal seed seam stores content without the authoring checks. Outside Forms it is reachable only by
    // reflection or UnsafeAccessor; UnsafeAccessor names the member in metadata, so the fence follows it.
    private static class SeamCaller
    {
        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "SeedLegacyRevisionForTesting")]
        private static extern void SeedLegacyRevision(InMemoryFormDefinitionStore store, FormDefinition definition);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "CreateAsync")]
        private static extern ValueTask<FormDefinition> CreateDefinition(InMemoryFormDefinitionStore store, FormDefinition schema, CancellationToken ct);

        public static void Seed(InMemoryFormDefinitionStore store, FormDefinition definition) => SeedLegacyRevision(store, definition);

        public static ValueTask<FormDefinition> Create(InMemoryFormDefinitionStore store, FormDefinition definition)
            => CreateDefinition(store, definition, default);

        // .NET 10's UnsafeAccessorType names the owner by a string, so the parameter's own type says nothing about it.
        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "SeedLegacyRevisionForTesting")]
        private static extern void SeedLegacyRevisionByTypeName(
            [UnsafeAccessorType("Harborline.Foundation.Forms.InMemoryFormDefinitionStore, Harborline.Foundation.Forms")] object store,
            FormDefinition definition);

        [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "CreateAsync")]
        private static extern ValueTask<FormDefinition> CreateOnUnloadedType(
            [UnsafeAccessorType("Acme.Unloaded.Store, Acme.Unloaded")] object store, FormDefinition schema, CancellationToken ct);

        public static void SeedByTypeName(object store, FormDefinition definition) => SeedLegacyRevisionByTypeName(store, definition);

        public static ValueTask<FormDefinition> CreateOnUnresolvedType(object store, FormDefinition definition)
            => CreateOnUnloadedType(store, definition, default);
    }
}
