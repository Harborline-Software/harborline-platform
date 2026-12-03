import * as React from 'react'

import { Badge } from '@harborline-platform/hlp.ui.badge'
import { cn } from '@harborline-platform/hlp.ui.cn'
import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'

/** Where a thread stands: open by default, waiting on the viewer, or settled. */
export type ConversationState = 'open' | 'waiting' | 'settled'

export interface ConversationListProps extends React.HTMLAttributes<HTMLDivElement> {
  readonly children?: React.ReactNode
}

export interface ConversationListGroupProps {
  /** The group heading, rendered as an h3 that names the group's list. Required. */
  readonly heading: React.ReactNode
  readonly children?: React.ReactNode
}

export interface ConversationListItemProps {
  readonly onSelect: () => void
  /** The open thread: aria-current on the select button. */
  readonly current?: boolean
  readonly state?: ConversationState
  /** Row commands (for example an IconButton that opens a menu), rendered beside the select button. */
  readonly actions?: React.ReactNode
  /** The parts shown inside the select button: Icon, Title, Time, Preview, Unread. */
  readonly children?: React.ReactNode
}

export interface ConversationListPartProps {
  readonly children?: React.ReactNode
}

export interface ConversationListUnreadProps {
  /** Unread messages, a positive integer, shown in the Badge and hidden from assistive technology. */
  readonly count: number
  /** What assistive technology reads instead of the bare count, for example "2 unread". */
  readonly children: React.ReactNode
}

export function ConversationList({ className, children, ...host }: ConversationListProps) {
  const { direction } = useHarborlineStrings()
  return <div {...host} className={cn('hl-conversation-list', className)} dir={direction}>{children}</div>
}

export function ConversationListGroup({ heading, children }: ConversationListGroupProps) {
  const id = React.useId()
  if (heading === null || heading === undefined || heading === false || heading === '') throw new Error('group-heading-required')
  return (
    <div className="hl-conversation-list__group">
      <h3 className="hl-conversation-list__heading" id={id}>{heading}</h3>
      <ul aria-labelledby={id} className="hl-conversation-list__list">{children}</ul>
    </div>
  )
}

export function ConversationListItem({ onSelect, current = false, state = 'open', actions, children }: ConversationListItemProps) {
  return (
    <li className={cn(
      'hl-conversation-list__item',
      state !== 'open' && `hl-conversation-list__item--${state}`,
      current && 'hl-conversation-list__item--active',
    )}>
      <button aria-current={current ? 'true' : undefined} className="hl-conversation-list__select" onClick={onSelect} type="button">
        {children}
      </button>
      {actions ? <div className="hl-conversation-list__actions">{actions}</div> : null}
    </li>
  )
}

export function ConversationListIcon({ children }: ConversationListPartProps) {
  return <span aria-hidden="true" className="hl-conversation-list__icon">{children}</span>
}

export function ConversationListTitle({ children }: ConversationListPartProps) {
  return <span className="hl-conversation-list__title">{children}</span>
}

export function ConversationListTime({ children }: ConversationListPartProps) {
  return <span className="hl-conversation-list__time">{children}</span>
}

export function ConversationListPreview({ children }: ConversationListPartProps) {
  return <span className="hl-conversation-list__preview">{children}</span>
}

/** A short state word at the start of the preview (Waiting on you, Settled), so state is never colour-only. */
export function ConversationListStatus({ children }: ConversationListPartProps) {
  return <span className="hl-conversation-list__status">{children}</span>
}

/** The unread count as a platform Badge; the caller omits it when nothing is unread. */
export function ConversationListUnread({ count, children }: ConversationListUnreadProps) {
  if (!Number.isInteger(count) || count < 1) throw new Error('unread-count-invalid')
  return (
    <span className="hl-conversation-list__unread">
      <Badge fillMode="solid" rounded="full" size="sm">
        <span aria-hidden="true">{count}</span>
        <span className="hl-sr-only">{children}</span>
      </Badge>
    </span>
  )
}

export interface ConversationListCollapsibleGroupProps extends ConversationListGroupProps {
  /** Controlled open state; the group changes only when the caller changes it. */
  readonly open?: boolean
  /** Uncontrolled initial state. */
  readonly defaultOpen?: boolean
  readonly onOpenChange?: (open: boolean) => void
}

/** A group whose heading is a disclosure button (the prototype's Settled group). A count is heading content, such as a Badge. */
export function ConversationListCollapsibleGroup({ heading, open, defaultOpen = false, onOpenChange, children }: ConversationListCollapsibleGroupProps) {
  const id = React.useId()
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  if (heading === null || heading === undefined || heading === false || heading === '') throw new Error('group-heading-required')
  const expanded = open ?? uncontrolledOpen
  const toggleId = `${id}-toggle`
  const listId = `${id}-list`
  return (
    <div className="hl-conversation-list__group hl-conversation-list__group--collapsible">
      <h3 className="hl-conversation-list__heading">
        <button
          aria-controls={listId}
          aria-expanded={expanded}
          className="hl-conversation-list__toggle"
          id={toggleId}
          onClick={() => {
            if (open === undefined) setUncontrolledOpen(!expanded)
            onOpenChange?.(!expanded)
          }}
          type="button"
        >
          <svg aria-hidden="true" className="hl-conversation-list__chevron" focusable="false" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg>
          <span className="hl-conversation-list__heading-text">{heading}</span>
        </button>
      </h3>
      <ul aria-labelledby={toggleId} className="hl-conversation-list__list" hidden={!expanded} id={listId}>{children}</ul>
    </div>
  )
}

/** Marks a pinned thread: a pin icon and the caller's label (for example "Pinned") as hidden text. */
export function ConversationListPinned({ children }: ConversationListPartProps) {
  return (
    <span className="hl-conversation-list__pinned">
      <svg aria-hidden="true" className="hl-conversation-list__pin" focusable="false" viewBox="0 0 24 24"><path d="M12 17v5M5 17h14l-2-5V4H7v8z" /></svg>
      <span className="hl-sr-only">{children}</span>
    </span>
  )
}
