# Button galleries

These private applications present the same neutral `hlp.ui.button` scenario catalog through two
framework projections:

- React Storybook: `http://127.0.0.1:6106`
- Blazor Blazing Story: `http://127.0.0.1:6107`

Run `npm run gallery:react` or `npm run gallery:blazor` from the repository root to start one
gallery, and `npm run gallery` to start both. Each command first packs the candidate npm and NuGet
artifacts and installs or restores them into the gallery. The gallery sources do not import a
projection implementation directory, use a project reference, or depend on another Harborline
checkout.

The neutral catalog in `scenarios/hlp.ui.button.json` maps every gallery state back to the shared
Button conformance fixture. It covers defaults, variants, sizes, fill modes, radii, loading,
disabled, icons, accessibility, host attributes, right-to-left content, separate light and dark
theme fixtures, and English, pseudolocale, and Arabic localization states.

Run `npm run test:gallery` for the automated gallery gate. It requires exact discovery of all 16
scenarios, an Axe scan in both projections, and 22 rendered cross-projection comparisons with no
more than a 1.5% changed-pixel ratio. The comparison captures the shared gallery probe rather than
either tool's navigation shell. The same gate verifies public-catalog translation, locale and
direction propagation, mixed-direction content, pseudolocale expansion, keyboard and focus-visible
behavior, forced colors, and light/dark token resolution, contrast, interaction states, runtime
switching, reduced motion, and 200% reflow. Forced colors is intentionally independent of the two
theme fixtures.

Both applications are verification surfaces only. The React manifest is private, the Blazor
project is non-packable, and neither is included in the public npm or NuGet artifacts. Storybook is
configured with its accessibility addon. Blazing Story is a private development dependency and is
not part of the Harborline package surface; its upstream project is
[jsakamoto/BlazingStory](https://github.com/jsakamoto/BlazingStory).

## Inspecting component events

Open the story in each gallery's full shell. Use **Actions** in React Storybook and
**Action** in Blazor Blazing Story to see public callbacks and their arguments. The
Blend gallery shows the previews, not the shells' event logs.

Every public component event should have a story that can trigger it and show the callback.
Connect the real callback to the host's native log, using synthetic example data. Don't log
an unrelated DOM event in its place. A story may also demonstrate what a caller does in
response, but the story doesn't define what the component must do after the event. Components
with no public events need no log.

The gallery browser regression checks the real panel rather than treating component
unit tests as proof that the story is wired.

## Blend gallery

`npm run gallery` also serves the blend gallery at `http://127.0.0.1:6108`, and `npm run gallery:blend` serves it alone when the other two are already running. The page needs no prepare step: `gallery/blend/index.html` frames both galleries' story previews, stacked at the same size, so one projection can be checked against the other by eye.

The story picker pairs the two story indexes by title and story name, since story ids differ between the hosts. Stories that exist in only one host are listed under the picker. The React layer sits at the bottom and takes input. The Blazor layer sits on top and ignores the pointer. A relay script in each preview (`gallery/blend/relay/blend-relay.js`, loaded by Storybook's `preview-head.html` and Blazing Story's `iframe.html`) sends React pointer, focus, key and scroll input to the page, which replays it in the Blazor frame. Hover and focus states therefore open in both layers. The relay stays inert until the blend page says hello, and it only talks to plain-http `127.0.0.1` or `localhost` origins, on whatever ports the galleries use.

The modes:

- **Blend** shows React at full opacity under Blazor at 50%, which mixes the two hosts in equal parts. The opacity sliders adjust both layers, and **Equal mix** restores the even mix.
- **Difference** applies `mix-blend-mode: difference` to the Blazor layer, so identical pixels go black and any drift shows bright.
- **Cyan/Yellow** turns each layer into ink on black: React ink is cyan (#008080) and Blazor ink is yellow (#808000). Ink present in both layers adds up to green (#80ff80), so a lone cyan or yellow edge marks drift. The page draws ink as CSS `grayscale(1) invert(1)` under a multiply-blended tint, because Chrome ignores SVG `url()` filters on iframes; `inkMatrix` in `gallery/blend/blend.mjs` models the same map as one colour matrix; the tests check the expected green against that model, not against the rendered page.
- **Side by side** places the two frames next to each other.

The left sidebar lists the paired stories the way Storybook does: groups, then components, then stories. Find components (Ctrl+K) filters by title and name, and choosing a story opens it in both layers. The URL hash names the story, so a link or a reload reopens it. The width presets are 1440 and 390. To run beside another checkout, set `HARBORLINE_GALLERY_REACT_PORT`, `HARBORLINE_GALLERY_BLAZOR_PORT` and `HARBORLINE_GALLERY_BLEND_PORT`. The runner prints the blend URL with `?react=` and `?blazor=` parameters that point at those ports. `tooling/tests/gallery-blend.test.mjs` covers the pairing, the sidebar grouping, the colour matrices and the origin check.

## Component Blueprint pages

A module that authors `specs/modules/ui/<module>/blueprint.json` gets a Blueprint folder under its component in both galleries, with one story per plate: `Platform/Card/Blueprint` holds A1 Anatomy, A2 API, A3 States, A4 Density and variants, A5 Screen sizes, B1 Usage, B2 Contract, B3 Behaviour and C1 Acceptance, beside Card's existing scenario stories. The plates are those of the block blueprints in component terms. A1 carries the full title block (module, interface revision, owner, design-review status, dependencies); the other plates carry one line naming the component.

`blueprint.json` holds only what no spec records: the anatomy parts and their selectors, what to measure, the specimen ids, keyboard prose, and edge cases. `tooling/component-blueprint.mjs` validates it and generates `gallery/blueprint/generated/<module>.json` from it and from the existing specs (interface.yaml, quality.yaml, the conformance and quality fixtures, the scenario catalog, the module catalog, the design-review record, and the React and Blazor sources). `npm run gallery:prepare` runs it, and the generated folder is not committed.

Each host renders the plate's skeleton with its own live specimens (`gallery/projections/react/src/Blueprint.tsx` with `<Component>Blueprint.stories.tsx`, and `gallery/projections/blazor/Stories/Blueprint.razor` with `<Component>Blueprint.razor` and `<Component>Blueprint.stories.razor`). One shared script, `gallery/blueprint/blueprint.js`, fills the plate, and on A1 measures the anatomy specimen from the live DOM, draws the callouts and dimension lines, and compares its numbers with the other gallery's A1, which it loads in a hidden frame. It finds the other gallery one port above Storybook (or below Blazing Story), or at the origin a `blueprintPeer` query parameter on the top page names. `gallery/tests/tests/blueprint.spec.ts` checks the folder's plate stories, the parts, the specimens, and that both hosts measure the same values.
