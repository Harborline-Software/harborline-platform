using Harborline.Foundation.Scheduling.Services;
using Harborline.Foundation.Scheduling.Models;
using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.Calendar.Booking;
using Harborline.Blocks.Calendar.DependencyInjection;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Authorization;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Harborline.Blocks.Calendar.Tests;

public sealed class BookingInterpreterTests
{
    private static readonly TenantId Tenant = new(Fixtures.Tenant);
    private static readonly ParticipantRef Room = ParticipantRef.Asset("room-1");
    private static readonly ParticipantRef Instructor = ParticipantRef.Party("instructor-1");
    private static readonly DateTimeOffset Start = new(2026, 3, 4, 10, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset End = Start.AddMinutes(90);

    [Fact]
    [Trait("Holds", "booking-eng-1")]
    [Trait("Holds", "booking-eng-19")]
    [Trait("Holds", "booking-run-1")]
    public async Task Published_heads_and_conjunctive_buffered_candidates_survive_success_and_refusal()
    {
        var definitions = Store();
        await Publish(definitions, DefinitionKind.Bookables, "class", Fixtures.Bookable());
        await Publish(definitions, DefinitionKind.Resources, "room", Fixtures.Resource());
        await Publish(definitions, DefinitionKind.Resources, "instructor", Fixtures.Resource(b =>
        {
            b["name"] = "Different display name";
            b["setup_minutes"] = 20;
            b["cleanup_minutes"] = 5;
        }));
        await definitions.SaveDraftAsync(Fixtures.Document(DefinitionKind.Resources,
            Fixtures.Resource(b => b["setup_minutes"] = 60), "room", "2.0.0"), 2, "draft-2");
        var runtime = new Probe();
        var events = new InMemoryCalendarEventStore();
        var services = new ServiceCollection();
        services.AddSingleton<IVersionedDefinitionStore>(definitions);
        services.AddSingleton<IAvailabilityRuntime>(runtime);
        services.AddSingleton<ICalendarEventStore>(events);
        services.AddScoped<IPartyContext>(_ => new FixedRequester(Guid.NewGuid()));
        services.AddScoped<IAuthenticatedActorContext>(_ => new FixtureActor(Tenant));
        services.AddSingleton(AllocationPipeline.Create().Records);
        services.AddBlocksCalendar();
        using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        var interpreter = scope.ServiceProvider.GetRequiredService<IBookingInterpreter>();
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<ICalendarStore>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<ICalendarParticipantCalendarQuery>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<IResourceAvailabilityStore>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<ICalendarContextQuery>());
        Assert.Same(events, scope.ServiceProvider.GetRequiredService<ICalendarOccupancyCommit>());
        var suppliers = new Dictionary<string, ParticipantRef> { ["room"] = Room, ["instructor"] = Instructor };

        var success = await interpreter.Claim(Tenant, "claim-success", "class", "learner.7", suppliers, Start, End);
        Assert.True(success.Claimed);
        Assert.Equal(2, success.Events.Count);
        Assert.Equal(new[] { Instructor, Room }, runtime.Request!.Resources.Select(r => r.Resource));
        var expected = new[] {
            new BookableClaimCandidate(Instructor, new(Start.AddMinutes(-20), End.AddMinutes(5))),
            new BookableClaimCandidate(Room, new(Start.AddMinutes(-10), End.AddMinutes(15))) };
        Assert.Equal(expected, success.Candidates);

        runtime.Deny = true;
        var refused = await interpreter.Claim(Tenant, "claim-refused", "class", "learner.7", suppliers, Start, End);
        Assert.Equal("booking.claim.capacity_exhausted", refused.Refusal);
        Assert.Equal(expected, refused.Candidates);
        Assert.Empty(refused.Events);
        Assert.Equal(2, (await events.ListAsync(Tenant)).Count);
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public void A_registered_event_store_that_cannot_commit_occupancy_is_refused_rather_than_replaced()
    {
        var services = new ServiceCollection();
        services.AddSingleton<ICalendarEventStore>(new AvailabilityRuntimeTests.CountingEventStore());
        services.AddBlocksCalendar();
        using var provider = services.BuildServiceProvider();

        Assert.Throws<InvalidOperationException>(() => provider.GetRequiredService<ICalendarOccupancyCommit>());
    }

    [Fact]
    [Trait("Holds", "booking-eng-1")]
    public async Task Missing_and_draft_only_heads_and_missing_suppliers_refuse_by_identity_without_mutation()
    {
        var definitions = Store();
        var runtime = new Probe();
        var events = new InMemoryCalendarEventStore();
        var interpreter = new BookingInterpreter(definitions, AllocationPipeline.Create().Claims(runtime, events, new FixedRequester(Guid.NewGuid()), tenant: Tenant));
        await Assert.ThrowsAsync<ArgumentNullException>(() => interpreter.Claim(Tenant, "claim-null", "class", "learner.7", null!, Start, End));
        var suppliers = new Dictionary<string, ParticipantRef> { ["room"] = Room, ["instructor"] = Instructor };
        await definitions.SaveDraftAsync(Fixtures.Document(DefinitionKind.Bookables, Fixtures.Bookable(), "class"), 0, "draft");
        var missingBookable = await interpreter.Claim(Tenant, "claim-1", "class", "learner.7", suppliers, Start, End);
        Assert.Equal("class", missingBookable.UnresolvedName);
        Assert.Equal("booking.claim.requirement_unresolved", missingBookable.Refusal);
        await definitions.PublishAsync(new(Fixtures.Tenant, DefinitionKind.Bookables, "class"), "class@1.0.0", 1, "publish");
        await definitions.SaveDraftAsync(Fixtures.Document(DefinitionKind.Resources, Fixtures.Resource(), "instructor"), 0, "draft");
        var missingResource = await interpreter.Claim(Tenant, "claim-2", "class", "learner.7", suppliers, Start, End);
        Assert.Equal("instructor", missingResource.UnresolvedName);
        Assert.Equal("booking.claim.requirement_unresolved", missingResource.Refusal);
        await definitions.PublishAsync(new(Fixtures.Tenant, DefinitionKind.Resources, "instructor"), "instructor@1.0.0", 1, "publish");
        suppliers.Remove("instructor");
        var missingSupplier = await interpreter.Claim(Tenant, "claim-3", "class", "learner.7", suppliers, Start, End);
        Assert.Equal("instructor", missingSupplier.UnresolvedName);
        Assert.Equal("booking.claim.requirement_unresolved", missingSupplier.Refusal);
        Assert.Equal(0, runtime.Calls);
        Assert.Empty(await events.ListAsync(Tenant));
    }

    // ADR-0196 decisions 1–4: the claim pins the Bookable revision it read; an Allocation resolves exactly that pin, never the
    // head, so a later publication changes new claims and leaves existing Allocations on their own version. The version ids
    // are literal store fixtures ("class@1.0.0", "class@2.0.0").
    [Fact]
    [Trait("Holds", "ADR-0196")]
    [Trait("Holds", "booking-ck-16")]
    public async Task An_allocation_keeps_its_booked_version_after_publication_and_a_new_claim_takes_the_new_one()
    {
        var definitions = Store();
        await Publish(definitions, DefinitionKind.Bookables, "class", Fixtures.Bookable());
        await Publish(definitions, DefinitionKind.Resources, "room", Fixtures.Resource());
        await Publish(definitions, DefinitionKind.Resources, "instructor", Fixtures.Resource());
        var pipeline = AllocationPipeline.Create();
        var events = new InMemoryCalendarEventStore();
        var interpreter = new BookingInterpreter(definitions,
            pipeline.Claims(new Probe(), events, new FixedRequester(Guid.Parse("7a6f3c2e-0000-4000-8000-000000000007")), tenant: Tenant));
        var suppliers = new Dictionary<string, ParticipantRef> { ["room"] = Room, ["instructor"] = Instructor };

        var underV1 = await interpreter.Claim(Tenant, "claim-v1", "class", "learner.7", suppliers, Start, End);
        var v2 = Fixtures.Document(DefinitionKind.Bookables, Fixtures.Bookable(b => b["name"] = "Induction class, revised"), "class", "2.0.0");
        await definitions.SaveDraftAsync(v2, 2, "draft-2");
        await definitions.PublishAsync(v2.Key, "class@2.0.0", 3, "publish-2");
        var underV2 = await interpreter.Claim(Tenant, "claim-v2", "class", "learner.7", suppliers, Start.AddDays(1), End.AddDays(1));

        Assert.True(underV1.Claimed);
        Assert.True(underV2.Claimed);
        var booked = await AllocationAsync(pipeline, underV1.Allocation!.RecordId);
        var rebooked = await AllocationAsync(pipeline, underV2.Allocation!.RecordId);
        Assert.Equal(("class", "class@1.0.0"), (booked.BookableId, booked.BookableVersionId));
        Assert.Equal(("class", "class@2.0.0"), (rebooked.BookableId, rebooked.BookableVersionId));

        // A retry of the v1 operation after v2 published pins v2, so its intent is not the first claim's: Records refuses it
        // rather than replaying, and nothing new is written.
        var retry = await interpreter.Claim(Tenant, "claim-v1", "class", "learner.7", suppliers, Start, End);
        Assert.Equal(BookableClaimCodes.AllocationRefused, retry.Refusal);
        Assert.Equal("records.write.replay_conflict", retry.AllocationRefusal!.Code);
        Assert.Equal(2, (await pipeline.Reopen().ReadCommittedAsync(Fixtures.Tenant, 0)).Count);

        // The head is now v2; the v1 Allocation still resolves v1, by its pin alone.
        var pinned = await interpreter.ResolveAllocationAsync(Tenant, booked);
        Assert.Equal("class@1.0.0", pinned!.Document.VersionId);
        Assert.Equal("Induction class", JsonNode.Parse(pinned.Document.BodyJson)!["name"]!.GetValue<string>());
        Assert.Equal("class@2.0.0", (await interpreter.ResolveAllocationAsync(Tenant, rebooked))!.Document.VersionId);

        // A pin that is missing or names no published revision is unresolved: it never falls back to the head.
        Assert.Null(await interpreter.ResolveAllocationAsync(Tenant, booked with { BookableVersionId = "" }));
        Assert.Null(await interpreter.ResolveAllocationAsync(Tenant, booked with { BookableId = "" }));
        Assert.Null(await interpreter.ResolveAllocationAsync(Tenant, booked with { BookableVersionId = "class@9.9.9" }));
        Assert.Null(await interpreter.ResolveAllocationAsync(new TenantId("globex"), booked));
        await Assert.ThrowsAsync<ArgumentNullException>(() => interpreter.ResolveAllocationAsync(Tenant, null!));

        // Eligibility is evaluated against the newly read head before an Allocation write is attempted.
        var v3 = Fixtures.Document(DefinitionKind.Bookables,
            Fixtures.Bookable(b => b["duration_intervals_minutes"] = new JsonArray(30)), "class", "3.0.0");
        await definitions.SaveDraftAsync(v3, 4, "draft-3");
        await definitions.PublishAsync(v3.Key, "class@3.0.0", 5, "publish-3");
        var invalidRetry = await interpreter.Claim(Tenant, "claim-v1", "class", "learner.7", suppliers, Start, End);
        Assert.Equal("booking.claim.window_invalid", invalidRetry.Refusal);
        Assert.Equal(2, (await pipeline.Reopen().ReadCommittedAsync(Fixtures.Tenant, 0)).Count);
    }

    private static async Task<BookingAllocation> AllocationAsync(AllocationPipeline pipeline, string recordId)
    {
        var row = await pipeline.Reopen().FindAsync(Fixtures.Tenant, recordId);
        return BookingAllocationRecord.FromBody(JsonNode.Parse(row!.Body.Span)!.AsObject());
    }

    private static InMemoryVersionedDefinitionStore Store()
    {
        var admission = BookingDefinitionAdmission.For(Fixtures.Context());
        return new(new Dictionary<DefinitionKind, DefinitionAdmission> {
            [DefinitionKind.Bookables] = admission, [DefinitionKind.Resources] = admission });
    }

    private static async Task Publish(InMemoryVersionedDefinitionStore store, DefinitionKind kind, string id, JsonObject body)
    {
        var document = Fixtures.Document(kind, body, id);
        await store.SaveDraftAsync(document, 0, "draft");
        await store.PublishAsync(document.Key, document.VersionId, 1, "publish");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task T1334_Interpreter_refuses_missing_or_mismatched_tenant_before_definition_read(bool missing)
    {
        var definitions = System.Reflection.DispatchProxy.Create<IVersionedDefinitionStore, DefinitionReadCounter>();
        var counter = (DefinitionReadCounter)definitions;
        var events = new InMemoryCalendarEventStore();
        var runtime = new Probe();
        var requester = new FixedRequester(Guid.Parse("7a6f3c2e-0000-4000-8000-000000000007"));
        var actor = new RequestActor("oidc:alice", missing ? null : new TenantId("other"));
        var claims = new BookableClaimService(runtime, events, requester, new BookingAllocationWrite(AllocationPipeline.Create().Records, events), actor);
        var interpreter = new BookingInterpreter(definitions, claims);
        var result = await interpreter.Claim(Tenant, "op", "class", "subject", new Dictionary<string, ParticipantRef>(), Start, End);
        Assert.Equal(missing ? "booking.claim.no_requester" : "booking.claim.tenant_mismatch", result.Refusal);
        Assert.Equal(0, counter.Reads);
        Assert.Equal(0, runtime.Calls);
        Assert.Empty(await events.ListAsync(Tenant));
    }

    [Fact]
    public async Task T1334_Missing_principal_refuses_before_definition_and_window_reads()
    {
        var definitions = System.Reflection.DispatchProxy.Create<IVersionedDefinitionStore, DefinitionReadCounter>();
        var counter = (DefinitionReadCounter)definitions;
        var events = new InMemoryCalendarEventStore();
        var runtime = new Probe();
        var requester = new FixedRequester(Guid.Parse("7a6f3c2e-0000-4000-8000-000000000007"));
        var claims = new BookableClaimService(runtime, events, requester, new BookingAllocationWrite(AllocationPipeline.Create().Records, events), new RequestActor("", Tenant));
        var result = await new BookingInterpreter(definitions, claims).Claim(Tenant, "op", "class", "subject", new Dictionary<string, ParticipantRef>(), Start, End);
        Assert.Equal("booking.claim.no_requester", result.Refusal);
        Assert.Equal(0, counter.Reads);
        Assert.Equal(0, runtime.Calls);
        Assert.Empty(await events.ListAsync(Tenant));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task T1334_Sentinel_or_suspended_tenant_refuses_before_reads(bool sentinel)
    {
        var definitions = System.Reflection.DispatchProxy.Create<IVersionedDefinitionStore, DefinitionReadCounter>();
        var events = new InMemoryCalendarEventStore();
        var runtime = new Probe();
        var requester = new FixedRequester(Guid.Parse("7a6f3c2e-0000-4000-8000-000000000007"));
        var actor = new InvalidTenantActor(sentinel);
        var claims = new BookableClaimService(runtime, events, requester, new BookingAllocationWrite(AllocationPipeline.Create().Records, events), actor);
        var result = await new BookingInterpreter(definitions, claims).Claim(Tenant, "op", "class", "subject", new Dictionary<string, ParticipantRef>(), Start, End);
        Assert.Equal("booking.claim.no_requester", result.Refusal);
        Assert.Equal(0, ((DefinitionReadCounter)definitions).Reads);
        Assert.Equal(0, runtime.Calls);
    }

    private sealed class InvalidTenantActor(bool sentinel) : IAuthenticatedActorContext
    {
        public string UserId => "oidc:alice";
        public IReadOnlyList<string> Roles => [];
        public Harborline.Foundation.MultiTenancy.TenantMetadata Tenant => new() { Id = sentinel ? TenantId.System : new TenantId("tenant.a"), Name = "tenant", Status = sentinel ? Harborline.Foundation.MultiTenancy.TenantStatus.Active : Harborline.Foundation.MultiTenancy.TenantStatus.Suspended };
    }

    public class DefinitionReadCounter : System.Reflection.DispatchProxy
    {
        public int Reads { get; private set; }
        protected override object? Invoke(System.Reflection.MethodInfo? targetMethod, object?[]? args)
        {
            Reads++;
            throw new InvalidOperationException("Unexpected definition read");
        }
    }

    private sealed class RequestActor(string userId, TenantId? tenant) : IAuthenticatedActorContext
    {
        public string UserId => userId;
        public IReadOnlyList<string> Roles => [];
        public Harborline.Foundation.MultiTenancy.TenantMetadata? Tenant => tenant.HasValue ? new() { Id = tenant.Value, Name = tenant.Value.Value } : null;
    }

    private sealed class Probe : IAvailabilityRuntime
    {
        public bool Deny { get; set; }
        public int Calls { get; private set; }
        public AvailabilityRequest? Request { get; private set; }
        public Task<AvailabilityAnswer> Read(TenantId tenantId, AvailabilityRequest request, CancellationToken ct = default)
        {
            Calls++;
            Request = request;
            return Task.FromResult(new AvailabilityAnswer(null, request.Resources.Select(r =>
                new ResourceAvailabilityRead(r.Resource, [], [], Deny ? 0 : 1,
                    Deny ? Unavailability.CapacityExhausted : Unavailability.None)).ToArray()));
        }
    }
}
