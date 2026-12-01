import { type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { REV7_SHELL_BUDGETS, validateRev7ShellId } from './shell-layout-state'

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
  /** Whether the End panel overlays Main instead of docking beside it (resolveRev7ShellGeometry's panelDocked, negated). */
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
  /** Pane 5: Main workspace body. */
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
  'data-hl-ui': dataHlUi = 'app-shell-rev7',
}: AppShellRev7Props) {
  validateRev7ShellId(shellId)

  const cssVars: Record<string, string> = {
    '--hl-app-shell-rail-size-labeled': `${railWidth || REV7_SHELL_BUDGETS.expandedRailWidthPx}px`,
    '--hl-app-shell-sidebar-size': `${navWidth || 260}px`,
    '--hl-app-shell-panel-size': `${panelWidth || REV7_SHELL_BUDGETS.dockedPanelDefaultWidthPx}px`,
  }
  if (bottomWidth !== undefined && bottomWidth > 0) {
    cssVars['--hl-app-shell-bottom-size'] = `${bottomWidth}px`
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && onEscape) {
      onEscape(event)
    }
  }

  return (
    <div
      className={className ? `hl-app-shell ${className}` : 'hl-app-shell'}
      data-shell-id={shellId}
      data-revision="7"
      data-hl-ui={dataHlUi}
      data-rail-mode={railMode}
      data-rail-labels={railLabels ? 'true' : 'false'}
      data-past={past ? 'true' : undefined}
      dir={dir}
      style={{ ...cssVars, ...style } as CSSProperties}
      onKeyDown={onEscape ? handleKeyDown : undefined}
    >
      {present(navigation) && railMode !== 'no-rail' ? <div className="hl-app-shell__rail" data-pane="navigation">{navigation}</div> : null}
      <div className="hl-app-shell__main">
        {present(banner) ? <div className="hl-app-shell__banner" data-pane="banner">{banner}</div> : null}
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
            {present(startSidebar) ? (
              <nav className="hl-app-shell__start-sidebar" aria-label={startSidebarLabel} data-pane="start-sidebar">
                {startSidebar}
              </nav>
            ) : null}
            <main ref={mainRef} tabIndex={-1} className="hl-app-shell__body" id={mainId} data-pane="main">
              {main}
            </main>
            {present(endSidebar) ? <div className="hl-app-shell__end-sidebar" data-pane="end-sidebar">{endSidebar}</div> : null}
            {present(endPanel) ? (
              <div className="hl-app-shell__end-panel" data-pane="end-panel" data-overlay={endPanelOverlay ? 'true' : undefined}>
                {endPanel}
              </div>
            ) : null}
          </div>
        </div>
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
