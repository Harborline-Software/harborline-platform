/**
 * Pure 8-pane (ADR-0200) geometry, docking, and validation primitives for hlp.ui.app-shell rev7.
 */

export type Rev7PaneId =
  | 'navigation'
  | 'banner'
  | 'infobar'
  | 'start-sidebar'
  | 'main'
  | 'end-sidebar'
  | 'end-panel'
  | 'bottom-panel'

export type Rev7EndSidebarMode = 'inline' | 'popover'

/** The panes a rev7 frame draws a resize handle for. */
export type Rev7ResizablePane = 'rail' | 'start-sidebar' | 'end-panel' | 'bottom-panel'

/** What a resize changes: the pane's new size, and for the rail whether it shows labels. */
export interface Rev7PaneResize {
  size?: number
  railLabels?: boolean
}

export interface Rev7PaneResizeKey {
  size: number
  railLabels?: boolean
  key: string
  shiftKey?: boolean
  rtl?: boolean
}

export interface Rev7ShellGeometryInput {
  hostWidth: number
  railVisible?: boolean
  railLabels?: boolean
  panelOpen?: boolean
  railWidth?: number
  navWidth?: number
  panelWidth?: number
  bottomWidth?: number
  detailsWidth?: number
  detailsGap?: number
  detailsClear?: number
  detailsLane?: number
}

export interface Rev7ShellGeometry {
  isPhone: boolean
  effectiveRailWidth: number
  panelDocked: boolean
  bodyWidth: number
  endSidebarMode: Rev7EndSidebarMode
  cssVars: Record<string, string>
}

export const REV7_SHELL_BUDGETS = Object.freeze({
  primaryCreateVisibleActions: 4,
  pinnedRailItemsDefaultMax: 8,
  panelDockMinMainPlusPanelWidthPx: 944,
  dockedPanelDefaultWidthPx: 480,
  expandedRailWidthPx: 236,
  compactRailWidthPx: 64,
  phoneBreakpointMaxPx: 640,
  qwen2bFirstDownloadApproxGb: 1.1,
  // Pane resize limits, from the DES-0008 Harness v7 prototype's SPLIT (app.js). The rail's default is
  // expandedRailWidthPx and the End panel's is dockedPanelDefaultWidthPx.
  railResizeMinWidthPx: 180,
  railResizeMaxWidthPx: 360,
  railFoldBelowWidthPx: 150,
  startSidebarDefaultWidthPx: 260,
  startSidebarMinWidthPx: 200,
  startSidebarMaxWidthPx: 440,
  endPanelMinWidthPx: 320,
  endPanelMaxWidthPx: 900,
  bottomPanelDefaultHeightPx: 220,
  bottomPanelMinHeightPx: 120,
  bottomPanelMaxHeightPx: 520,
  paneResizeStepPx: 16,
  paneResizeLargeStepPx: 64,
} as const)

const B = REV7_SHELL_BUDGETS

/** Default, min and max size of each resizable pane; the rail also folds to compact below `fold`. */
export const REV7_PANE_RESIZE: Readonly<Record<Rev7ResizablePane, { readonly def: number; readonly min: number; readonly max: number; readonly fold?: number }>> =
  Object.freeze({
    rail: Object.freeze({ def: B.expandedRailWidthPx, min: B.railResizeMinWidthPx, max: B.railResizeMaxWidthPx, fold: B.railFoldBelowWidthPx }),
    'start-sidebar': Object.freeze({ def: B.startSidebarDefaultWidthPx, min: B.startSidebarMinWidthPx, max: B.startSidebarMaxWidthPx }),
    'end-panel': Object.freeze({ def: B.dockedPanelDefaultWidthPx, min: B.endPanelMinWidthPx, max: B.endPanelMaxWidthPx }),
    'bottom-panel': Object.freeze({ def: B.bottomPanelDefaultHeightPx, min: B.bottomPanelMinHeightPx, max: B.bottomPanelMaxHeightPx }),
  })

export const REV7_PANE_ORDER: readonly Rev7PaneId[] = Object.freeze([
  'navigation',
  'banner',
  'infobar',
  'start-sidebar',
  'main',
  'end-sidebar',
  'end-panel',
  'bottom-panel',
])

const SHELL_ID_RE = /^[a-z0-9-]+$/

/** Validate that the consumer supplied a canonical lowercase hyphenated shell identifier. */
export function validateRev7ShellId(shellId: string): void {
  if (typeof shellId !== 'string' || !SHELL_ID_RE.test(shellId)) {
    throw new Error('app-shell-id-required')
  }
}

/** Determine whether a host width falls into the rev7 phone breakpoint (<= 640px). */
export function isRev7PhoneWidth(hostWidth: number): boolean {
  return Number.isFinite(hostWidth) && hostWidth <= REV7_SHELL_BUDGETS.phoneBreakpointMaxPx
}

/** Resolve rev7 pane docking, inline vs popover end-sidebar lane, and CSS geometry tokens. */
export function resolveRev7ShellGeometry({
  hostWidth,
  railVisible = true,
  railLabels = true,
  panelOpen = false,
  railWidth = REV7_SHELL_BUDGETS.expandedRailWidthPx,
  navWidth = 260,
  panelWidth = REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx,
  bottomWidth = 0,
  detailsWidth = 280,
  detailsGap = 12,
  detailsClear = 24,
  detailsLane = 520,
}: Rev7ShellGeometryInput): Rev7ShellGeometry {
  const safeHostWidth = Number.isFinite(hostWidth) ? Math.max(0, hostWidth) : 1280
  const isPhone = isRev7PhoneWidth(safeHostWidth)
  const dockCheckRailWidth =
    !railVisible || isPhone
      ? 0
      : railLabels
        ? REV7_SHELL_BUDGETS.expandedRailWidthPx
        : REV7_SHELL_BUDGETS.compactRailWidthPx
  const panelDocked =
    !isPhone && safeHostWidth - dockCheckRailWidth >= REV7_SHELL_BUDGETS.panelDockMinMainPlusPanelWidthPx

  const effectiveRailWidth =
    !railVisible || isPhone
      ? 0
      : railLabels
        ? railWidth || REV7_SHELL_BUDGETS.expandedRailWidthPx
        : REV7_SHELL_BUDGETS.compactRailWidthPx

  const effectivePanelWidth = panelWidth || REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx
  const bodyWidth = Math.max(
    0,
    safeHostWidth - effectiveRailWidth - (panelOpen && panelDocked ? effectivePanelWidth : 0),
  )
  const endSidebarMode: Rev7EndSidebarMode =
    !isPhone && bodyWidth - detailsWidth - detailsGap - detailsClear >= detailsLane ? 'inline' : 'popover'

  const cssVars: Record<string, string> = {
    '--hl-app-shell-rail-size-labeled': `${railWidth || REV7_SHELL_BUDGETS.expandedRailWidthPx}px`,
    '--hl-app-shell-sidebar-size': `${navWidth || 260}px`,
    '--hl-app-shell-panel-size': `${effectivePanelWidth}px`,
  }
  if (bottomWidth && bottomWidth > 0) {
    cssVars['--hl-app-shell-bottom-size'] = `${bottomWidth}px`
  }

  return {
    isPhone,
    effectiveRailWidth,
    panelDocked,
    bodyWidth,
    endSidebarMode,
    cssVars,
  }
}

/**
 * The prototype's splitSet: a drag to `size`. Clamps to the pane's min and max; a labelled rail dragged below its fold
 * width folds to compact (its labelled width is kept), and a folded rail dragged past it unfolds at its min.
 * Returns what changes, or null when nothing does.
 */
export function setRev7PaneSize(pane: Rev7ResizablePane, size: number, railLabels = true): Rev7PaneResize | null {
  const b = REV7_PANE_RESIZE[pane]
  if (pane === 'rail') {
    if (railLabels && size < b.fold!) return { railLabels: false }
    if (!railLabels) return size > b.fold! ? { size: b.min, railLabels: true } : null
  }
  return { size: Math.round(Math.max(b.min, Math.min(b.max, size))) }
}

/** The double-click (and Enter) reset: the pane's default size, and a folded rail unfolds. */
export function resetRev7PaneSize(pane: Rev7ResizablePane): Rev7PaneResize {
  const def = REV7_PANE_RESIZE[pane].def
  return pane === 'rail' ? { size: def, railLabels: true } : { size: def }
}

/**
 * The prototype's onSplitKey: a key on a pane's handle. Arrows along the handle's axis step 16px (64px with Shift, not
 * for the Bottom panel), Home goes to the min (the rail folds), End to the max (a folded rail unfolds there), Enter resets. Returns null for any
 * other key, so the caller leaves it alone.
 */
export function keyRev7PaneSize(
  pane: Rev7ResizablePane,
  { size, railLabels = true, key, shiftKey = false, rtl = false }: Rev7PaneResizeKey,
): Rev7PaneResize | null {
  const b = REV7_PANE_RESIZE[pane]
  const cur = pane === 'rail' && !railLabels ? B.compactRailWidthPx : size
  if (pane === 'bottom-panel') {
    if (key === 'ArrowUp' || key === 'ArrowDown') return setRev7PaneSize(pane, cur + (key === 'ArrowUp' ? 1 : -1) * B.paneResizeStepPx)
  } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const grow = (pane === 'end-panel' ? -1 : 1) * (rtl ? -1 : 1)
    const step = shiftKey ? B.paneResizeLargeStepPx : B.paneResizeStepPx
    return setRev7PaneSize(pane, cur + (key === 'ArrowRight' ? 1 : -1) * step * grow, railLabels)
  }
  if (key === 'Home') return setRev7PaneSize(pane, pane === 'rail' ? 0 : b.min, railLabels)
  // End is the max on a folded rail too, so it unfolds there rather than at the min a drag past the fold gives.
  if (key === 'End') return pane === 'rail' && !railLabels ? { size: b.max, railLabels: true } : setRev7PaneSize(pane, b.max, railLabels)
  if (key === 'Enter') return resetRev7PaneSize(pane)
  return null
}
