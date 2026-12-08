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
            [(caller, "Create", "CreateAsync"), (caller, "Seed", "InMemoryFormDefinitionStore.SeedLegacyRevisionForTesting")],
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
                    ("hint/Acme.Hint.csproj", "Acme.Hint"),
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
            // The scan proved one project in the loader's references builds this name, so the file of that name in the
            // output is that project's build; the loaded assembly must be that file, not a same-named one from elsewhere.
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
    // project the repository builds. A test project (it references Microsoft.NET.Test.Sdk or sets IsTestProject, whatever
    // its folder is called) and a listed test host are left out; everything else is production. What the project files do
    // not settle is a problem, so the fence fails closed on it:
    //  - a reference whose Include is expanded from a property or item;
    //  - a Harborline package or assembly the repository does not build;
    //  - a project-level Import that is not a .props or .targets file in the repository (those are all read below);
    //  - a reference in a shared .props or .targets file (Directory.Build.* or an import) that is a project reference or
    //    reaches Forms, since such a file applies to projects the scan cannot list;
    //  - a production project the loader project does not reference, or whose assembly name another project in the
    //    loader's references also builds, so the loaded file could be either;
    //  - a listed test host that no longer exists or no longer reaches Forms.
    // Out of reach: a reference added under a condition the scan treats as always true is still followed, so it errs
    // towards scanning; a NuGet package from outside the repository that injects references from its own build files, a
    // reference added by a command-line property, and a test-project marker added to production code to leave the scan
    // are not seen.
    private static ProjectScan ScanProjects(string root, string formsProject, string loaderProject, IReadOnlyDictionary<string, string> hosts)
    {
        root = Path.GetFullPath(root);
        string Full(string relative) => Path.GetFullPath(Path.Combine(root, relative));
        string Relative(string full) => Path.GetRelativePath(root, full).Replace('\\', '/');
        var forms = Full(formsProject);
        Assert.True(File.Exists(forms), $"store fence could not find the Forms project at {forms}");

        var problems = new List<string>();
        var projects = MsBuildFiles(root, "*.csproj").ToDictionary(project => project, project => XDocument.Load(project), StringComparer.Ordinal);
        var names = projects.ToDictionary(entry => entry.Key,
            entry => Property(entry.Value, "AssemblyName") ?? Path.GetFileNameWithoutExtension(entry.Key), StringComparer.Ordinal);
        var packageIds = projects.ToDictionary(entry => entry.Key, entry => Property(entry.Value, "PackageId") ?? names[entry.Key],
            StringComparer.Ordinal);

        List<(string Subject, string[] Targets)> References(string file, XDocument document, bool shared)
        {
            var found = new List<(string, string[])>();
            foreach (var item in document.Descendants().Where(element => element.Name.LocalName
                is "ProjectReference" or "PackageReference" or "GlobalPackageReference" or "Reference"))
            {
                // Update and Remove change an item already declared; only Include adds one.
                if (item.Attribute("Include")?.Value is not { } include) continue;
                var kind = item.Name.LocalName;
                var subject = $"{Relative(file)}: {kind} {include}";
                if (include.Contains("$(", StringComparison.Ordinal) || include.Contains("@(", StringComparison.Ordinal)
                    || include.Contains("%(", StringComparison.Ordinal))
                {
                    problems.Add(subject + " is expanded from a property or item, which the store fence cannot resolve statically");
                    continue;
                }

                if (kind == "ProjectReference")
                {
                    if (shared)
                        problems.Add(subject + " sits in a shared MSBuild file, whose item paths resolve against each importing project");
                    else
                        found.Add((subject, [Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file)!, include.Replace('\\', '/')))]));
                    continue;
                }

                string[] candidates = kind == "Reference"
                    ? [include.Split(',')[0].Trim(), .. item.Elements().Where(element => element.Name.LocalName == "HintPath")
                        .Select(hint => Path.GetFileNameWithoutExtension(hint.Value.Trim().Replace('\\', '/')))]
                    : [include.Trim()];
                var matched = projects.Keys
                    .Where(project => candidates.Contains(kind == "Reference" ? names[project] : packageIds[project], StringComparer.Ordinal))
                    .ToArray();
                if (matched.Length == 0 && candidates.Any(candidate => candidate.StartsWith("Harborline.", StringComparison.Ordinal)))
                    problems.Add(subject + " names a Harborline package or assembly the repository does not build, so the store fence "
                        + "cannot see whether it reaches Forms");
                found.Add((subject, matched));
            }

            return found;
        }

        var edges = new Dictionary<string, string[]>(StringComparer.Ordinal);
        foreach (var (project, document) in projects)
        {
            edges[project] = References(project, document, shared: false).SelectMany(reference => reference.Targets).ToArray();
            foreach (var import in document.Descendants().Where(element => element.Name.LocalName == "Import"))
            {
                var target = (import.Attribute("Project")?.Value ?? string.Empty)
                    .Replace("$(MSBuildThisFileDirectory)", Path.GetDirectoryName(project) + "/", StringComparison.Ordinal)
                    .Replace("$(MSBuildProjectDirectory)", Path.GetDirectoryName(project), StringComparison.Ordinal);
                var full = target.Contains("$(", StringComparison.Ordinal)
                    ? null
                    : Path.GetFullPath(Path.Combine(Path.GetDirectoryName(project)!, target.Replace('\\', '/')));
                if (full is null || !File.Exists(full) || !full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal)
                    || Path.GetExtension(full) is not (".props" or ".targets"))
                {
                    problems.Add($"{Relative(project)}: Import {import.Attribute("Project")?.Value} is not a .props or .targets file in "
                        + "the repository, so the store fence cannot read the references it adds");
                }
            }
        }

        var reaching = new Dictionary<string, bool>(StringComparer.Ordinal);
        bool Reaches(string project, HashSet<string> path)
        {
            if (string.Equals(project, forms, StringComparison.Ordinal)) return true;
            if (reaching.TryGetValue(project, out var known)) return known;
            if (!path.Add(project)) return false;
            var result = edges.TryGetValue(project, out var next) && next.Any(reference => Reaches(reference, path));
            path.Remove(project);
            return reaching[project] = result;
        }

        foreach (var shared in MsBuildFiles(root, "*.props").Concat(MsBuildFiles(root, "*.targets")))
        {
            foreach (var (subject, targets) in References(shared, XDocument.Load(shared), shared: true))
            {
                if (targets.Any(target => Reaches(target, [])))
                    problems.Add(subject + " reaches Forms from a shared MSBuild file, which applies to projects the store fence cannot list");
            }
        }

        foreach (var host in hosts.Keys)
        {
            if (!projects.ContainsKey(Full(host)))
                problems.Add($"{host}: listed as a test host but no longer exists");
            else if (!Reaches(Full(host), []))
                problems.Add($"{host}: listed as a test host but no longer reaches Forms");
        }

        static bool IsTestProject(XDocument document) => document.Descendants().Any(element =>
            (element.Name.LocalName == "PackageReference" && element.Attribute("Include")?.Value == "Microsoft.NET.Test.Sdk")
            || (element.Name.LocalName == "IsTestProject" && string.Equals(element.Value.Trim(), "true", StringComparison.OrdinalIgnoreCase)));
        var production = projects.Keys
            .Where(project => Reaches(project, []) && !IsTestProject(projects[project]) && !hosts.ContainsKey(Relative(project)))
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
        foreach (var twins in loaded.GroupBy(project => names[project], StringComparer.Ordinal).Where(group => group.Count() > 1))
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

    private static string? Property(XDocument document, string name)
        => document.Descendants().Where(element => element.Name.LocalName == name).Select(element => element.Value.Trim()).LastOrDefault();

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

    // The store member a call reaches. An UnsafeAccessor extern is followed to the member it names. A write seam is named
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
            var owner = method.GetParameters().FirstOrDefault()?.ParameterType;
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
    }
}
