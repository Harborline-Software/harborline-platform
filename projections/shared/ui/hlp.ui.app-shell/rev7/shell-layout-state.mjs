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
  detailsWidth = 280,
  detailsGap = 12,
  detailsClear = 24,
  detailsLane = 520,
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
