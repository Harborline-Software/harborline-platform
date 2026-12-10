using System.Reflection;
using Harborline.Blocks.BuilderDefinitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetSurfaceTests
{
    [Fact]
    public void ADR0210_Decision4_Decision6_PublicRecordSetSurfaceExposesNoRowPorts()
    {
        var forbidden = new HashSet<string>(StringComparer.Ordinal) { "ViewRow", "ViewRowPage", "ViewGroup", "ViewQueryResult", "ViewMeasureResult", "IViewRowSource", "IRecordReadStore" };
        var types = new[] { typeof(RecordSetDefinition).Assembly, typeof(DefinitionKind).Assembly }
            .SelectMany(assembly => assembly.GetExportedTypes())
            .Where(type => type.Name.StartsWith("RecordSet", StringComparison.Ordinal)).ToArray();
        Assert.NotEmpty(types);
        var visited = new HashSet<Type>();
        var pending = new Queue<Type>(types);
        while (pending.TryDequeue(out var type))
        {
            if (!visited.Add(type)) continue;
            Assert.DoesNotContain(type.Name, forbidden);
            Assert.False(type.Name.Contains("RowSource", StringComparison.Ordinal) || type.Name.Contains("RecordRead", StringComparison.Ordinal), type.FullName);
            if (type.HasElementType && type.GetElementType() is { } element) pending.Enqueue(element);
            foreach (var argument in type.GetGenericArguments()) pending.Enqueue(argument);
            if (!types.Any(candidate => candidate.Assembly == type.Assembly) || type.IsGenericParameter) continue;
            var signatures = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly)
                .SelectMany(method => new[] { method.ReturnType }.Concat(method.GetParameters().Select(parameter => parameter.ParameterType)))
                .Concat(type.GetConstructors().SelectMany(ctor => ctor.GetParameters().Select(parameter => parameter.ParameterType)))
                .Concat(type.GetProperties().Select(property => property.PropertyType))
                .Concat(type.GetFields().Select(field => field.FieldType));
            foreach (var signature in signatures) pending.Enqueue(signature);
        }    }
}

