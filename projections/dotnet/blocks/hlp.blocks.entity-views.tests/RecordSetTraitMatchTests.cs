using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetTraitMatchTests
{
    [Theory]
    [InlineData("trait", "1.0.0", "sha256:abc", true)]
    [InlineData("other", "1.0.0", "sha256:abc", false)]
    [InlineData("trait", "2.0.0", "sha256:abc", false)]
    [InlineData("trait", "1.0.0", "sha256:wrong", false)]
    public void ADR0212_Decision17_records_ck_46_MembershipRequiresExactTraitRevisionAndDigest(string id, string version, string digest, bool expected)
    {
        var member = new TraitReference(id, version, []);
        Assert.Equal(expected, RecordReferenceEligibility.DeclaresExact([member], "trait", "1.0.0", "sha256:abc", (_, _) => digest));
    }
}
