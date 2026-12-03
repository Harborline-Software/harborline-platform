import * as React from 'react'

export interface CollapsibleProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'title'> {
  /** The trigger's name: a string, or rich content such as a label and a Badge count. */
  title: React.ReactNode
  subtitle?: string
  headerActions?: React.ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  /** Wraps the trigger in an h2 to h6, so the panel title is a heading. */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  children?: React.ReactNode
}

const classes = (...values: Array<string | undefined | false>) => values.filter(Boolean).join(' ')

export function Collapsible({
  title,
  subtitle,
  headerActions,
  open,
  defaultOpen = false,
  onOpenChange,
  disabled = false,
  headingLevel,
  children,
  className,
  ...hostAttributes
}: CollapsibleProps) {
  if (title === null || title === undefined || title === false || (typeof title === 'string' && !title.trim())) {
    throw new Error('title-required')
  }
  if (headingLevel !== undefined && !(Number.isInteger(headingLevel) && headingLevel >= 2 && headingLevel <= 6)) {
    throw new Error('heading-level-invalid')
  }

  const controlled = open !== undefined
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  const expanded = controlled ? open : uncontrolledOpen
  const state = expanded ? 'open' : 'closed'
  const instanceId = React.useId().replace(/:/g, '')
  const titleId = `hl-collapsible-${instanceId}-title`
  const subtitleId = `hl-collapsible-${instanceId}-subtitle`
  const contentId = `hl-collapsible-${instanceId}-content`

  const toggle = () => {
    if (disabled) return
    const next = !expanded
    if (!controlled) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  const trigger = (
    <button
      aria-controls={contentId}
      aria-describedby={subtitle ? subtitleId : undefined}
      aria-expanded={expanded}
      aria-labelledby={titleId}
      className="hl-collapsible__trigger"
      disabled={disabled}
      onClick={toggle}
      type="button"
    >
      <span className="hl-collapsible__labels hl-collapsible__titles">
        <span className="hl-collapsible__title" id={titleId}>{title}</span>
        {subtitle ? (
          <span className="hl-collapsible__subtitle" id={subtitleId}>{subtitle}</span>
        ) : null}
      </span>
      <svg
        aria-hidden="true"
        className="hl-collapsible__chevron"
        fill="none"
        focusable="false"
        viewBox="0 0 16 16"
      >
        <path d="m4 6 4 4 4-4" />
      </svg>
    </button>
  )

  return (
    <div
      {...hostAttributes}
      className={classes('hl-collapsible', disabled && 'hl-collapsible--disabled', className)}
      data-hl-open={expanded ? 'true' : 'false'}
      data-hl-state={state}
    >
      <div className="hl-collapsible__header">
        {headingLevel ? React.createElement(`h${headingLevel}`, { className: 'hl-collapsible__heading' }, trigger) : trigger}
        {headerActions ? <div className="hl-collapsible__actions">{headerActions}</div> : null}
      </div>
      <div
        aria-labelledby={titleId}
        className="hl-collapsible__content hl-collapsible__region"
        data-hl-state={state}
        hidden={!expanded}
        id={contentId}
        role="region"
      >
        {children}
      </div>
    </div>
  )
}
