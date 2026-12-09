using Harborline.Foundation.Scheduling.Services;
using Harborline.Foundation.Scheduling.Models;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Blocks.Calendar.Booking;


namespace Harborline.Blocks.Calendar.DependencyInjection;

/// <summary>
/// DI registration for <c>blocks-calendar</c> (temporal core S0/S1 + participation model S2).
/// </summary>
public static class CalendarServiceCollectionExtensions
{
    /// <summary>
    /// Register the calendar block's services. Idempotent via <c>TryAdd</c>; pulls in
    /// <c>foundation-scheduling</c> (the shipped <c>IRruleExpansionService</c>) — no edits to that
    /// shared package.
    /// <list type="bullet">
    ///   <item><description><b>S0/S1</b> — <see cref="ICalendarEventExpansionService"/> (EXDATE +
    ///   RECURRENCE-ID + time-of-day/tz instants) and the in-memory series/occurrence store.</description></item>
    ///   <item><description><b>S2</b> — the participant calendar-view query
    ///   (<c>EventsFor</c> / <c>OccurrencesFor</c>).</description></item>
    ///   <item><description><b>S3</b> — the availability store + expansion (the bookable supply), the
    ///   free/busy service (<c>availability − ALL occupancy</c>), the by-context query
    ///   (<c>EventsForContext</c> — the coverage-support seam), and the Direction-A booking service
    ///   (book a free slot + no-double-book).</description></item>
    /// </list>
    /// </summary>
    public static IServiceCollection AddBlocksCalendar(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);

        // Reuse the shipped RRULE expander (rule-of-three: we consume it, we do not modify it).
        services.TryAddSingleton<Harborline.Foundation.Scheduling.IRruleExpansionService, Harborline.Foundation.Scheduling.InMemoryRruleExpansionService>();

        // S0/S1 + S2
        services.TryAddSingleton<ICalendarEventExpansionService, CalendarEventExpansionService>();
        services.TryAddSingleton<ICalendarEventStore, InMemoryCalendarEventStore>();
        services.TryAddSingleton<ICalendarParticipantCalendarQuery, CalendarParticipantCalendarQuery>();

        // C1 (calendar productization #149) — the owned-calendar COLLECTION store (the demand-side
        // grouping an event belongs to; the entity that fills the CalendarId seam). In-memory default;
        // the node host overrides it with the durable NodeEfCalendarStore, exactly as for the event store.
        services.TryAddSingleton<ICalendarStore, InMemoryCalendarStore>();

        // S3 — availability + by-context + booking (Direction A)
        services.TryAddSingleton<IResourceAvailabilityStore, InMemoryResourceAvailabilityStore>();
        services.TryAddSingleton<IAvailabilityExpansionService, AvailabilityExpansionService>();
        services.TryAddSingleton<ICalendarContextQuery, CalendarContextQuery>();

        // Padding slice — the time-footprint policy (default = padding OFF / EventPadding.None). A
        // deployment opts in by registering a configured DefaultPaddingPolicy (or a richer Pack policy)
        // BEFORE calling this (TryAdd keeps the caller's registration). Free/busy + no-double-book reason
        // about the OCCUPIED interval ([start − Pre, end + Post]); the booking path seeds the default here.
        services.TryAddSingleton<IPaddingPolicy>(_ => new DefaultPaddingPolicy(EventPadding.None));

        // CALENDAR-LAYERS — shared (supply-side) calendars + subscriptions + the resolver, and the
        // pluggable detail-visibility policy (fail-closed owner-only default; a host registers a
        // grant-backed policy to widen visibility to authorized principals — see
        // IEventDetailVisibilityPolicy).
        services.TryAddSingleton<ISharedCalendarStore, InMemorySharedCalendarStore>();
        services.TryAddSingleton<ICalendarSubscriptionStore, InMemoryCalendarSubscriptionStore>();
        services.TryAddSingleton<ISharedCalendarResolver, SharedCalendarResolver>();
        services.TryAddSingleton<IEventDetailVisibilityPolicy, OwnerOnlyEventDetailVisibilityPolicy>();

        // T-626 — FreeBusyService is the one composition site: it serves both the free/busy query and the
        // availability substrate contract (IAvailabilityRuntime), and the booking gate reads through the
        // latter. One instance behind both interfaces so the view and the gate cannot disagree.
        services.TryAddSingleton<FreeBusyService>();
        services.TryAddSingleton<IFreeBusyService>(sp => sp.GetRequiredService<FreeBusyService>());
        services.TryAddSingleton<IAvailabilityRuntime>(sp => sp.GetRequiredService<FreeBusyService>());
        // T-568 — BookingService is SCOPED, not singleton: it reads the requester from the host's
        // request-bound IPartyContext (the kernel's authenticated context), which the host registers; a
        // singleton would capture one request's principal for every booking.
        services.TryAddScoped<IBookingService, BookingService>();
        // T-606 — a claim writes its Allocation through the host's Records create (RecordWriteOperation, registered by the
        // host with its access gate and store) with the occupancy joined to the same execution. The occupancy commit is the
        // registered event store's own, so the claim's events and the store every reader uses cannot diverge.
        services.TryAddSingleton<ICalendarOccupancyCommit>(sp =>
            sp.GetRequiredService<ICalendarEventStore>() as ICalendarOccupancyCommit
            ?? throw new InvalidOperationException(
                "The registered ICalendarEventStore cannot commit occupancy with an Allocation; register an ICalendarOccupancyCommit for it."));
        services.TryAddScoped<BookingAllocationWrite>();
        services.TryAddScoped<BookableClaimService>();
        services.TryAddScoped<IBookingInterpreter, BookingInterpreter>();
        return services;
    }
}
