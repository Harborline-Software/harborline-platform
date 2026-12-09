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
        static IEnumerable<Type> Expand(Type type) => new[] { type }.Concat(type.IsGenericType ? type.GetGenericArguments().SelectMany(Expand) : []);
        foreach (var type in types)
        {
            var signatures = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly)
                .SelectMany(method => new[] { method.ReturnType }.Concat(method.GetParameters().Select(parameter => parameter.ParameterType)))
                .Concat(type.GetConstructors().SelectMany(ctor => ctor.GetParameters().Select(parameter => parameter.ParameterType)))
                .Concat(type.GetProperties().Select(property => property.PropertyType))
                .Concat(type.GetFields().Select(field => field.FieldType));
            Assert.DoesNotContain(signatures.SelectMany(Expand), exposed => forbidden.Contains(exposed.Name));
        }
    }
}
