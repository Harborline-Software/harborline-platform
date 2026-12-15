using System.Text.RegularExpressions;
using System.Xml.Linq;
using Xunit;
using Xunit.Abstractions;

namespace Harborline.Architecture.Tests;

public sealed partial class EndpointPackageConventionTests(ITestOutputHelper output)
{
    [Fact]
    [Trait("Ticket", "T-1249")]
    public void Platform_route_declarations_live_in_endpoint_packages_and_return_a_group()
    {
        DirectoryInfo? root = new(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "repository.yaml"))) root = root.Parent;
        Assert.NotNull(root);
        var projections = Path.Combine(root.FullName, "projections");
        var projects = ProductionFiles(projections, "*.csproj")
            .GroupBy(path => Path.GetDirectoryName(path)!, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.Select(ReadProject).ToArray(), StringComparer.OrdinalIgnoreCase);
        var findings = new List<string>();
        var declarationCount = 0;
        var extensionCount = 0;
        foreach (var file in ProductionFiles(projections, "*.cs"))
        {
            var text = File.ReadAllText(file);
            if (!text.Contains("IEndpointRouteBuilder", StringComparison.Ordinal)) continue;
            var project = FindOwner(Path.GetDirectoryName(file)!, projects);
            var inspected = Inspect(text, project);
            declarationCount += inspected.DeclarationCount;
            extensionCount += inspected.ExtensionCount;
            findings.AddRange(inspected.Findings.Select(finding => $"{Path.GetRelativePath(root.FullName, file)}: {finding}"));
        }

        var endpointCount = projects.Values.SelectMany(group => group).Count(project => project.IsEndpoints);
        output.WriteLine($"T-1249: examined {endpointCount} endpoint project(s), {declarationCount} route declaration(s) and {extensionCount} public endpoint extension(s). No endpoint declarations means the planted cases are the executable proof.");
        Assert.True(findings.Count == 0, string.Join(Environment.NewLine, findings));
    }

    [Theory]
    [InlineData("Harborline.Foundation.Reader", true, "must be declared in an .Endpoints assembly")]
    [InlineData("Harborline.Foundation.Reader.Endpoints", false, "must reference Microsoft.AspNetCore.App")]
    [Trait("Ticket", "T-1249")]
    public void Planted_route_declaration_requires_the_project_boundary(string assembly, bool framework, string reason)
    {
        var csproj = XDocument.Parse($"""
            <Project><PropertyGroup><AssemblyName>{assembly}</AssemblyName></PropertyGroup>
            <ItemGroup>{(framework ? """<FrameworkReference Include="Microsoft.AspNetCore.App" />""" : "")}</ItemGroup></Project>
            """);
        var inspected = Inspect(
            "internal static void MapRoute(IEndpointRouteBuilder routes) { }",
            ReadProject("Harborline.Reader.Endpoints.csproj", csproj));
        Assert.Contains(reason, Assert.Single(inspected.Findings), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("IEndpointRouteBuilder")]
    [InlineData("RouteHandlerBuilder")]
    [InlineData("IEndpointConventionBuilder")]
    [InlineData("void")]
    [InlineData("RouteHandlerBuilder[]")]
    [InlineData("(RouteGroupBuilder, string)")]
    [InlineData("Task<(RouteGroupBuilder, string)>")]
    [Trait("Ticket", "T-1249")]
    public void Planted_extension_must_return_route_group_builder(string result)
    {
        var inspected = Inspect($"static public {result} MapX(this IEndpointRouteBuilder routes) {{ }}", EndpointProject);
        Assert.Equal(1, inspected.ExtensionCount);
        Assert.Contains("must return RouteGroupBuilder", Assert.Single(inspected.Findings), StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Ticket", "T-1249")]
    public void Good_qualified_extension_passes_without_counting_comments_or_ordinary_helpers()
    {
        const string source = """
            using Routes = Microsoft.AspNetCore.Routing.IEndpointRouteBuilder;
            // public static void MapNotCode(this IEndpointRouteBuilder routes) { }
            class Bindings {
                public static global::Microsoft.AspNetCore.Routing.RouteGroupBuilder MapX(
                    this Routes routes) => routes.MapGroup("");
                internal static void Configure(object options, Routes routes) { }
                const string Example = "public static void MapAlsoNotCode(this IEndpointRouteBuilder routes) {}";
            }
            """;
        var inspected = Inspect(source, EndpointProject);
        Assert.Equal(1, inspected.ExtensionCount);
        Assert.Empty(inspected.Findings);
    }

    [Fact]
    [Trait("Ticket", "T-1249")]
    public void Explicit_implementation_and_nested_parameter_attributes_are_counted()
    {
        var inspected = Inspect("""
            class Bindings {
                void IModule.Map(IEndpointRouteBuilder routes) { }
                public static RouteHandlerBuilder MapX([RoutePolicy(typeof(Policy))] this IEndpointRouteBuilder routes) => routes.MapGet("/", Handler);
            }
            """, EndpointProject);
        Assert.Equal(2, inspected.DeclarationCount);
        Assert.Equal(1, inspected.ExtensionCount);
        Assert.Contains("must return RouteGroupBuilder", Assert.Single(inspected.Findings), StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Ticket", "T-1249")]
    public void An_unclassified_route_declaration_does_not_silently_pass()
    {
        var inspected = Inspect("""
            static class Bindings {
                extension(IEndpointRouteBuilder routes) {
                    public RouteHandlerBuilder MapX() => routes.MapGet("/", Handler);
                }
            }
            """, EndpointProject);
        Assert.Contains("unclassified route declaration", Assert.Single(inspected.Findings), StringComparison.Ordinal);
    }

    private static readonly Project EndpointProject = new("Harborline.Example.Endpoints", true);

    private static Project? FindOwner(string directory, Dictionary<string, Project[]> projects)
    {
        for (var dir = new DirectoryInfo(directory); dir is not null; dir = dir.Parent)
            if (projects.TryGetValue(dir.FullName, out var group)) return group.Length == 1 ? group[0] : null;
        return null;
    }

    private static IEnumerable<string> ProductionFiles(string root, string pattern) =>
        Directory.EnumerateFiles(root, pattern, SearchOption.AllDirectories).Where(path =>
            !Path.GetRelativePath(root, path).Split(Path.DirectorySeparatorChar).Any(part =>
                part.Contains(".tests", StringComparison.OrdinalIgnoreCase)
                || part.Equals("bin", StringComparison.OrdinalIgnoreCase)
                || part.Equals("obj", StringComparison.OrdinalIgnoreCase)));

    private static Project ReadProject(string path) => ReadProject(path, XDocument.Load(path));
    private static Project ReadProject(string path, XDocument document)
    {
        var names = document.Descendants().Where(node => node.Name.LocalName == "AssemblyName")
            .Select(node => node.Value.Trim()).Distinct(StringComparer.Ordinal).ToArray();
        var assembly = names.Length == 0 ? Path.GetFileNameWithoutExtension(path) : names.Length == 1 ? names[0] : "";
        var framework = document.Descendants().Any(node => node.Name.LocalName == "FrameworkReference"
            && (string?)node.Attribute("Include") == "Microsoft.AspNetCore.App"
            && node.AncestorsAndSelf().All(item => item.Attribute("Condition") is null));
        return new(assembly, framework);
    }

    private static Inspection Inspect(string source, Project? project)
    {
        var code = NonCode().Replace(source, " ");
        var aliases = TypeAlias().Matches(code)
            .GroupBy(match => match.Groups["alias"].Value, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => group.Last().Groups["type"].Value, StringComparer.Ordinal);
        var findings = new List<string>();
        var recognized = new List<(int Start, int End)>();
        var count = 0;
        foreach (Match member in Method().Matches(code))
        {
            var list = member.Groups["parameters"];
            var parameters = Parameter().Matches(list.Value);
            if (!parameters.Any(parameter => IsType(parameter.Groups["type"].Value, "IEndpointRouteBuilder", aliases))) continue;
            recognized.Add((list.Index, list.Index + list.Length));
            var name = member.Groups["name"].Value;
            if (project is null || !project.IsEndpoints)
                findings.Add($"{name} must be declared in an .Endpoints assembly.");
            else if (!project.HasAspNetFramework)
                findings.Add($"{name} must reference Microsoft.AspNetCore.App.");

            var modifiers = member.Groups["modifiers"].Captures.Select(value => value.Value.Trim()).ToArray();
            var first = parameters.FirstOrDefault();
            if (first is null || first.Index != 0 || !first.Groups["this"].Success
                || !IsType(first.Groups["type"].Value, "IEndpointRouteBuilder", aliases)
                || !modifiers.Contains("public", StringComparer.Ordinal) || !modifiers.Contains("static", StringComparer.Ordinal)) continue;
            count++;
            if (!IsType(member.Groups["return"].Value, "RouteGroupBuilder", aliases))
                findings.Add($"{name} must return RouteGroupBuilder.");
        }
        foreach (Match marker in ParameterMarker().Matches(code))
        {
            if (IsType(marker.Groups["type"].Value, "IEndpointRouteBuilder", aliases)
                && !recognized.Any(range => marker.Index >= range.Start - 1 && marker.Index < range.End))
                findings.Add("An unclassified route declaration must use an ordinary, checkable method signature.");
        }
        return new(recognized.Count, count, findings);
    }

    private static bool IsType(string spelling, string name, Dictionary<string, string> aliases)
    {
        var type = aliases.GetValueOrDefault(spelling, spelling);
        return type == name || type == $"Microsoft.AspNetCore.Routing.{name}"
            || type == $"global::Microsoft.AspNetCore.Routing.{name}";
    }

    private sealed record Project(string AssemblyName, bool HasAspNetFramework)
    {
        internal bool IsEndpoints => AssemblyName.EndsWith(".Endpoints", StringComparison.Ordinal);
    }

    private sealed record Inspection(int DeclarationCount, int ExtensionCount, List<string> Findings);

    // The source fence reads ordinary declarations (including multiline signatures and qualified types),
    // not invocations. Endpoint composition/runtime behavior is tested by the separate endpoint slice.
    [GeneratedRegex("""//[^\r\n]*|/\*[\s\S]*?\*/|"{3,}[\s\S]*?"{3,}|@"(?:""|[^"])*"|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'""")]
    private static partial Regex NonCode();

    [GeneratedRegex(@"\busing\s+(?<alias>\w+)\s*=\s*(?<type>[\w.:]+)\s*;")]
    private static partial Regex TypeAlias();

    [GeneratedRegex(@"\b(?<modifiers>(?:public|internal|protected|private|static|async|unsafe|new|virtual|override|sealed|partial|extern|abstract)\s+)*(?<return>(?:[\w.:]+(?:\s*<[^;{}]+?>)?|\([^;{}]+?\))(?:\s*\[[,]*\])*\??)\s+(?<name>[\w.]+)(?:\s*<[\w,\s]+>)?\s*\((?<parameters>(?:[^();{}]|(?<nested>\()|(?<-nested>\)))*)(?(nested)(?!))\)\s*(?:=>|[;{]|where\b)", RegexOptions.CultureInvariant, 2000)]
    private static partial Regex Method();

    [GeneratedRegex(@"(?:^|,)\s*(?:\[[^\]]*\]\s*)*(?:(?<this>this)\s+)?(?:(?:in|out|ref|scoped|params)\s+)*(?<type>[\w.:]+)\??\s+\w+\b", RegexOptions.CultureInvariant)]
    private static partial Regex Parameter();

    [GeneratedRegex(@"(?:\(|,)\s*(?:\[[^\]]*\]\s*)*(?:this\s+)?(?:(?:in|out|ref|scoped|params)\s+)*(?<type>[\w.:]+)\??\s+\w+\s*(?=[,)=])", RegexOptions.CultureInvariant)]
    private static partial Regex ParameterMarker();
}
