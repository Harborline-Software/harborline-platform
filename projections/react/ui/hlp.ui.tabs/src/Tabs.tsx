import * as React from 'react'

export interface TabItem {
  id: string
  /** Caller-localized tab label; also the tab's accessible name. */
  label: string
  /** Decorative icon before the label. */
  icon?: React.ReactNode
  /** Decorative icon after the label, such as a mode indicator. */
  trailingIcon?: React.ReactNode
  /** Draws a close mark and lets Delete close the tab. */
  closable?: boolean
}

export type TabsActivation = 'automatic' | 'manual'
export type TabsOrientation = 'horizontal' | 'vertical'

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
  /** horizontal (default): Left and Right move between tabs. vertical: the tabs stack beside the panel and Up and Down move. */
  orientation?: TabsOrientation
  /** Accessible name of a tab's close mark; defaults to "Close <label>". */
  closeLabel?: (label: string) => string
  /** Rendered in the strip before the tablist (the End panel's "+"). */
  leading?: React.ReactNode
  /** Rendered in the strip after the tablist (the End panel's close button). */
  trailing?: React.ReactNode
  /** The selected tab's panel content. */
  children?: React.ReactNode
}

const ARROWS = { horizontal: ['ArrowLeft', 'ArrowRight'], vertical: ['ArrowUp', 'ArrowDown'] } as const
const CLOSE_KEYS = ['Delete', 'Backspace']
const defaultCloseLabel = (label: string) => `Close ${label}`
// An absent, null or boolean slot renders no wrapper.
const present = (node: React.ReactNode) => node != null && typeof node !== 'boolean'

// Overflow, as the Blazor projection's tabs.js: data-overflow-start and data-overflow-end mark each side with
// more tabs beyond it (the stylesheet fades it), recomputed on scroll, resize and tab changes, on the block axis
// when the tablist is vertical. scrollLeft runs negative in RTL, so its magnitude is the distance from the logical
// start. The selected tab is scrolled into
// view on mount and when the selection moves, and a tab is when it takes focus; the stylesheet's scroll-padding
// keeps it clear of the fades and its scroll-behavior respects prefers-reduced-motion.
function watchOverflow(list: HTMLElement) {
  // The sibling close layer tracks the scrollport and its tabs in physical coordinates,
  // so clipping, RTL and vertical scrolling use the same geometry.
  const positionCloses = () => {
    const strip = list.parentElement
    const layer = list.nextElementSibling
    if (!strip || !(layer instanceof HTMLElement)) return
    const viewport = list.getBoundingClientRect()
    const parent = strip.getBoundingClientRect()
    layer.style.left = `${viewport.left - parent.left - strip.clientLeft}px`
    layer.style.top = `${viewport.top - parent.top - strip.clientTop}px`
    layer.style.width = `${viewport.width}px`
    layer.style.height = `${viewport.height}px`
    const rtl = getComputedStyle(list).direction === 'rtl'
    const tabs = list.querySelectorAll('.hl-tabs__tab')
    layer.querySelectorAll<HTMLElement>('.hl-tabs__close').forEach(button => {
      const tab = tabs[Number(button.dataset.tabIndex)]
      if (!tab) return
      const box = tab.getBoundingClientRect()
      button.style.left = `${(rtl ? box.left + 4 : box.right - 28) - viewport.left}px`
      button.style.top = `${box.top + (box.height - 24) / 2 - viewport.top}px`
    })
  }
  const vertical = () => list.getAttribute('aria-orientation') === 'vertical'
  const update = () => {
    const position = vertical() ? list.scrollTop : Math.abs(list.scrollLeft)
    const hidden = vertical() ? list.scrollHeight - list.clientHeight : list.scrollWidth - list.clientWidth
    list.toggleAttribute('data-overflow-start', position > 1)
    list.toggleAttribute('data-overflow-end', hidden - position > 1)
    positionCloses()
  }
  const reveal = (tab: Element | null, behavior: ScrollBehavior) => {
    if (!tab) return
    const view = list.getBoundingClientRect()
    const box = tab.getBoundingClientRect()
    const style = getComputedStyle(list)
    const before = vertical()
      ? box.top - view.top - (parseFloat(style.scrollPaddingTop) || 0)
      : box.left - view.left - (parseFloat(style.scrollPaddingLeft) || 0)
    const after = vertical()
      ? box.bottom - view.bottom + (parseFloat(style.scrollPaddingBottom) || 0)
      : box.right - view.right + (parseFloat(style.scrollPaddingRight) || 0)
    const delta = before < 0 ? before : after > 0 ? after : 0
    // An absolute target, so a second reveal during a smooth scroll lands on the same place.
    if (delta) list.scrollTo?.(vertical() ? { top: list.scrollTop + delta, behavior } : { left: list.scrollLeft + delta, behavior })
  }
  const selected = () => list.querySelector('.hl-tabs__tab[data-selected="true"]')
  const onFocus = (event: FocusEvent) => reveal((event.target as Element).closest('.hl-tabs__tab'), 'auto')
  const layer = list.nextElementSibling
  const onCloseFocus = (event: Event) => {
    const button = (event.target as Element).closest<HTMLElement>('.hl-tabs__close')
    if (button) {
      reveal(list.querySelectorAll('.hl-tabs__tab')[Number(button.dataset.tabIndex)], 'auto')
      // Instant focus scrolling moves the tabs before the deferred scroll event positions their closes.
      update()
    }
  }
  const changes = new MutationObserver(records => {
    if (records.some(record => record.type === 'childList' && record.target === list)) {
      resize?.disconnect()
      resize?.observe(list)
      if (list.parentElement) resize?.observe(list.parentElement)
      list.querySelectorAll('.hl-tabs__tab').forEach(tab => resize?.observe(tab))
    }
    update()
    // A moved selection, or new tabs (which arrive already selected), bring the selected tab into view.
    if (records.some(record => (record.type === 'childList' && list.contains(record.target)) || record.attributeName === 'data-selected')) reveal(selected(), 'auto')
  })
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
  list.addEventListener('scroll', update, { passive: true })
  list.addEventListener('focusin', onFocus)
  layer?.addEventListener('focusin', onCloseFocus)
  changes.observe(list, { childList: true, subtree: true, attributeFilter: ['data-selected', 'aria-orientation'] })
  if (list.nextElementSibling) changes.observe(list.nextElementSibling, { childList: true, subtree: true, attributeFilter: ['data-selected', 'aria-orientation'] })
  resize?.observe(list)
  if (list.parentElement) resize?.observe(list.parentElement)
  list.querySelectorAll('.hl-tabs__tab').forEach(tab => resize?.observe(tab))
  update()
  reveal(selected(), 'instant')
  return () => {
    list.removeEventListener('scroll', update)
    list.removeEventListener('focusin', onFocus)
    layer?.removeEventListener('focusin', onCloseFocus)
    changes.disconnect()
    resize?.disconnect()
  }
}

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
  orientation = 'horizontal',
  closeLabel = defaultCloseLabel,
  leading,
  trailing,
  children,
  className,
  ...attributes
}: TabsProps) {
  const baseId = `hl-tabs-${React.useId().replace(/:/g, '')}`
  const tabId = (id: string) => `${baseId}-tab-${Array.from({ length: id.length }, (_, index) => id.charCodeAt(index).toString(16).padStart(4, '0')).join('')}`
  // The first item when no default is given, held so a reorder keeps the initial selection.
  const [ownValue, setOwnValue] = React.useState(defaultValue ?? items[0]?.id)
  const requested = value !== undefined ? value : ownValue
  const selected = items.find(item => item.id === requested) ?? items[0]
  const [focusedId, setFocusedId] = React.useState<string>()
  const tabStop = items.some(item => item.id === focusedId) ? focusedId : selected?.id
  const tabs = React.useRef(new Map<string, HTMLButtonElement>())
  const list = React.useRef<HTMLDivElement>(null)
  const hasItems = items.length > 0
  React.useEffect(() => list.current ? watchOverflow(list.current) : undefined, [hasItems])
  if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('duplicate-tab-id')

  const [previousKey, nextKey] = ARROWS[orientation]
  const handledKeys: string[] = [previousKey, nextKey, 'Home', 'End']

  const select = (id: string) => {
    if (id === selected?.id) return
    if (value === undefined) setOwnValue(id)
    onValueChange?.(id)
  }

  // The neighbour is the next tab, else the previous. It takes focus, then the selection when the closed tab
  // had it; a close mark click instead focuses the tab that holds the selection after it, so focus never
  // falls to the page. Then the close is requested.
  const close = (item: TabItem, fromMark: boolean) => {
    const index = items.indexOf(item)
    const neighbour = items[index + 1] ?? items[index - 1]
    const wasSelected = item.id === selected?.id
    const target = fromMark && !wasSelected ? selected : neighbour
    if (target) tabs.current.get(target.id)?.focus()
    if (neighbour && wasSelected) select(neighbour.id)
    onClose?.(item.id)
  }

  const onKeyDown = (event: React.KeyboardEvent, item: TabItem) => {
    // A key with Alt, Ctrl or Meta is a browser or page shortcut (Alt+Left is Back).
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (CLOSE_KEYS.includes(event.key) && item.closable) {
      event.preventDefault()
      close(item, false)
      return
    }
    if (!handledKeys.includes(event.key)) return
    event.preventDefault()
    const index = items.indexOf(item)
    const rtl = orientation === 'horizontal' && getComputedStyle(event.currentTarget).direction === 'rtl'
    const next = items[event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        : (index + ((event.key === nextKey) !== rtl ? 1 : -1) + items.length) % items.length]
    // Focus moves at once, whether or not a controlled host applies the selection.
    tabs.current.get(next.id)?.focus()
    if (activation === 'automatic') select(next.id)
  }

  return (
    <div {...attributes} className={className ? `hl-tabs ${className}` : 'hl-tabs'} data-orientation={orientation}>
      <div className="hl-tabs__strip">
        {present(leading) ? <div className="hl-tabs__leading">{leading}</div> : null}
        {items.length > 0 ? (
          <>
          <div aria-label={label} aria-orientation={orientation === 'vertical' ? 'vertical' : undefined} className="hl-tabs__list" ref={list} role="tablist">
            {items.map(item => {
              const isSelected = item.id === selected?.id
              return (
                <button
                    key={item.id}
                    data-closable={item.closable || undefined}
                    data-selected={isSelected}
                    aria-controls={`${baseId}-panel`}
                    aria-keyshortcuts={item.closable ? 'Delete Backspace' : undefined}
                    aria-selected={isSelected}
                    data-handled-keys={[...handledKeys, ...(item.closable ? CLOSE_KEYS : [])].join(' ')}
                    className="hl-tabs__tab hl-tabs__trigger"
                    id={tabId(item.id)}
                    onBlur={() => setFocusedId(undefined)}
                    onClick={() => select(item.id)}
                    onFocus={() => setFocusedId(item.id)}
                    onKeyDown={event => onKeyDown(event, item)}
                    ref={element => { if (element) tabs.current.set(item.id, element); else tabs.current.delete(item.id) }}
                    role="tab"
                    tabIndex={item.id === tabStop ? 0 : -1}
                    type="button"
                  >
                    {present(item.icon) ? <span aria-hidden="true" className="hl-tabs__icon">{item.icon}</span> : null}
                    <span className="hl-tabs__label">{item.label}</span>
                    {present(item.trailingIcon) ? <span aria-hidden="true" className="hl-tabs__icon">{item.trailingIcon}</span> : null}
                  </button>

              )
            })}
          </div>
          <div className="hl-tabs__closes">
            {items.map((item, index) => item.closable ? (
              <button aria-label={closeLabel(item.label)} className="hl-tabs__close" data-tab-index={index} key={item.id} onClick={() => close(item, true)} onMouseDown={event => event.preventDefault()} title={closeLabel(item.label)} type="button"><CloseMark /></button>
            ) : null)}
          </div>
          </>
        ) : null}
        {present(trailing) ? <div className="hl-tabs__trailing">{trailing}</div> : null}
      </div>
      {selected ? (
        <div aria-labelledby={tabId(selected.id)} className="hl-tabs__panel" id={`${baseId}-panel`} role="tabpanel" tabIndex={0}>
          {children}
        </div>
      ) : null}
    </div>
  )
}
