// Blend gallery relay, loaded into each gallery's story preview frame (gallery/README.md, "Blend
// gallery"). It stays inert until the blend page, framing this preview from a localhost gallery
// origin, says hello. The source frame (React, at the bottom of the stack) then reports pointer,
// focus, key and scroll input; the sink frame (Blazor, on top) replays it as synthetic events at
// the same coordinates or on the same element, so hover, focus and open states match.
(() => {
  const host = window.parent
  if (host === window) return
  const blazingStory = document.currentScript?.dataset.host === 'blazing-story'
  // Blazing Story's preview reads window.parent.document, which throws when the blend page frames it
  // from another origin and stops the story rendering. Shadowing the replaceable window.parent makes
  // the preview treat itself as top-level; this relay keeps the real parent in `host`.
  if (blazingStory) {
    try {
      void host.document
    } catch {
      window.parent = window
    }
  }
  // Must match GALLERY_ORIGIN in gallery/blend/blend.mjs; tooling/tests/gallery-blend.test.mjs checks.
  const GALLERY_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):61\d\d$/
  let parentOrigin = null
  let role = null
  const send = message => host.postMessage({blend: true, ...message}, parentOrigin)

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function readIndex() {
    if (!blazingStory) return (await fetch('index.json')).json()
    // Only Blazing Story's main app answers getStoryIndex(), so boot it in a hidden same-origin frame.
    const app = Object.assign(document.createElement('iframe'), {src: './', hidden: true})
    document.body.append(app)
    try {
      for (let wait = 0; wait < 600 && !app.contentWindow.BlazingStory; wait += 1) await sleep(100)
      return await app.contentWindow.BlazingStory.getStoryIndex()
    } finally {
      app.remove()
    }
  }

  // Both hosts render the same scene markup under [data-gallery-probe]; a path below it names the
  // same element in either host. Outside the probe (portals) the element's centre point does.
  function locate(element) {
    const probe = element.closest?.('[data-gallery-probe]')
    const steps = []
    for (let node = element; probe && node !== probe; node = node.parentElement) {
      steps.unshift(`${node.localName}:nth-child(${[...node.parentElement.children].indexOf(node) + 1})`)
    }
    const box = element.getBoundingClientRect()
    return {path: probe ? ['[data-gallery-probe]', ...steps].join(' > ') : null, x: box.x + box.width / 2, y: box.y + box.height / 2}
  }
  const find = ({path, x, y}) => (path && document.querySelector(path)) || document.elementFromPoint(x, y)

  // Source side: report input to the blend page.
  const modifiers = event => ({ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey})
  const pointer = event => {
    if (role !== 'source') return
    send({type: 'input', event: {kind: 'pointer', type: event.type, clientX: event.clientX, clientY: event.clientY, button: event.button, buttons: event.buttons, ...modifiers(event)}})
  }
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'click']) window.addEventListener(type, pointer, true)
  document.addEventListener('pointerout', event => {
    if (role === 'source' && !event.relatedTarget) send({type: 'input', event: {kind: 'pointer', type: 'leave'}})
  }, true)
  window.addEventListener('focusin', event => {
    if (role === 'source') send({type: 'input', event: {kind: 'focus', target: locate(event.target)}})
  }, true)
  window.addEventListener('focusout', event => {
    if (role === 'source' && !event.relatedTarget) send({type: 'input', event: {kind: 'blur'}})
  }, true)
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, event => {
      if (role === 'source') send({type: 'input', event: {kind: 'key', type, key: event.key, code: event.code, repeat: event.repeat, ...modifiers(event)}})
    }, true)
  }
  window.addEventListener('scroll', () => {
    if (role === 'source') send({type: 'input', event: {kind: 'scroll', x: window.scrollX, y: window.scrollY}})
  }, true)

  // Sink side: replay as synthetic events.
  const COMPAT = {pointermove: 'mousemove', pointerdown: 'mousedown', pointerup: 'mouseup'}
  let hovered = null
  const ancestry = node => {
    const list = []
    for (; node; node = node.parentElement) list.push(node)
    return list
  }
  const fire = (target, type, init, bubbles = true) => {
    const Type = type.startsWith('pointer') ? PointerEvent : MouseEvent
    target.dispatchEvent(new Type(type, {bubbles, cancelable: bubbles, composed: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...init}))
  }
  function hover(target, init) {
    if (target === hovered) return
    const leaving = ancestry(hovered)
    const entering = ancestry(target)
    if (hovered) for (const type of ['pointerout', 'mouseout']) fire(hovered, type, {...init, relatedTarget: target})
    for (const node of leaving.filter(node => !entering.includes(node))) {
      for (const type of ['pointerleave', 'mouseleave']) fire(node, type, {...init, relatedTarget: target}, false)
    }
    if (target) for (const type of ['pointerover', 'mouseover']) fire(target, type, {...init, relatedTarget: hovered})
    for (const node of entering.filter(node => !leaving.includes(node)).reverse()) {
      for (const type of ['pointerenter', 'mouseenter']) fire(node, type, {...init, relatedTarget: hovered}, false)
    }
    hovered = target
  }
  function replay(event) {
    if (event.kind === 'pointer') {
      if (event.type === 'leave') return hover(null, {})
      const {kind, type, ...init} = event
      const target = document.elementFromPoint(event.clientX, event.clientY)
      hover(target, init)
      if (!target) return
      fire(target, type, init)
      if (COMPAT[type]) fire(target, COMPAT[type], init)
    }
    else if (event.kind === 'focus') find(event.target)?.focus()
    else if (event.kind === 'blur') document.activeElement?.blur()
    else if (event.kind === 'key') {
      const {kind, type, ...init} = event
      ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, {bubbles: true, cancelable: true, composed: true, ...init}))
    }
    else if (event.kind === 'scroll') window.scrollTo(event.x, event.y)
  }

  window.addEventListener('message', async event => {
    const message = event.data
    if (event.source !== host || !GALLERY_ORIGIN.test(event.origin) || message?.blend !== true) return
    if (message.type === 'hello') {
      parentOrigin = event.origin
      role = message.role
      send({type: 'ready'})
    }
    else if (parentOrigin !== event.origin) return
    else if (message.type === 'index') send({type: 'index', index: await readIndex()})
    else if (message.type === 'replay' && role === 'sink') replay(message.event)
  })
})()
