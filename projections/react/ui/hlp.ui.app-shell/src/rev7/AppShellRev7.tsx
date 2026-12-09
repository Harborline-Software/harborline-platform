import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from 'react'
import {
  REV7_PANE_RESIZE,
  REV7_SHELL_BUDGETS,
  keyRev7PaneSize,
  resetRev7PaneSize,
  resolveRev7ShellGeometry,
  setRev7PaneSize,
  validateRev7ShellId,
  type Rev7PaneResize,
  type Rev7ResizablePane,
} from './shell-layout-state'

export type AppShellRev7RailMode = 'rail' | 'no-rail' | 'settings' | 'workshop'

export interface AppShellRev7Props {
  /** Required lowercase hyphenated identifier (validated against app-shell-id-required). */
  shellId: string
  /** Extra classes on the shell root, after `hl-app-shell`. */
  className?: string
  /** Inline style, after the width variables, so it can override them. */
  style?: CSSProperties
  /** What the Navigation pane holds: the rail, nothing, or the settings or Workshop sidebar. */
  railMode?: AppShellRev7RailMode
  /** Whether the rail shows labels (the expanded width) or icons only (the compact width). */
  railLabels?: boolean
  /** Reading direction for LTR / RTL hosts. */
  dir?: 'ltr' | 'rtl'
  /** Time Machine historical/compare indicator; renders the ghost stack behind the work area. */
  past?: boolean
  /** The rail's labelled width in pixels (--hl-app-shell-rail-size-labeled). */
  railWidth?: number
  /** The Start sidebar's width in pixels (--hl-app-shell-sidebar-size). */
  navWidth?: number
  /** The End panel's width in pixels (--hl-app-shell-panel-size). */
  panelWidth?: number
  /** The Bottom panel's height in pixels (--hl-app-shell-bottom-size), written only when above zero. */
  bottomWidth?: number
  /** Force the End panel to overlay even when the measured shell has room to dock it. */
  endPanelOverlay?: boolean
  /** Pane 1: Navigation rail or layout/settings sidebar. */
  navigation?: ReactNode
  /** Pane 2: Banner top bar. */
  banner?: ReactNode
  /** Optional notice strip rendered between the Banner and the Infobar. */
  notice?: ReactNode
  /** Pane 3 (band): Infobar (Time Machine / Compare strip). */
  infobar?: ReactNode
  /** Pane 4: Start sidebar (navigator beside Main). */
  startSidebar?: ReactNode
  /** Accessible label for the Start sidebar landmark. */
  startSidebarLabel?: string
  /** Pane 5 content. The frame owns the main landmark; do not include another main landmark. */
  main?: ReactNode
  /** DOM id of the main scroll region (defaults to `v7-body`). */
  mainId?: string
  /** Ref forwarded to the `<main>` region. */
  mainRef?: Ref<HTMLElement>
  /** Pane 6: End sidebar (inline details/context rail). */
  endSidebar?: ReactNode
  /** Pane 7: End panel (docked or overlay secondary panel). */
  endPanel?: ReactNode
  /** Pane 8: Bottom panel (resizable utility/timeline strip). */
  bottomPanel?: ReactNode
  /** Menus, peek preview, palette, undo bar, or tooltips anchored to the shell root. */
  overlays?: ReactNode
  /** Optional text rendered into a single polite live region (`role="status"`). */
  liveAnnouncement?: string
  /** DOM id of the optional polite live region (defaults to `hl-shell-rev7-live`). */
  liveId?: string
  /**
   * Called when a pane's resize handle sets a new size (drag, arrows, Home, End, Enter or double-click). The frame stays
   * controlled: the host stores the size and passes it back as railWidth, navWidth, panelWidth or bottomWidth. Handles
   * render only when this is given, and only for present panes, on desktop and tablet widths.
   */
  onPaneResize?: (pane: Rev7ResizablePane, size: number) => void
  /** Called when the rail handle folds the rail to icons (false) or unfolds it (true); the host passes it back as railLabels. */
  onRailLabelsChange?: (railLabels: boolean) => void
  /** Esc ladder callback triggered when Escape reaches the shell boundary. */
  onEscape?: (event: KeyboardEvent<HTMLDivElement>) => void
  /** Optional component inspection marker. */
  'data-hl-ui'?: string
}

/**
 * Projected Harborline v7 application shell (`hlp.ui.app-shell` rev7), styled by the rev7 authority stylesheet,
 * which scopes itself to `data-revision="7"` while rev7 is staged beside rev5. Canonical semantic pane order:
 * Navigation -> Banner -> Infobar -> Start sidebar -> Main -> End sidebar -> End panel -> Bottom panel.
 */
/** A pane renders only for real content; `null`, `undefined` and booleans (from `cond && <X />`) omit it, as Blazor omits a null RenderFragment. */
const present = (node: ReactNode): boolean => node !== undefined && node !== null && typeof node !== 'boolean'

export function AppShellRev7({
  shellId,
  className,
  style,
  railMode = 'rail',
  railLabels = true,
  dir,
  past = false,
  railWidth,
  navWidth,
  panelWidth,
  bottomWidth,
  endPanelOverlay = false,
  navigation,
  banner,
  notice,
  infobar,
  startSidebar,
  startSidebarLabel = 'Start sidebar',
  main,
  mainId = 'v7-body',
  mainRef,
  endSidebar,
  endPanel,
  bottomPanel,
  overlays,
  liveAnnouncement,
  liveId = 'hl-shell-rev7-live',
  onEscape,
  onPaneResize,
  onRailLabelsChange,
  'data-hl-ui': dataHlUi = 'app-shell-rev7',
}: AppShellRev7Props) {
  validateRev7ShellId(shellId)

  const root = useRef<HTMLDivElement>(null)
  const details = useRef<HTMLDivElement>(null)
  const detailsTrigger = useRef<HTMLButtonElement>(null)
  const detailsId = useId()
  const start = useRef<HTMLDivElement>(null)
  const startTrigger = useRef<HTMLButtonElement>(null)
  const startId = useId()
  // Keep the unmeasured/SSR frame in its ordinary wide arrangement until layout supplies a width.
  const [hostWidth, setHostWidth] = useState(1920)
  const measuredWidth = useRef(hostWidth)
  const resizeFocus = useRef<{ pane: 'start' | 'end'; kind: 'content' | 'trigger' | 'close' } | null>(null)
  const [openPane, setOpenPane] = useState<'start' | 'end' | null>(null)
  useLayoutEffect(() => {
    const shell = root.current!
    // An empty/unlaid-out shell provides no measured basis (also the case in SSR and DOM-only tests).
    const measure = (width: number) => {
      if (width <= 0 || !Number.isFinite(width) || width === measuredWidth.current) return
      measuredWidth.current = width
      // Capture before hidden/removed elements can lose browser focus during the resize render.
      const active = shell.ownerDocument.activeElement
      resizeFocus.current = null
      if (active && active.closest('[data-shell-id][data-revision="7"]') === shell) {
        if (active === startTrigger.current) resizeFocus.current = { pane: 'start', kind: 'trigger' }
        else if (active === detailsTrigger.current) resizeFocus.current = { pane: 'end', kind: 'trigger' }
        else if (start.current?.contains(active)) resizeFocus.current = { pane: 'start', kind: active.parentElement === start.current && active.matches('.hl-app-shell__details-close') ? 'close' : 'content' }
        else if (details.current?.contains(active)) resizeFocus.current = { pane: 'end', kind: active.parentElement === details.current && active.matches('.hl-app-shell__details-close') ? 'close' : 'content' }
      }
      setHostWidth(width)
    }
    measure(shell.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => measure(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width))
    observer.observe(shell, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  const hasNavigation = present(navigation) && railMode !== 'no-rail'
  const hasDetails = present(endSidebar)
  const geometry = resolveRev7ShellGeometry({
    hostWidth,
    railVisible: hasNavigation,
    railLabels: railMode === 'rail' ? railLabels : true,
    railWidth: railMode === 'rail' ? railWidth : navWidth || 260,
    navWidth,
    panelWidth,
    bottomWidth,
    panelOpen: present(endPanel) && !endPanelOverlay,
  })
  const { isPhone, endSidebarMode } = geometry
  const panelOverlays = endPanelOverlay || !geometry.panelDocked
  const detailsPopover = endSidebarMode === 'popover'
  const hasStart = present(startSidebar)
  const startOpen = hasStart && isPhone && openPane === 'start'
  const endOpen = hasDetails && detailsPopover && openPane === 'end'
  const previousModes = useRef({ start: isPhone, end: detailsPopover })
  useLayoutEffect(() => {
    const modes = { start: isPhone, end: detailsPopover }
    const prior = previousModes.current
    previousModes.current = modes
    const focus = resizeFocus.current
    resizeFocus.current = null
    if (!focus || prior[focus.pane] === modes[focus.pane]) return
    const trigger = focus.pane === 'start' ? startTrigger : detailsTrigger
    const sidebar = focus.pane === 'start' ? start : details
    if (modes[focus.pane] && focus.kind === 'content') trigger.current?.focus({ preventScroll: true })
    if (!modes[focus.pane] && focus.kind !== 'content') sidebar.current?.focus({ preventScroll: true })
  }, [hostWidth, isPhone, detailsPopover])
  useLayoutEffect(() => {
    if ((openPane === 'start' && (!isPhone || !hasStart)) || (openPane === 'end' && (!detailsPopover || !hasDetails))) {
      setOpenPane(null)
    }
  }, [openPane, isPhone, hasStart, detailsPopover, hasDetails])

  const closePane = (pane: 'start' | 'end') => {
    setOpenPane(null)
    const trigger = pane === 'start' ? startTrigger : detailsTrigger
    trigger.current?.focus()
  }
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (startOpen || endOpen) {
      event.preventDefault()
      event.stopPropagation()
      closePane(startOpen ? 'start' : 'end')
    } else {
      onEscape?.(event)
    }
  }
  useLayoutEffect(() => {
    if (startOpen) start.current?.focus()
    if (endOpen) details.current?.focus()
  }, [startOpen, endOpen])

  const split = (pane: Rev7ResizablePane, size: number | undefined) =>
    onPaneResize && !isPhone ? (
      <PaneSplit
        pane={pane}
        size={size}
        railLabels={railLabels}
        apply={change => {
          if (!change) return
          if (change.size !== undefined) onPaneResize(pane, change.size)
          if (change.railLabels !== undefined && change.railLabels !== railLabels) onRailLabelsChange?.(change.railLabels)
        }}
      />
    ) : null

  return (
    <div
      ref={root}
      className={className ? `hl-app-shell ${className}` : 'hl-app-shell'}
      data-shell-id={shellId}
      data-revision="7"
      data-hl-ui={dataHlUi}
      data-rail-mode={railMode}
      data-rail-labels={railLabels ? 'true' : 'false'}
      data-past={past ? 'true' : undefined}
      dir={dir}
      data-frame={isPhone ? 'phone' : 'desktop'}
      data-end-sidebar-mode={hasDetails ? endSidebarMode : undefined}
      style={{ ...geometry.cssVars, ...style } as CSSProperties}
      onKeyDown={handleKeyDown}
    >
      {hasNavigation ? <div className="hl-app-shell__rail" data-pane="navigation">{navigation}</div> : null}
      {hasNavigation && railMode === 'rail' ? split('rail', railWidth) : null}
      <div className="hl-app-shell__main">
        {present(banner) || (hasDetails && detailsPopover) || (hasStart && isPhone) ? (
          <div className="hl-app-shell__banner" data-pane="banner">
            {banner}
            {hasStart && isPhone ? (
              <button type="button" className="hl-app-shell__details-trigger" ref={startTrigger} aria-haspopup="dialog"
                aria-controls={startId} aria-expanded={startOpen} onClick={() => startOpen ? closePane('start') : setOpenPane('start')}>
                {startSidebarLabel}
              </button>
            ) : null}
            {hasDetails && detailsPopover ? (
              <button type="button" className="hl-app-shell__details-trigger" ref={detailsTrigger} aria-haspopup="dialog"
                aria-controls={detailsId} aria-expanded={endOpen} onClick={() => endOpen ? closePane('end') : setOpenPane('end')}>
                End sidebar
              </button>
            ) : null}
          </div>
        ) : null}
        {notice}
        {present(infobar) ? <div className="hl-app-shell__infobar" data-pane="infobar">{infobar}</div> : null}
        <div className="hl-app-shell__work">
          {past ? (
            <>
              <div className="hl-app-shell__ghost" style={{ '--g': 3 } as CSSProperties} aria-hidden="true" />
              <div className="hl-app-shell__ghost" style={{ '--g': 2 } as CSSProperties} aria-hidden="true" />
              <div className="hl-app-shell__ghost" style={{ '--g': 1 } as CSSProperties} aria-hidden="true" />
            </>
          ) : null}
          <div className="hl-app-shell__snap">
            {hasStart ? (
              <div className="hl-app-shell__start-sidebar" data-pane="start-sidebar" id={startId} hidden={isPhone && !startOpen}
                role={isPhone ? 'dialog' : undefined} aria-label={isPhone ? startSidebarLabel : undefined}
                tabIndex={-1} ref={start}>
                {isPhone ? (
                  <button type="button" className="hl-app-shell__details-close" onClick={() => closePane('start')}>Back</button>
                ) : null}
                <nav aria-label={startSidebarLabel}>{startSidebar}</nav>
              </div>
            ) : null}
            {hasStart ? split('start-sidebar', navWidth) : null}
            <main ref={mainRef} tabIndex={-1} className="hl-app-shell__body" id={mainId} data-pane="main">
              {main}
            </main>
            {hasDetails ? (
              <div className="hl-app-shell__end-sidebar" data-pane="end-sidebar" id={detailsId} ref={details}
                data-popover={detailsPopover ? 'true' : undefined} hidden={detailsPopover && !endOpen}
                role={detailsPopover ? 'dialog' : undefined} aria-label={detailsPopover ? 'End sidebar' : undefined}
                tabIndex={-1}>
                {detailsPopover ? (
                  <button type="button" className="hl-app-shell__details-close" onClick={() => closePane('end')}>
                    {isPhone ? 'Back' : 'Close End sidebar'}
                  </button>
                ) : null}
                <div>{endSidebar}</div>
              </div>
            ) : null}
            {present(endPanel) && !panelOverlays ? split('end-panel', panelWidth) : null}
            {present(endPanel) ? (
              <div className="hl-app-shell__end-panel" data-pane="end-panel" data-overlay={panelOverlays ? 'true' : undefined}>
                {endPanel}
              </div>
            ) : null}
          </div>
        </div>
        {present(bottomPanel) ? split('bottom-panel', bottomWidth) : null}
        {present(bottomPanel) ? <div className="hl-app-shell__bottom-panel" data-pane="bottom-panel">{bottomPanel}</div> : null}
      </div>
      {overlays}
      {liveAnnouncement !== undefined ? (
        <div className="hl-app-shell__live" id={liveId} role="status" aria-live="polite">
          {liveAnnouncement}
        </div>
      ) : null}
    </div>
  )
}

const SPLIT_LABELS: Record<Rev7ResizablePane, string> = {
  rail: 'Resize the rail',
  'start-sidebar': 'Resize the start sidebar',
  'end-panel': 'Resize the end panel',
  'bottom-panel': 'Resize the bottom panel',
}

const HORIZONTAL_KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter']
const VERTICAL_KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']

/**
 * A pane's resize handle, the DES-0008 Harness v7 prototype's `.v7-split`: a focusable separator on the pane's edge.
 * Dragging moves the edge with the pointer (captured, as the rev5 DockDivider does); keys and double-click follow the
 * prototype's onSplitKey and reset. Every change goes to `apply`; the handle holds no size of its own.
 */
function PaneSplit({ pane, size, railLabels, apply }: { pane: Rev7ResizablePane; size: number | undefined; railLabels: boolean; apply: (change: Rev7PaneResize | null) => void }) {
  const drag = useRef<{ pointer: number; start: number; position: number; grow: number } | null>(null)
  const vertical = pane !== 'bottom-panel'
  const folded = pane === 'rail' && !railLabels
  const now = folded ? REV7_SHELL_BUDGETS.compactRailWidthPx : size || REV7_PANE_RESIZE[pane].def
  // Read when a drag or key starts: the direction the layout runs, an ancestor's dir included (as the rev5 DockDivider
  // reads it), and the size to start from, the host's or else the pane's rendered one (a style override can move it off
  // the default), or else the default.
  const begin = (handle: HTMLElement) => {
    const paneEl = pane === 'rail' || pane === 'start-sidebar' ? handle.previousElementSibling : handle.nextElementSibling
    const rect = paneEl?.getBoundingClientRect()
    const rendered = (vertical ? rect?.width : rect?.height) || 0
    const rtl = getComputedStyle(handle).direction === 'rtl'
    return { rtl, size: size || rendered || REV7_PANE_RESIZE[pane].def }
  }
  // The rail and Start sidebar grow away from their start edge, the End and Bottom panels away from their end edge.
  const growFor = (rtl: boolean) => (pane === 'rail' || pane === 'start-sidebar' ? 1 : -1) * (vertical && rtl ? -1 : 1)
  const at = (event: PointerEvent) => (vertical ? event.clientX : event.clientY)
  const end = () => { drag.current = null }
  return (
    <div
      className="hl-app-shell__split"
      data-split={pane}
      role="separator"
      tabIndex={0}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={SPLIT_LABELS[pane]}
      aria-valuemin={folded ? REV7_SHELL_BUDGETS.compactRailWidthPx : REV7_PANE_RESIZE[pane].min}
      aria-valuemax={REV7_PANE_RESIZE[pane].max}
      aria-valuenow={now}
      title="Drag to resize · double-click to reset"
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture?.(event.pointerId)
        const { rtl, size: start } = begin(event.currentTarget)
        drag.current = { pointer: event.pointerId, start: folded ? now : start, position: at(event), grow: growFor(rtl) }
      }}
      onPointerMove={event => {
        const d = drag.current
        if (!d || d.pointer !== event.pointerId) return
        const change = setRev7PaneSize(pane, d.start + d.grow * (at(event) - d.position), railLabels)
        apply(change)
        // As in the prototype, a fold or unfold redraws the rail, so the drag ends there.
        if (change?.railLabels !== undefined) end()
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => apply(resetRev7PaneSize(pane))}
      onKeyDown={event => {
        // Bare keys along the handle's axis only; a Mod chord belongs to the shell, as on the rev5 DockDivider.
        if (event.ctrlKey || event.metaKey || event.altKey || !(vertical ? HORIZONTAL_KEYS : VERTICAL_KEYS).includes(event.key)) return
        event.preventDefault()
        const { rtl, size: start } = begin(event.currentTarget)
        apply(keyRev7PaneSize(pane, { size: start, railLabels, key: event.key, shiftKey: event.shiftKey, rtl }))
      }}
    />
  )
}
