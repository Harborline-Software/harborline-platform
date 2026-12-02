import * as React from 'react'

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left'

export interface TooltipProps {
  content: string
  side?: TooltipSide
  delayDuration?: number
  skipDelayDuration?: number
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
  children: React.ReactNode
  className?: string
  triggerClassName?: string
}

function classes(...values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(' ')
}

function mergeDescriptionIds(existing: string | undefined, tooltipId: string): string {
  return [...new Set(`${existing ?? ''} ${tooltipId}`.trim().split(/\s+/).filter(Boolean))].join(' ')
}

const VIEWPORT_MARGIN = 8

function overflowShift(start: number, end: number, limit: number): number {
  if (start < VIEWPORT_MARGIN) return VIEWPORT_MARGIN - start
  if (end > limit - VIEWPORT_MARGIN) return Math.max(VIEWPORT_MARGIN - start, limit - VIEWPORT_MARGIN - end)
  return 0
}

// Keeps an open bubble inside the viewport: it is measured where the side rule placed it and moved
// back by the overflow, as the DES-0008 prototype clamps its tooltip to 8px from each edge; again on
// every viewport resize or scroll while it is open.
function containInViewport(bubble: HTMLElement) {
  bubble.style.translate = ''
  const rect = bubble.getBoundingClientRect()
  const x = overflowShift(rect.left, rect.right, window.innerWidth)
  const y = overflowShift(rect.top, rect.bottom, window.innerHeight)
  if (x !== 0 || y !== 0) bubble.style.translate = `${x}px ${y}px`
}

export function Tooltip({
  children,
  className,
  content,
  defaultOpen = false,
  delayDuration = 700,
  onOpenChange,
  open,
  side = 'top',
  skipDelayDuration,
  triggerClassName,
}: TooltipProps) {
  void skipDelayDuration
  const controlled = open !== undefined
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  const visible = controlled ? open : uncontrolledOpen
  const hovered = React.useRef(false)
  const focused = React.useRef(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const reactId = React.useId().replace(/:/g, '')
  const tooltipId = `hl-tooltip-${reactId}`

  const clearPending = React.useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  const requestOpen = React.useCallback((next: boolean) => {
    if (!controlled) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }, [controlled, onOpenChange])

  const requestDelayedOpen = React.useCallback(() => {
    clearPending()
    timer.current = setTimeout(() => {
      timer.current = null
      if (hovered.current || focused.current) requestOpen(true)
    }, Math.max(0, delayDuration))
  }, [clearPending, delayDuration, requestOpen])

  const release = React.useCallback(() => {
    if (hovered.current || focused.current) return
    clearPending()
    if (visible) requestOpen(false)
  }, [clearPending, requestOpen, visible])

  React.useEffect(() => clearPending, [clearPending])

  const bubble = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const element = bubble.current
    if (!visible || !element) return
    const contain = () => containInViewport(element)
    contain()
    window.addEventListener('resize', contain)
    window.addEventListener('scroll', contain, true)
    return () => {
      window.removeEventListener('resize', contain)
      window.removeEventListener('scroll', contain, true)
    }
  }, [visible, side, content])

  const childCount = React.Children.count(children)
  const canonicalTrigger = childCount === 1 && React.isValidElement<Record<string, unknown>>(children)
    ? children
    : null
  const trigger = canonicalTrigger
    ? React.cloneElement(canonicalTrigger, {
        'aria-describedby': visible
          ? mergeDescriptionIds(canonicalTrigger.props['aria-describedby'] as string | undefined, tooltipId)
          : canonicalTrigger.props['aria-describedby'],
      })
    : children

  return (
    <span
      className={classes('hl-tooltip__trigger', triggerClassName)}
      onBlur={event => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        focused.current = false
        release()
      }}
      onFocus={() => {
        focused.current = true
        requestDelayedOpen()
      }}
      onMouseEnter={() => {
        hovered.current = true
        requestDelayedOpen()
      }}
      onMouseLeave={() => {
        hovered.current = false
        release()
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        clearPending()
        if (!visible) return
        event.preventDefault()
        event.stopPropagation()
        requestOpen(false)
      }}
    >
      {trigger}
      {visible ? (
        <span
          className={classes('hl-tooltip__content', className)}
          data-side={side}
          id={tooltipId}
          ref={bubble}
          role="tooltip"
        >
          {content}
        </span>
      ) : null}
    </span>
  )
}
