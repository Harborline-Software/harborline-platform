# Harborline.Foundation.Telemetry

The built-in telemetry store contract ([ADR-0191](https://github.com/Harborline-Software/harborline-control/blob/main/adrs/ADR-0191-harborline-owns-built-in-telemetry-and-health-is-one-view-of-it/adr.md) decision 2, [DES-0013](https://github.com/Harborline-Software/harborline-control/blob/main/designs/DES-0013-telemetry/design.md) section 4, T-1254/telemetry-store). Telemetry is kept locally in its own bounded channel. It shares no table, backup, sync or recovery path with Records, and it never blocks or fails a Records write.

- **`ITelemetryStore`** appends a `TelemetrySample`, reads one signal for one tenant over a half-open window (`since <= timestamp < until`, oldest first), and prunes samples older than a cutoff. An append past the storage budget answers `Full` and keeps nothing.
- **`TelemetryKeeper`** is what callers use. `Keep` hands a sample to a bounded queue and returns at once. One background reader appends it. The sample is dropped and `DroppedSamples` rises by one when the queue is full, the keeper is disposed, or the store answers anything but `Stored` or throws. Reads raise the window start to now minus retention, so a sample past retention is never returned, even before the next `PruneAsync`.
- **`TelemetryKeepingOptions`** carries `Retention` and `StorageBudgetBytes`. They have **no default**: DES-0013 open ruling 4 holds the values (researched in R-0212, T-1254/retention-and-budget-defaults). `Validate` fails at startup and names each missing or non-positive option. `HandOffCapacity` defaults to 2048, the OpenTelemetry SDK batch processor's `maxQueueSize`.
- **`InMemoryTelemetryStore`** is the reference store. A sample's size is the UTF-8 bytes of its signal, its tenant id and every attribute key and value, plus 16 bytes for value and timestamp.
- **Adapters** derive their test class from the published abstract `TelemetryStoreContractTests` in `Harborline.Foundation.Telemetry.Tests` and supply `CreateStore`. The in-memory store passes it. T-1255 binds a durable adapter in the api host.

The package references only the .NET base class library: no storage engine and no OpenTelemetry SDK.
