import '@testing-library/jest-dom/vitest'
Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string): MediaQueryList => ({ matches: false, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }) })
// jsdom has no top layer: it hides every [popover] and never matches :popover-open. Show them here; the
// fixture case user-menu.top-layer asserts the popover attribute and the showPopover call itself.
document.head.append(Object.assign(document.createElement('style'), { textContent: '[popover]{display:block!important}' }))
