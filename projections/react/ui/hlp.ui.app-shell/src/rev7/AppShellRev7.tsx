import { type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { REV7_SHELL_BUDGETS, validateRev7ShellId } from './shell-layout-state'

export type AppShellRev7RailMode = 'rail' | 'no-rail' | 'settings' | 'workshop'

export interface AppShellRev7Props {
  /** Required lowercase hyphenated identifier (validated against app-shell-id-required). */
  shellId: string
  /** Optional class override on the shell root; falls back to mode-derived `.v7` classes. */
  className?: string
  /** Inline style or CSS variable overrides (--rail-w, --nav-w, --panel-w, --bottom-w). */
  style?: CSSProperties
  /** Rail layout mode when `className` is omitted. */
  railMode?: AppShellRev7RailMode
  /** Reading direction for LTR / RTL hosts. */
  dir?: 'ltr' | 'rtl'
  /** Time Machine historical/compare indicator; renders ghost stack behind main workspace. */
  past?: boolean
  /** Width token in pixels for Navigation pane (--rail-w). */
  railWidth?: number
  /** Width token in pixels for Start sidebar (--nav-w). */
  navWidth?: number
  /** Width token in pixels for End panel (--panel-w). */
  panelWidth?: number
  /** Width/height token in pixels for Bottom panel (--bottom-w). */
  bottomWidth?: number
  /** Pane 1: Navigation rail or layout/settings sidebar. */
  navigation?: ReactNode
  /** Pane 2: Banner top bar. */
  banner?: ReactNode
  /** Optional notice strip rendered above the Infobar inside `.v7-main`. */
  notice?: ReactNode
  /** Pane 3 (band): Infobar (Time Machine / Compare strip). */
  infobar?: ReactNode
  /** Pane 3/4: Start sidebar (navigator beside Main). */
  startSidebar?: ReactNode
  /** Accessible label for the Start sidebar landmark. */
  startSidebarLabel?: string
  /** Pane 4: Main workspace body. */
  main?: ReactNode
  /** DOM id of the main scroll region (defaults to `v7-body`). */
  mainId?: string
  /** Ref forwarded to the `<main>` region. */
  mainRef?: Ref<HTMLElement>
  /** Pane 5: End sidebar (inline details/context rail). */
  endSidebar?: ReactNode
  /** Pane 6: End panel (docked or overlay secondary panel). */
  endPanel?: ReactNode
  /** Pane 7: Bottom panel (resizable utility/timeline strip). */
  bottomPanel?: ReactNode
  /** Menus, peek preview, palette, undo bar, or tooltips anchored to the shell root. */
  overlays?: ReactNode
  /** Optional text rendered into a single polite live region (`role="status"`). */
  liveAnnouncement?: string
  /** DOM id of the optional polite live region (defaults to `hl-shell-rev7-live`). */
  liveId?: string
  /** Esc ladder callback triggered when Escape reaches the shell boundary. */
  onEscape?: (event: KeyboardEvent<HTMLDivElement>) => void
  /** Optional component inspection marker. */
  'data-hl-ui'?: string
}

function resolveDefaultClassName(railMode: AppShellRev7RailMode): string {
  switch (railMode) {
    case 'settings':
      return 'v7 has-rail is-set'
    case 'workshop':
      return 'v7 has-rail is-ws'
    case 'no-rail':
      return 'v7 no-rail'
    case 'rail':
    default:
      return 'v7 has-rail'
  }
}

/**
 * Projected 7-pane Harborline v7 application shell (`hlp.ui.app-shell` rev7).
 * Enforces canonical semantic pane order:
 * Navigation -> Banner -> Start sidebar -> Main -> End sidebar -> End panel -> Bottom panel.
 */
export function AppShellRev7({
  shellId,
  className,
  style,
  railMode = 'rail',
  dir,
  past = false,
  railWidth,
  navWidth,
  panelWidth,
  bottomWidth,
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
  'data-hl-ui': dataHlUi = 'app-shell-rev7',
}: AppShellRev7Props) {
  validateRev7ShellId(shellId)

  const cssVars: Record<string, string> = {
    '--rail-w': `${railWidth ?? REV7_SHELL_BUDGETS.expandedRailWidthPx}px`,
    '--nav-w': `${navWidth ?? 260}px`,
    '--panel-w': `${panelWidth ?? REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx}px`,
  }
  if (bottomWidth !== undefined && bottomWidth > 0) {
    cssVars['--bottom-w'] = `${bottomWidth}px`
  }

  const mergedStyle = { ...cssVars, ...style } as CSSProperties
  const rootClassName = className ?? resolveDefaultClassName(railMode)

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && onEscape) {
      onEscape(event)
    }
  }

  return (
    <div
      className={rootClassName}
      data-shell-id={shellId}
      data-revision="7"
      data-hl-ui={dataHlUi}
      data-past={past ? '' : undefined}
      dir={dir}
      style={mergedStyle}
      onKeyDown={onEscape ? handleKeyDown : undefined}
    >
      {navigation}
      <div className="v7-main">
        {banner}
        {notice}
        {infobar}
        <div className="v7-work">
          {past ? (
            <>
              <div className="v7-ghost" style={{ '--g': 3 } as CSSProperties} aria-hidden="true" />
              <div className="v7-ghost" style={{ '--g': 2 } as CSSProperties} aria-hidden="true" />
              <div className="v7-ghost" style={{ '--g': 1 } as CSSProperties} aria-hidden="true" />
            </>
          ) : null}
          <div className="v7-snap">
            <main ref={mainRef} tabIndex={-1} className="v7-body" id={mainId} data-pane="main">
              {startSidebar ? (
                <div className="v7-navgrid">
                  <nav className="v7-nav" aria-label={startSidebarLabel}>
                    {startSidebar}
                  </nav>
                  <div className="v7-navmain">{main}</div>
                </div>
              ) : (
                main
              )}
            </main>
            {endSidebar}
            {endPanel}
          </div>
        </div>
        {bottomPanel}
      </div>
      {overlays}
      {liveAnnouncement !== undefined ? (
        <div className="hx-vh" id={liveId} role="status" aria-live="polite">
          {liveAnnouncement}
        </div>
      ) : null}
    </div>
  )
}
