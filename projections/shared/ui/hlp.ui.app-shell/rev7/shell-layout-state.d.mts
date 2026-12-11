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

export const REV7_SHELL_BUDGETS: {
  readonly primaryCreateVisibleActions: 4
  readonly pinnedRailItemsDefaultMax: 8
  readonly panelDockMinMainPlusPanelWidthPx: 944
  readonly dockedPanelDefaultWidthPx: 480
  readonly expandedRailWidthPx: 236
  readonly compactRailWidthPx: 64
  readonly phoneBreakpointMaxPx: 640
  readonly qwen2bFirstDownloadApproxGb: 1.1
  readonly railResizeMinWidthPx: 180
  readonly railResizeMaxWidthPx: 360
  readonly railFoldBelowWidthPx: 150
  readonly startSidebarDefaultWidthPx: 260
  readonly startSidebarMinWidthPx: 200
  readonly startSidebarMaxWidthPx: 440
  readonly endPanelMinWidthPx: 320
  readonly endPanelMaxWidthPx: 900
  readonly bottomPanelDefaultHeightPx: 220
  readonly bottomPanelMinHeightPx: 120
  readonly bottomPanelMaxHeightPx: 520
  readonly paneResizeStepPx: 16
  readonly paneResizeLargeStepPx: 64
}

export const REV7_PANE_RESIZE: Readonly<Record<Rev7ResizablePane, { readonly def: number; readonly min: number; readonly max: number; readonly fold?: number }>>

export const REV7_PANE_ORDER: readonly Rev7PaneId[]

export function validateRev7ShellId(shellId: string): void
export function isRev7PhoneWidth(hostWidth: number): boolean
export function resolveRev7ShellGeometry(input: Rev7ShellGeometryInput): Rev7ShellGeometry
export function setRev7PaneSize(pane: Rev7ResizablePane, size: number, railLabels?: boolean): Rev7PaneResize | null
export function resetRev7PaneSize(pane: Rev7ResizablePane): Rev7PaneResize
export function keyRev7PaneSize(pane: Rev7ResizablePane, input: Rev7PaneResizeKey): Rev7PaneResize | null

export function resolveRev7EndDock(
  openPanels: readonly { readonly id: string; readonly minHeight: number }[],
  availableHeight: number,
): { panels: string[]; equalShares: number[]; scrolls: boolean }[]

export function resolveRev7EndDockWidth(
  panelCount: number, primaryWidth?: number,
): { primary: number; width: number; extra: number }
