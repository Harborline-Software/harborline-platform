import * as React from 'react'

import { Badge } from '@harborline-platform/hlp.ui.badge'
import { cn } from '@harborline-platform/hlp.ui.cn'
import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'

/** Where a thread stands: open (default), waiting on the viewer, or settled. */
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
  /** Unread messages; a positive integer renders a Badge count with a localized label. */
  readonly unreadCount?: number
  /** Row commands (for example an IconButton that opens a menu), rendered beside the select button. */
  readonly actions?: React.ReactNode
  /** The parts shown inside the select button: Icon, Title, Time, Preview. */
  readonly children?: React.ReactNode
}

export interface ConversationListPartProps {
  readonly children?: React.ReactNode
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

export function ConversationListItem({ onSelect, current = false, state = 'open', unreadCount = 0, actions, children }: ConversationListItemProps) {
  const { t } = useHarborlineStrings()
  if (!Number.isInteger(unreadCount) || unreadCount < 0) throw new Error('unread-count-invalid')
  return (
    <li className={cn(
      'hl-conversation-list__item',
      state !== 'open' && `hl-conversation-list__item--${state}`,
      unreadCount > 0 && 'hl-conversation-list__item--unread',
      current && 'hl-conversation-list__item--active',
    )}>
      <button aria-current={current ? 'true' : undefined} className="hl-conversation-list__select" onClick={onSelect} type="button">
        {children}
        {unreadCount > 0 ? (
          <span className="hl-conversation-list__meta">
            <Badge fillMode="solid" rounded="full" size="sm">
              <span aria-hidden="true">{unreadCount}</span>
              <span className="hl-sr-only">{t('ai.conversations.unread', { count: unreadCount })}</span>
            </Badge>
          </span>
        ) : null}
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
