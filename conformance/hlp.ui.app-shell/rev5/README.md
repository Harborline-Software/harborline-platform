# Separately executable V5 coverage

The canonical entry is V7. The retained V5 implementation is exercised explicitly
by React `AppShellRev5` aliases and Blazor `Components.Layout.Legacy.HarborlineAppShell`
aliases. These checks do not qualify the V7 browser surface or the full Harness app.
Run after the repository-pinned frozen dependency setup, under the normal host lane.

From the repository root, run the existing React V5 tests independently:

```sh
pnpm --dir projections/react/ui/hlp.ui.button exec vitest run --config ../hlp.ui.app-shell/vitest.config.ts --root ../hlp.ui.app-shell src/__tests__/AppShell.native.test.tsx src/__tests__/AppShell.chrome.test.tsx src/__tests__/AppShell.chrome.conformance.test.tsx src/__tests__/AppShell.dock.conformance.test.tsx src/__tests__/AppShell.dividers.test.tsx src/__tests__/AppShell.panel-chrome.test.tsx src/__tests__/AppShell.persistence.test.tsx src/__tests__/AppShell.performance.test.tsx
```

Run the existing Blazor V5 classes independently with the pinned SDK and audited restore:

```sh
dotnet test projections/blazor/ui/hlp.ui.button.tests/Harborline.UIAdapters.Blazor.Tests.csproj --configuration Release -p:NuGetAudit=true --filter 'FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellTests|FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellDividerTests|FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellLifecycleTests|FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellPanelChromeTests|FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellPerformanceTests|FullyQualifiedName~Harborline.UIAdapters.Blazor.Tests.AppShellPersistenceTests'
```

## Oracle mapping and limits

| Retained V5 concern | Executable coverage | Independent oracle |
| --- | --- | --- |
| Landmark, workspace and navigation state | React native; Blazor AppShellTests | Literal landmarks, IDs and input state |
| Divider sizes, key handling, reset and pane ordering | React dividers; Blazor AppShellDividerTests | Shared divider fixture, literal key expectations |
| Adaptive dock, panel bodies and declared chrome | React dock/chrome conformance; Blazor AppShellTests and AppShellPanelChromeTests | Shared chrome/dock fixtures and declared boundaries |
| Persistence and lifecycle | React persistence; Blazor AppShellPersistenceTests and AppShellLifecycleTests | Seeded storage and explicit lifecycle transitions |
| Maximum fixture rerender | React performance; Blazor AppShellPerformanceTests | 256 items, 96 updates and one navigation subtree |

These native tests are not evidence of browser hit geometry, continuous pointer
capture, computed contrast or focus visibility. The V7 versions of those browser
oracles remain in `gallery/tests/tests/gallery.spec.ts`, and ordinary entry/callback
checks remain in `gallery/tests/tests/app-shell-v7-cutover.spec.ts`. The former V5
browser block was recovered verbatim in the durable recovery evidence; it is not
represented as a runnable browser suite against retired ordinary V5 story routes.
No tests are skipped by this separation. Fresh execution receipts are required.
