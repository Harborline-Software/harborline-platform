using System.Text.Json;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms.Models;
using Xunit;
using static Harborline.Foundation.Forms.Engine.Tests.FormEngineOrchestrationTests;

namespace Harborline.Foundation.Forms.Engine.Tests;

public sealed class FormSubmissionStampTests
{
    private static readonly TenantId Tenant = new("stamp-tenant");

    [Fact]
    public async Task Forms_ck_11_stored_submission_has_the_server_submitter_and_both_times()
    {
        var harness = await Harness.CreateAsync(scopeTenant: Tenant);
        using var candidate = JsonDocument.Parse("""{"name":"Ada"}""");
        var deviceCapture = Now.AddDays(-30).ToOffset(TimeSpan.FromHours(-5));
        var receipt = await harness.Engine.SubmitAsync(new(harness.Definition.Id, candidate, "skewed")
        {
            CapturedAt = deviceCapture,
        });

        var stored = Assert.IsType<Persistence.FormSubmissionRecord>(await harness.Store.GetAsync(Tenant, receipt.InstanceId));
        Assert.Equal("alice", stored.ActorId);
        Assert.Equal(Guid.Parse("11111111-1111-1111-1111-111111111111"), stored.PartyId);
        Assert.Equal(Now, stored.SubmittedAt);
        Assert.Equal(Now, receipt.SubmittedAt);
        Assert.True(deviceCapture.EqualsExact(stored.CapturedAt));
        Assert.True(deviceCapture.EqualsExact(receipt.CapturedAt));
    }

    [Fact]
    public async Task Capture_defaults_to_commit_time_and_replay_keeps_the_first_stamps()
    {
        var harness = await Harness.CreateAsync(scopeTenant: Tenant);
        using var candidate = JsonDocument.Parse("""{"name":"Ada"}""");
        var first = await harness.Engine.SubmitAsync(new(harness.Definition.Id, candidate, "replay"));
        var replay = await harness.Engine.SubmitAsync(new(harness.Definition.Id, candidate, "replay")
        {
            CapturedAt = Now.AddDays(10),
        });

        Assert.Equal(first.InstanceId, replay.InstanceId);
        Assert.Equal(Now, first.CapturedAt);
        Assert.Equal(Now, replay.CapturedAt);
        Assert.Equal(Now, replay.SubmittedAt);
        var stored = Assert.IsType<Persistence.FormSubmissionRecord>(await harness.Store.GetAsync(Tenant, replay.InstanceId));
        Assert.Equal(Now, stored.CapturedAt);
        Assert.Equal((1, 1, 0, 1), await harness.Store.CountsAsync());
    }

    [Fact]
    public async Task Audit_projection_capture_uses_its_own_utc_clock_not_the_devices_capture_evidence()
    {
        var harness = await Harness.CreateAsync(scopeTenant: Tenant, definitionFactory: (schema, tenant) =>
        {
            var form = Harness.CreateDefinition(schema, tenant);
            return form with
            {
                Overlay = form.Overlay with
                {
                    Aspects = new AspectOverlay(new ClassificationAspect(
                        [new Tag(FormEngine.CapturePolicySystem, "capture-as-shown")])),
                },
            };
        });
        using var candidate = JsonDocument.Parse("""{"name":"Ada"}""");
        var deviceCapture = Now.AddDays(-30).ToOffset(TimeSpan.FromHours(-5));
        var receipt = await harness.Engine.SubmitAsync(new(harness.Definition.Id, candidate, "audit-snapshot")
        {
            CapturedAt = deviceCapture,
        });

        using var audit = JsonDocument.Parse(Assert.Single(harness.State.Audits.Values).Payload);
        var snapshot = audit.RootElement.GetProperty("snapshot").GetProperty("capturedAt").GetDateTimeOffset();
        Assert.True(Now.EqualsExact(snapshot));
        Assert.True(deviceCapture.EqualsExact(receipt.CapturedAt));
    }


    [Theory]
    [InlineData("submitter")]
    [InlineData("submitted_at")]
    public async Task K3_candidate_stamp_override_is_named_and_commits_nothing(string field)
    {
        var harness = await Harness.CreateAsync(scopeTenant: Tenant);
        using var candidate = JsonDocument.Parse(JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["name"] = "Ada",
            [field] = null,
        }));
        var error = await Assert.ThrowsAsync<FormEngineStampOverrideException>(async () =>
            await harness.Engine.SubmitAsync(new(harness.Definition.Id, candidate, "invalid")));
        Assert.Equal("form.engine.stamp-override", error.Code);
        Assert.Equal(field, error.Field);
        Assert.Equal((0, 0, 0, 0), await harness.Store.CountsAsync());
        Assert.Empty(harness.Projection.Delivered);
    }
}
