/**
 * Pure pane geometry, docking, and validation primitives for hlp.ui.app-shell rev7.
 * Shared across React and Blazor projections so responsive pane layout never drifts.
 */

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
})

const B = REV7_SHELL_BUDGETS

/** Default, min and max size of each resizable pane; the rail also folds to compact below `fold`. */
export const REV7_PANE_RESIZE = Object.freeze({
  rail: Object.freeze({ def: B.expandedRailWidthPx, min: B.railResizeMinWidthPx, max: B.railResizeMaxWidthPx, fold: B.railFoldBelowWidthPx }),
  'start-sidebar': Object.freeze({ def: B.startSidebarDefaultWidthPx, min: B.startSidebarMinWidthPx, max: B.startSidebarMaxWidthPx }),
  'end-panel': Object.freeze({ def: B.dockedPanelDefaultWidthPx, min: B.endPanelMinWidthPx, max: B.endPanelMaxWidthPx }),
  'bottom-panel': Object.freeze({ def: B.bottomPanelDefaultHeightPx, min: B.bottomPanelMinHeightPx, max: B.bottomPanelMaxHeightPx }),
})

export const REV7_PANE_ORDER = Object.freeze([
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

export function validateRev7ShellId(shellId) {
  if (typeof shellId !== 'string' || !SHELL_ID_RE.test(shellId)) {
    throw new Error('app-shell-id-required')
  }
}

export function isRev7PhoneWidth(hostWidth) {
  return Number.isFinite(hostWidth) && hostWidth <= REV7_SHELL_BUDGETS.phoneBreakpointMaxPx
}

export function resolveRev7ShellGeometry({
  hostWidth,
  railVisible = true,
  railLabels = true,
  panelOpen = false,
  railWidth = REV7_SHELL_BUDGETS.expandedRailWidthPx,
  navWidth = 260,
  panelWidth = REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx,
  bottomWidth = 0,
  detailsWidth = 340,
  detailsGap = 0,
  detailsClear = 32,
  detailsLane = 640,
}) {
  const safeHostWidth = Number.isFinite(hostWidth) ? Math.max(0, hostWidth) : 1280
  const isPhone = isRev7PhoneWidth(safeHostWidth)
  const dockCheckRailWidth =
    !railVisible || isPhone
      ? 0
      : railLabels
        ? REV7_SHELL_BUDGETS.expandedRailWidthPx
        : REV7_SHELL_BUDGETS.compactRailWidthPx
  const panelDocked = !isPhone && safeHostWidth - dockCheckRailWidth >= REV7_SHELL_BUDGETS.panelDockMinMainPlusPanelWidthPx

  const effectiveRailWidth =
    !railVisible || isPhone
      ? 0
      : railLabels
        ? railWidth || REV7_SHELL_BUDGETS.expandedRailWidthPx
        : REV7_SHELL_BUDGETS.compactRailWidthPx

  const effectivePanelWidth = panelWidth || REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx
  const bodyWidth = Math.max(0, safeHostWidth - effectiveRailWidth - (panelOpen && panelDocked ? effectivePanelWidth : 0))
  const endSidebarMode =
    !isPhone && bodyWidth - detailsWidth - detailsGap - detailsClear >= detailsLane ? 'inline' : 'popover'

  const cssVars = {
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
 * Returns what changes, `{ size?, railLabels? }`, or null when nothing does.
 */
export function setRev7PaneSize(pane, size, railLabels = true) {
  const b = REV7_PANE_RESIZE[pane]
  if (pane === 'rail') {
    if (railLabels && size < b.fold) return { railLabels: false }
    if (!railLabels) return size > b.fold ? { size: b.min, railLabels: true } : null
  }
  return { size: Math.round(Math.max(b.min, Math.min(b.max, size))) }
}

/** The double-click (and Enter) reset: the pane's default size, and a folded rail unfolds. */
export function resetRev7PaneSize(pane) {
  const def = REV7_PANE_RESIZE[pane].def
  return pane === 'rail' ? { size: def, railLabels: true } : { size: def }
}

/**
 * The prototype's onSplitKey: a key on a pane's handle. Arrows along the handle's axis step 16px (64px with Shift, not
 * for the Bottom panel), Home goes to the min (the rail folds), End to the max (a folded rail unfolds there), Enter resets. Returns null for any
 * other key, so the caller leaves it alone.
 */
export function keyRev7PaneSize(pane, { size, railLabels = true, key, shiftKey = false, rtl = false }) {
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

/** Derive the default End dock without evicting or reordering any open panel. */
export function resolveRev7EndDock(openPanels, availableHeight) {
  const panes = []
  for (let i = 0; i < openPanels.length; i += 2) {
    const pair = openPanels.slice(i, i + 2)
    panes.push({
      panels: pair.map(panel => panel.id),
      equalShares: pair.map(() => 1),
      scrolls: pair.reduce((height, panel) => height + panel.minHeight, 0) > availableHeight,
    })
  }
  return panes
}

// DES-0008 §6: each derived additional pane starts at 300px; include its 1px divider.
export function resolveRev7EndDockWidth(panelCount, primaryWidth) {
  const primary = primaryWidth || B.dockedPanelDefaultWidthPx
  const extra = Math.max(0, Math.ceil(panelCount / 2) - 1) * 301
  return { primary, width: Math.min(B.endPanelMaxWidthPx, primary + extra), extra }
}
