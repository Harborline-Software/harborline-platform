using System.Reflection;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Xunit;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>
/// Acceptance 1: telemetry keeping is its own channel (ADR-0191 decision 2). Its contract names no Records, sync,
/// backup or audit type and depends on no storage engine or OpenTelemetry SDK package. The forbidden words and the
/// allowed namespaces are the slice's own list, not read from the code under test.
/// </summary>
public sealed partial class TelemetryContractSurfaceTests
{
    private static readonly Assembly Module = typeof(ITelemetryStore).Assembly;

    private static readonly string[] ForbiddenWords = ["Record", "Records", "Sync", "Backup", "Audit"];

    [Fact]
    public void The_module_references_only_the_base_class_library()
    {
        var references = Module.GetReferencedAssemblies().Select(reference => reference.Name!).ToArray();
        Assert.NotEmpty(references);
        Assert.All(references, name => Assert.True(
            name.StartsWith("System", StringComparison.Ordinal) || name is "netstandard" or "mscorlib",
            $"Harborline.Foundation.Telemetry references {name}."));
    }

    [Fact]
    public void The_project_declares_no_package_or_project_reference()
    {
        var project = XDocument.Load(Path.Combine(FindRepositoryRoot(), "projections/dotnet/foundation/hlp.foundation.telemetry/Harborline.Foundation.Telemetry.csproj"));
        Assert.Empty(project.Descendants("PackageReference"));
        Assert.Empty(project.Descendants("ProjectReference"));
    }

    [Fact]
    public void Every_type_on_the_public_surface_is_the_modules_own_or_the_base_class_librarys()
    {
        var exported = Module.GetExportedTypes();
        Assert.Contains(typeof(ITelemetryStore), exported);
        Assert.All(exported, type => Assert.Equal("Harborline.Foundation.Telemetry", type.Namespace));

        foreach (var type in SurfaceTypes(exported))
        {
            var home = type.IsGenericType ? type.GetGenericTypeDefinition() : type;
            Assert.True(
                home.Assembly == Module || home.Namespace?.StartsWith("System", StringComparison.Ordinal) == true,
                $"{type} on the public surface comes from {home.Assembly.GetName().Name}.");
        }
    }

    [Fact]
    public void No_public_name_is_a_records_sync_backup_or_audit_name()
    {
        var exported = Module.GetExportedTypes();
        var names = exported.Select(type => type.Name)
            .Concat(exported.SelectMany(type => type.GetMembers(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly)).Select(member => member.Name))
            .Concat(exported.SelectMany(PublicMethods).SelectMany(method => method.GetParameters()).Select(parameter => parameter.Name!))
            .Concat(SurfaceTypes(exported).Select(type => type.Name))
            .ToArray();

        Assert.Contains("AppendAsync", names);
        foreach (var name in names)
        {
            var words = Words().Matches(name).Select(match => match.Value);
            Assert.False(words.Any(word => ForbiddenWords.Contains(word, StringComparer.OrdinalIgnoreCase)), $"Public name {name} names a forbidden concept.");
        }
    }

    private static IEnumerable<MethodBase> PublicMethods(Type type)
        => type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly).Cast<MethodBase>()
            .Concat(type.GetConstructors());

    private static IEnumerable<Type> SurfaceTypes(IEnumerable<Type> exported)
    {
        var flags = BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
        foreach (var type in exported)
        {
            foreach (var method in PublicMethods(type))
            {
                if (method is MethodInfo info) foreach (var part in Unwrap(info.ReturnType)) yield return part;
                foreach (var parameter in method.GetParameters()) foreach (var part in Unwrap(parameter.ParameterType)) yield return part;
            }

            foreach (var property in type.GetProperties(flags)) foreach (var part in Unwrap(property.PropertyType)) yield return part;
        }
    }

    private static IEnumerable<Type> Unwrap(Type type)
    {
        if (type.IsByRef || type.IsArray) type = type.GetElementType()!;
        yield return type;
        if (!type.IsGenericType) yield break;
        foreach (var argument in type.GetGenericArguments()) foreach (var part in Unwrap(argument)) yield return part;
    }

    private static string FindRepositoryRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            if (File.Exists(Path.Combine(directory.FullName, "Harborline.Platform.slnx"))) return directory.FullName;
        }

        throw new InvalidOperationException("Could not locate the Harborline Platform repository root.");
    }

    [GeneratedRegex("[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+")]
    private static partial Regex Words();
}
