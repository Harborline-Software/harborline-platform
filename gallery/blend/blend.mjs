// Pure helpers for the blended gallery page. The page imports this module in the browser and
// tooling/tests/gallery-blend.test.mjs imports it in Node.

// Origins allowed to talk to the blend page and the preview relays: the localhost gallery ports
// (6106 React, 6107 Blazor, 6108 blend, and side-by-side runs on other 61xx ports).
export const GALLERY_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):61\d\d$/

export const isGalleryOrigin = origin => GALLERY_ORIGIN.test(origin)

// Pairs the two hosts' story indexes by component title plus story name. Story ids differ
// between hosts (React names the export, Blazing Story slugs the story name).
export function pairStories(reactIndex, blazorIndex) {
  const byKey = index => new Map(Object.values(index.entries)
    .filter(entry => entry.type === 'story')
    .map(entry => [`${entry.title}\u0000${entry.name}`, entry]))
  const react = byKey(reactIndex)
  const blazor = byKey(blazorIndex)
  const order = (a, b) => a.title.localeCompare(b.title) || a.name.localeCompare(b.name)
  const pairs = []
  const reactOnly = []
  for (const [key, entry] of react) {
    const match = blazor.get(key)
    if (match) pairs.push({title: entry.title, name: entry.name, react: entry.id, blazor: match.id})
    else reactOnly.push({title: entry.title, name: entry.name, react: entry.id})
  }
  const blazorOnly = [...blazor].filter(([key]) => !react.has(key))
    .map(([, entry]) => ({title: entry.title, name: entry.name, blazor: entry.id}))
  return {pairs: pairs.sort(order), reactOnly: reactOnly.sort(order), blazorOnly: blazorOnly.sort(order)}
}

// The sidebar tree, as Storybook draws it: the first title segment is the group, the rest names
// the component, and each component lists its stories. Order follows the input.
export function groupPairs(pairs) {
  const groups = new Map()
  for (const pair of pairs) {
    const [first, ...rest] = pair.title.split('/')
    const group = rest.length ? first : ''
    const component = rest.length ? rest.join('/') : first
    if (!groups.has(group)) groups.set(group, new Map())
    const components = groups.get(group)
    if (!components.has(component)) components.set(component, [])
    components.get(component).push(pair)
  }
  return [...groups].map(([group, components]) => ({group, components: [...components].map(([name, stories]) => ({name, stories}))}))
}

// Rec. 709 luminance weights, the ones CSS grayscale() uses.
const LUMA = [0.2126, 0.7152, 0.0722]

// Cyan/Yellow mode tints each layer's ink. The page draws it as filter: grayscale(1) invert(1) under
// a multiply-blended tint, because Chrome ignores SVG url() filters on iframes; this is the same
// map as one feColorMatrix: tint * ink, with ink = 1 - luminance, so paper goes black and strokes
// take the tint. Summed with plus-lighter, strokes present in both layers show #80ff80.
export const TINTS = {react: [0, 0.5, 0.5], blazor: [0.5, 0.5, 0]}

export function inkMatrix(tint) {
  const row = weight => [...LUMA.map(luma => -weight * luma), 0, weight]
  return [...row(tint[0]), ...row(tint[1]), ...row(tint[2]), 0, 0, 0, 1, 0]
}

// An feColorMatrix applied to one RGBA pixel (channels 0..1).
export function applyMatrix(values, pixel) {
  return [0, 1, 2, 3].map(row => {
    const r = values.slice(row * 5, row * 5 + 5)
    return Math.min(1, Math.max(0, r[0] * pixel[0] + r[1] * pixel[1] + r[2] * pixel[2] + r[3] * pixel[3] + r[4]))
  })
}

// mix-blend-mode: plus-lighter for two opaque pixels.
export const plusLighter = (bottom, top) => bottom.map((channel, index) => Math.min(1, channel + top[index]))

export const toHex = pixel => `#${pixel.slice(0, 3).map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`
