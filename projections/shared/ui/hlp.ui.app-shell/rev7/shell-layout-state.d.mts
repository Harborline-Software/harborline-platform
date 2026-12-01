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
}

export const REV7_PANE_ORDER: readonly Rev7PaneId[]

export function validateRev7ShellId(shellId: string): void
export function isRev7PhoneWidth(hostWidth: number): boolean
export function resolveRev7ShellGeometry(input: Rev7ShellGeometryInput): Rev7ShellGeometry
