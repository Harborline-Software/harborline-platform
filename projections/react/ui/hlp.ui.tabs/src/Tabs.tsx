import * as React from 'react'

export interface TabItem {
  id: string
  /** Caller-localized tab label; also the tab's accessible name. */
  label: string
  /** Decorative icon before the label. */
  icon?: React.ReactNode
  /** Draws a close mark and lets Delete close the tab. */
  closable?: boolean
}

export type TabsActivation = 'automatic' | 'manual'

export interface TabsProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'defaultValue' | 'onChange'> {
  items: readonly TabItem[]
  /** Accessible name of the tablist. */
  label: string
  /** Controlled selected id. */
  value?: string
  /** Uncontrolled initial selected id; the first item when omitted. */
  defaultValue?: string
  onValueChange?: (id: string) => void
  /** Requests closing a closable tab; the caller removes it from items. */
  onClose?: (id: string) => void
  /** automatic (default): arrows select. manual: arrows move focus; click, Enter or Space selects. */
  activation?: TabsActivation
  /** Accessible name of a tab's close mark; defaults to "Close <label>". */
  closeLabel?: (label: string) => string
  /** Rendered in the strip before the tablist (the End panel's "+"). */
  leading?: React.ReactNode
  /** Rendered in the strip after the tablist (the End panel's close button). */
  trailing?: React.ReactNode
  /** The selected tab's panel content. */
  children?: React.ReactNode
}

const HANDLED_KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
const defaultCloseLabel = (label: string) => `Close ${label}`

function CloseMark() {
  return <svg aria-hidden="true" fill="none" focusable="false" viewBox="0 0 12 12"><path d="m3 3 6 6m0-6-6 6" /></svg>
}

export function Tabs({
  items,
  label,
  value,
  defaultValue,
  onValueChange,
  onClose,
  activation = 'automatic',
  closeLabel = defaultCloseLabel,
  leading,
  trailing,
  children,
  className,
  ...attributes
}: TabsProps) {
  const baseId = `hl-tabs-${React.useId().replace(/:/g, '')}`
  const [ownValue, setOwnValue] = React.useState(defaultValue)
  const requested = value !== undefined ? value : ownValue
  const selected = items.find(item => item.id === requested) ?? items[0]
  const tabs = React.useRef(new Map<string, HTMLButtonElement>())
  const pendingFocus = React.useRef<string | null>(null)

  // Keyboard moves take DOM focus with them once the render that follows them has landed.
  React.useLayoutEffect(() => {
    if (pendingFocus.current === null) return
    tabs.current.get(pendingFocus.current)?.focus()
    pendingFocus.current = null
  })
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('duplicate-tab-id')

  const select = (id: string) => {
    if (id === selected?.id) return
    if (value === undefined) setOwnValue(id)
    onValueChange?.(id)
  }

  const close = (item: TabItem, fromKeyboard: boolean) => {
    if (item.id === selected?.id) {
      const index = items.indexOf(item)
      const neighbour = items[index + 1] ?? items[index - 1]
      if (neighbour) {
        select(neighbour.id)
        if (fromKeyboard) pendingFocus.current = neighbour.id
      }
    }
    onClose?.(item.id)
  }

  const onKeyDown = (event: React.KeyboardEvent, item: TabItem) => {
    if (event.key === 'Delete' && item.closable) {
      event.preventDefault()
      close(item, true)
      return
    }
    if (!HANDLED_KEYS.includes(event.key)) return
    event.preventDefault()
    const index = items.indexOf(item)
    const next = items[event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]
    if (activation === 'automatic') {
      pendingFocus.current = next.id
      select(next.id)
    } else {
      tabs.current.get(next.id)?.focus()
    }
  }

  return (
    <div {...attributes} className={className ? `hl-tabs ${className}` : 'hl-tabs'}>
      <div className="hl-tabs__strip">
        {leading != null ? <div className="hl-tabs__leading">{leading}</div> : null}
        {items.length > 0 ? (
          <div aria-label={label} className="hl-tabs__list" role="tablist">
            {items.map(item => {
              const isSelected = item.id === selected?.id
              const closeName = closeLabel(item.label)
              return (
                <div className="hl-tabs__tab" data-closable={item.closable || undefined} data-selected={isSelected} key={item.id}>
                  <button
                    aria-controls={`${baseId}-panel`}
                    aria-keyshortcuts={item.closable ? 'Delete' : undefined}
                    aria-selected={isSelected}
                    className="hl-tabs__trigger"
                    id={`${baseId}-tab-${item.id}`}
                    onClick={() => select(item.id)}
                    onKeyDown={event => onKeyDown(event, item)}
                    ref={element => { if (element) tabs.current.set(item.id, element); else tabs.current.delete(item.id) }}
                    role="tab"
                    tabIndex={isSelected ? 0 : -1}
                    type="button"
                  >
                    {item.icon != null ? <span aria-hidden="true" className="hl-tabs__icon">{item.icon}</span> : null}
                    <span className="hl-tabs__label">{item.label}</span>
                  </button>
                  {item.closable ? (
                    <button aria-hidden="true" aria-label={closeName} className="hl-tabs__close" onClick={() => close(item, false)} tabIndex={-1} title={closeName} type="button">
                      <CloseMark />
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}
        {trailing != null ? <div className="hl-tabs__trailing">{trailing}</div> : null}
      </div>
      {selected ? (
        <div aria-labelledby={`${baseId}-tab-${selected.id}`} className="hl-tabs__panel" id={`${baseId}-panel`} role="tabpanel" tabIndex={0}>
          {children}
        </div>
      ) : null}
    </div>
  )
}
