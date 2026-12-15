using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.Forms.Engine.Authoring;
using Harborline.Foundation.Forms.Engine.Capabilities;
using Harborline.Foundation.Forms.Engine.Persistence;
using Harborline.Foundation.Forms.Engine.Projection;
using Harborline.Foundation.Forms.Engine.Security;

namespace Harborline.Foundation.Forms.Engine.DependencyInjection;

/// <summary>Selects the composition policy applied when registering Forms Engine services.</summary>
public enum FormEngineHostEnvironment
{
    /// <summary>Local development behavior.</summary>
    Development,
    /// <summary>Test-host behavior.</summary>
    Test,
    /// <summary>Production-host behavior with required attestations.</summary>
    Production
}

/// <summary>Registers Forms Engine services and its host-supplied infrastructure ports.</summary>
public static class FormEngineServiceCollectionExtensions
{
    private sealed class ProductionFieldSecurityAttestation;
    private sealed class CurrentRequestContextAttestation;
    private sealed class MacaroonCapabilityAttestation;

    private static readonly Type[] MandatoryProductionPorts =
    [
        typeof(IFormExecutionContextProvider),
        typeof(Harborline.Foundation.Forms.IFormDefinitionStore),
        typeof(Harborline.Foundation.Forms.IReuseResolver),
        typeof(Harborline.Kernel.SchemaValidation.ISchemaRegistry),
        typeof(IFormFieldSecurity),
        typeof(IFormFieldGovernanceResolver),
        typeof(IFormTenantProtectionKeyProvider),
        typeof(IFormDecryptCapabilityProvider),
        typeof(IFormSensitiveReadAudit),
        typeof(IFormSubmissionTransactionStore),
        typeof(IFormProjectionSink),
        typeof(TimeProvider),
    ];

    /// <summary>
    /// Registers the fail-closed authoring-host publication boundary,
    /// <see cref="IFormDefinitionAuthoringPublisher"/>: the only production caller of the definition
    /// store's content-writing members (<c>RegisterAsync</c>, <c>RegisterAndPublishAsync</c>,
    /// <c>CreateAsync</c>, <c>PublishAsync</c>, <c>SaveNextAsync</c>, <c>RestoreAsDraftAsync</c>,
    /// <c>RestorePackProjectionAsync</c>). The architecture test
    /// <c>FormDefinitionStoreCallerArchitectureTests</c> fails, naming the caller, when any other
    /// production type calls one (ADR-0071 decision 3, T-1187). A new writer, such as a pack install,
    /// adds its entry on the publisher.
    /// </summary>
    public static IServiceCollection AddHarborlineFormsAuthoringPublisher(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddSingleton<IFormFieldGovernanceResolver, DefaultFormFieldGovernanceResolver>();
        services.TryAddSingleton<IFormDefinitionPolicyAdmission, DefaultFormDefinitionPolicyAdmission>();
        services.TryAddScoped<IFormDefinitionAuthoringPublisher, FormDefinitionAuthoringPublisher>();
        return services;
    }

    /// <summary>Composes explicit publication facts with registered schema and read-only surface ports.</summary>
    /// <param name="provider">The caller's existing scoped provider.</param>
    /// <param name="basis">Trusted writer-supplied identities and historical environment evidence.</param>
    public static FormPublicationAssessmentContext FormPublicationContext(
        this IServiceProvider provider, FormPublicationBasis basis)
    {
        ArgumentNullException.ThrowIfNull(provider);
        ArgumentNullException.ThrowIfNull(basis);
        return new(basis, provider.GetRequiredService<Harborline.Kernel.SchemaValidation.ISchemaRegistry>(),
            provider.GetRequiredService<IFormPublishedSurfaceSource>());
    }

    /// <summary>Registers the core Forms Engine graph and validates production-only composition requirements.</summary>
    public static IServiceCollection AddHarborlineFormsEngine(
        this IServiceCollection services,
        FormEngineHostEnvironment environment,
        Action<FormEngineOptions>? configure = null)
    {
        ArgumentNullException.ThrowIfNull(services);
        var options = new FormEngineOptions();
        configure?.Invoke(options);
        options.Validate();
        if (environment == FormEngineHostEnvironment.Production)
        {
            var usesCurrentRequestContext = services.Any(row => row.ServiceType == typeof(CurrentRequestContextAttestation))
                || services.Any(row => row.ServiceType == typeof(IFormExecutionContextProvider)
                    && row.ImplementationType == typeof(CurrentFormExecutionContextProvider));
            var usesMacaroonCapabilities = services.Any(row => row.ServiceType == typeof(MacaroonCapabilityAttestation))
                || services.Any(row => row.ServiceType == typeof(IFormCapabilityVerifier)
                    && row.ImplementationType == typeof(MacaroonFormCapabilityVerifier));
            var conditionalPorts = new List<Type>();
            if (usesCurrentRequestContext)
            {
                conditionalPorts.AddRange([
                    typeof(IAuthenticatedActorContext),
                    typeof(IPrincipalPartyResolver),
                    typeof(IFormCapabilityBearerProvider),
                    typeof(IFormCapabilityVerifier),
                ]);
            }
            if (usesMacaroonCapabilities) conditionalPorts.Add(typeof(IFormCapabilityRootKeyProvider));
            var missing = MandatoryProductionPorts.Concat(conditionalPorts).Distinct()
                .Where(type => !services.Any(row => row.ServiceType == type))
                .Select(type => type.Name)
                .ToArray();
            if (missing.Length > 0)
                throw new InvalidOperationException($"Forms Engine production composition is missing mandatory providers: {string.Join(", ", missing)}.");
            if (services.Count(row => row.ServiceType == typeof(TimeProvider)) != 1)
                throw new InvalidOperationException("Forms Engine production composition requires exactly one host-supplied TimeProvider.");
            var singletonRequestPorts = usesCurrentRequestContext ? new[]
            {
                typeof(IFormExecutionContextProvider),
                typeof(IAuthenticatedActorContext),
                typeof(IFormCapabilityBearerProvider),
            }.Where(type => services.Any(row => row.ServiceType == type && row.Lifetime == ServiceLifetime.Singleton))
             .Select(type => type.Name)
             .ToArray() : [];
            if (singletonRequestPorts.Length > 0)
                throw new InvalidOperationException($"Forms Engine request-bound providers cannot be singleton: {string.Join(", ", singletonRequestPorts)}.");
            if (!services.Any(row => row.ServiceType == typeof(ProductionFieldSecurityAttestation)))
                throw new InvalidOperationException("Forms Engine production composition requires an attested governance-enforcing field-security registration.");
        }
        services.TryAddSingleton(options);
        AddSinkRecordCreationDeclarations(services);
        services.TryAddScoped<IFormEngine, FormEngine>();
        services.TryAddScoped<IFormCandidateAcceptance, FormEngine>();
        return services;
    }

    /// <summary>
    /// N1 (K9 F4): under DI the form engine and the definition store must read one declaration source.
    /// The engine falls back to its projection sink when no <see cref="Harborline.Foundation.Forms.IFormRecordCreationDeclarations"/>
    /// is registered, but a DI-built definition store has no sink to fall back to, so a sink-implemented declaration would
    /// govern submit and never publication. When the host registered no explicit port and its registered sink's
    /// implementation type (or instance) implements the port, the port is registered as that same sink, with the sink's
    /// lifetime, so both resolve it. A sink registered through a factory cannot be inspected; such a host registers the
    /// port explicitly. A singleton definition store needs a singleton sink or an explicit singleton port. Only a sink
    /// registered before <see cref="AddHarborlineFormsEngine"/> is called is seen (review L9); a host that registers its sink
    /// later registers the port explicitly.
    /// </summary>
    private static void AddSinkRecordCreationDeclarations(IServiceCollection services)
    {
        if (services.Any(row => row.ServiceType == typeof(Harborline.Foundation.Forms.IFormRecordCreationDeclarations))) return;
        var sink = services.LastOrDefault(row => row.ServiceType == typeof(IFormProjectionSink) && !row.IsKeyedService);
        if (sink is null) return;
        var declares = sink.ImplementationType is { } type
            ? typeof(Harborline.Foundation.Forms.IFormRecordCreationDeclarations).IsAssignableFrom(type)
            : sink.ImplementationInstance is Harborline.Foundation.Forms.IFormRecordCreationDeclarations;
        if (!declares) return;
        services.Add(new ServiceDescriptor(
            typeof(Harborline.Foundation.Forms.IFormRecordCreationDeclarations),
            provider => (Harborline.Foundation.Forms.IFormRecordCreationDeclarations)provider.GetRequiredService<IFormProjectionSink>(),
            sink.Lifetime));
    }

    /// <summary>Registers tenant-bound field protection and its governance resolver.</summary>
    public static IServiceCollection AddHarborlineFormsEngineTenantBoundFieldSecurity(
        this IServiceCollection services,
        FormFieldSecurityOptions options)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(options);
        ArgumentException.ThrowIfNullOrWhiteSpace(options.HostJurisdiction);
        if (services.Any(row => row.ServiceType == typeof(IFormFieldSecurity)))
            throw new InvalidOperationException("Forms Engine field security is already registered; production attestation cannot be layered over another adapter.");
        services.TryAddSingleton(options);
        services.TryAddSingleton<IFormFieldGovernanceResolver, DefaultFormFieldGovernanceResolver>();
        services.AddScoped<IFormFieldSecurity>(provider => new TenantBoundAesGcmFormFieldSecurity(
            provider.GetRequiredService<IFormTenantProtectionKeyProvider>(),
            provider.GetRequiredService<IFormDecryptCapabilityProvider>(),
            provider.GetRequiredService<IFormFieldGovernanceResolver>(),
            provider.GetRequiredService<FormFieldSecurityOptions>(),
            provider.GetRequiredService<TimeProvider>()));
        services.TryAddSingleton<ProductionFieldSecurityAttestation>();
        return services;
    }

    /// <summary>Registers the request-scoped execution-context adapter.</summary>
    public static IServiceCollection AddHarborlineFormsEngineCurrentRequestContext(
        this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddScoped<IFormExecutionContextProvider, CurrentFormExecutionContextProvider>();
        services.TryAddSingleton<CurrentRequestContextAttestation>();
        return services;
    }

    /// <summary>Registers macaroon capability verification and issuance services.</summary>
    public static IServiceCollection AddHarborlineFormsEngineMacaroonCapabilities(
        this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddScoped<IFormCapabilityVerifier, MacaroonFormCapabilityVerifier>();
        services.TryAddScoped<IFormCapabilityIssuer, MacaroonFormCapabilityIssuer>();
        services.TryAddSingleton<MacaroonCapabilityAttestation>();
        return services;
    }

    /// <summary>Registers the in-memory submission store for non-production environments.</summary>
    public static IServiceCollection AddHarborlineFormsEngineInMemorySubmissionStore(
        this IServiceCollection services,
        FormEngineHostEnvironment environment)
    {
        ArgumentNullException.ThrowIfNull(services);
        if (environment == FormEngineHostEnvironment.Production)
            throw new InvalidOperationException("The in-memory Forms Engine submission adapter is not permitted in Production.");
        services.TryAddSingleton<InMemoryFormSubmissionState>();
        services.TryAddSingleton<IFormSubmissionTransactionStore>(provider =>
            new InMemoryFormSubmissionStore(provider.GetRequiredService<InMemoryFormSubmissionState>()));
        return services;
    }

    /// <summary>Registers the configured single-process append-only journal submission store.</summary>
    public static IServiceCollection AddHarborlineFormsEngineFileSubmissionStore(
        this IServiceCollection services,
        Action<FileJournalFormSubmissionStoreOptions> configure)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(configure);
        if (services.Any(row => row.ServiceType == typeof(IFormSubmissionTransactionStore)))
            throw new InvalidOperationException("A Forms Engine submission store is already registered.");
        var options = new FileJournalFormSubmissionStoreOptions();
        configure(options);
        options.Validate();
        services.AddSingleton(options);
        services.AddSingleton<IFormSubmissionTransactionStore, FileJournalFormSubmissionStore>();
        return services;
    }
}
