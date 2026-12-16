# Ordinary V7 shell comparison

Use the unversioned App Shell entry in each gallery, `Platform/App Shell / Home shell`.
The composition starts at the canonical 236 CSS px expanded rail, Home selected,
light theme, and no auxiliary panes. Operations shell structure and the other
existing eight-pane stories retain their intentional 200px initial resize fixture.

The comparison oracle is Control DES-0008 and its Harness V7 prototype at
`dccc2ba139fb1c447094849f3d3408a8b136735d`, plus the owner's explicit 236px ruling.
The older 216px table in DES-0008 is not substituted for the accepted V7 geometry.
At 1440 × 960 CSS px, DPR 1, the prototype's measured rail is 236px and Banner 56px.
Do not port the prototype's Home body or its blue annotation labels.

With normally prepared, exact packaged galleries running on isolated ports:

```sh
REACT_GALLERY_URL=http://127.0.0.1:<react-port> \
BLAZOR_GALLERY_URL=http://127.0.0.1:<blazor-port> \
PLAYWRIGHT_JSON_OUTPUT_NAME=<durable-report.json> \
pnpm --dir gallery/tests exec playwright test app-shell-v7-cutover.spec.ts --workers=1 --retries=0
```

The Home geometry cases discover the real ordinary story ID, open its native
iframe at 1440 × 960, assert the selected state and one Main landmark, then capture
closed and open states. Only sample body content is hidden for the PNG, after the
geometry assertions. Open means End panel 480px and Bottom panel 220px; Inspector
is checked separately because its inline/popover presentation depends on the
remaining width. Metrics and screenshots are raw report attachments. The new
Home Actions cases assert `assets` and a single End-dock callback in each host's
native Actions panel. The previous 18 cutover cases remain executable unchanged
apart from sharing the story-opening helper.

For the prototype, run its documented `node build.js` from an exact archived
Control source. Use the existing `is-embed` display mode to remove demo framing,
light theme, Home, labels on, and auxiliary panes closed. For shell-only capture,
hide only `#v7-body > *`, `.v7-pbody`, and `.v7-bottom .v7-bb`; retain all pane
containers, boundaries, headers and controls. Record the actual open-pane heights;
the prototype's content-sized initial bottom is not automatically 220px. Do not
claim matching open geometry without setting and measuring that size.

## Reuse and remaining differences

Rail, search, tree/list and close glyph definitions are moved unchanged out of
both retained App Shell implementations and reused by V5 and V7. The End-panel
control mirrors the rail glyph; Bottom rotates that existing glyph. Both retain
explicit accessible button names. No SVG geometry or dependency is added.

Exact existing fixture SVG geometry is reused in both Home stories: Assets from
`gallery/projections/react/src/Breadcrumb.stories.tsx` (`AssetIcon`), People and
Vendor list from `gallery/projections/react/src/ConversationList.stories.tsx`
(`users`), and Pinned from `projections/react/ui/hlp.ui.app-shell/src/ShellRail.tsx`
(the pin shape also used in `HarborlineShellRail.razor`). These private definitions
have no shared export; the owner explicitly authorized exact scoped fixture reuse.
Both V7 workspace models accept optional decorative icon content; labels and Actions
callbacks stay unchanged. Pane controls continue using the shared AppShellIcon adapter.

House, inbox, chat, document, wrench, ticket, clipboard, shield, clock, folder and
bar-chart equivalents remain unverified and are not replaced by invented shapes.
A separate icon adapter slice can admit and expose missing equivalents. Prototype
Hanken Grotesk delivery also remains unresolved; the gallery currently falls back
through its declared font stack.

Sample workspace/account text, absence of live domain counts, and the blanked
comparison body are intentional. Schedules and Projects are included from the
owner's reference list; the pinned Control Campus Day-one fixture does not show
those two rows. The sample Search/Create/Account dialogs are local, inert content;
they do not implement the full Harness application.

[V5 remains separately executable](../rev5/README.md). Its original browser
geometry suite remains pinned to pre-cutover `c124c5415` in the preserved V5 proof.
These screenshots and focused tests do not replace full gallery/Phase4, independent
review, the separate Layers Rail investigation, or full Harness acceptance.

## End-pane header follow-up

The existing V7 header now uses the owner-measured 43px strip (y56–99 at the
comparison viewport), a 14px/500 subdued title, divider, and a quiet 32px close
button at the end edge (center x1414). The close name, SVG, callback and heading
semantics are retained. Home geometry tests reach Close Notes by Tab, check its
visible 2px outline and center hit target, and activate it with Enter. Pane toggles
use an 8px rounded pressed surface. Rail weights already match 500/600; font asset
delivery remains separate. The V7 workspace API has no count field, so no count
badges or fake surface picker are introduced.

The ea0fac7e independent review identified two Home fixture defects. Blazor now
closes the Home dock without deleting its Notes definition; the same browser
case verifies unpressed End state and reopening by both pointer and Mod+Alt+B,
without reloading. Both account buttons have an explicit visible-text-derived
accessible name, asserted before/after folding and through keyboard dialog
activation. All earlier Actions and geometry checks remain in place.
