using System.Text.Json;
using Harborline.Contracts.Fields;
using Json.Schema;

namespace Harborline.Kernel.SchemaValidation;

internal sealed class StructuredListIdentityKeyword(IFieldKindRuntime? runtime) : IKeywordHandler
{
    internal const string KeywordName = "x-harborline-row-identities";
    public string Name => KeywordName;
    public object ValidateKeywordValue(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.True || runtime is not IStructuredListRuntime validator)
            throw new ArgumentException("Structured row identities require the field runtime.");
        return validator;
    }
    public KeywordEvaluation Evaluate(KeywordData data, EvaluationContext context)
    {
        var refusals = ((IStructuredListRuntime)data.Value!).ValidateRowIdentities(context.Instance, context.InstanceLocation.ToString());
        return new KeywordEvaluation { Keyword = Name, IsValid = refusals.Count == 0,
            ContributesToValidation = true, Error = refusals.Count == 0 ? null : JsonSerializer.Serialize(refusals) };
    }
    public void BuildSubschemas(KeywordData data, BuildContext context) { }
}
