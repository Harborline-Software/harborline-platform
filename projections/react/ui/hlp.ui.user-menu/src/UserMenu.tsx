import { safeUrl } from '../../hlp.ui.button/src/safe-url.js'
import * as React from 'react'

import { Avatar, avatarInitials, type AvatarPresence } from '@harborline-platform/hlp.ui.avatar'
import { defaultStrings, interpolate, type HarborlineStringKey } from '@harborline-platform/hlp.ui.default-strings'
import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'
import { useCanShowRail } from '@harborline-platform/hlp.ui.use-is-mobile'

export interface UserIdentity {
  name: string
  email?: string
  role?: string
  avatarUri?: string
  /** Drawn as the trigger avatar's presence dot; it never changes the trigger's accessible name. */
  presence?: AvatarPresence
}

interface UserMenuItemBase {
  id: string
  disabled?: boolean
  closeOnSelect?: boolean
}

export interface UserMenuActionItem extends UserMenuItemBase {
  kind: 'action'
  label: string
  subtitle?: string
  icon?: React.ReactNode
  onActivate: () => void
}

export interface UserMenuLinkItem extends UserMenuItemBase {
  kind: 'link'
  label: string
  subtitle?: string
  icon?: React.ReactNode
  destination: string
}

export interface UserMenuCustomItem extends UserMenuItemBase {
  kind: 'custom'
  content: React.ReactNode
}

export interface UserMenuSeparatorItem {
  kind: 'separator'
  id?: string
}

export type UserMenuItem = UserMenuActionItem | UserMenuLinkItem | UserMenuCustomItem | UserMenuSeparatorItem

export interface UserMenuLabels {
  trigger: (name: string) => string
  panel: string
  signOut: string
}

export interface UserMenuProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'> {
  identity: UserIdentity
  items?: readonly UserMenuItem[]
  onSignOut?: () => void
  placement?: 'top' | 'bottom'
  alignment?: 'inline-start' | 'center' | 'inline-end'
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  labels?: Partial<UserMenuLabels>
  direction?: 'ltr' | 'rtl'
  canShowRail?: boolean
}

type Translate = (key: string, vars?: Record<string, string | number>) => string
// Caller text, then the host catalog, then the default catalog (navigation.userMenu.*). Any non-blank
// caller text is kept exactly; blank text is no text, so no name is ever empty.
function resolveLabels(overrides: Partial<UserMenuLabels> | undefined, t: Translate): UserMenuLabels {
  const pick = (value: string | undefined, key: HarborlineStringKey, vars?: Record<string, string | number>) => {
    const fallback = interpolate(defaultStrings[key], vars)
    if (value?.trim()) return value
    const catalog = t(key, vars)
    return catalog.trim() && catalog !== key ? catalog : fallback
  }
  return {
    trigger: name => pick(overrides?.trigger?.(name), 'navigation.userMenu.trigger', { name }),
    panel: pick(overrides?.panel, 'navigation.userMenu.panel'),
    signOut: pick(overrides?.signOut, 'navigation.userMenu.signOut'),
  }
}

type Rect = { left: number; top: number; right: number; bottom: number }
type Size = { width: number; height: number }
// The open surface sits in the top layer at fixed coordinates: the placement and alignment rules
// against the trigger, then clamped 8px inside the viewport, as the Tooltip clamps its bubble.
// Must match positionSurface in the Blazor lane's user-menu.js (fixture user-menu.viewport-contained).
const viewportMargin = 8
function positionSurface(trigger: Rect, surface: Size, viewport: Size, placement: 'top' | 'bottom', alignment: 'inline-start' | 'center' | 'inline-end', rtl: boolean) {
  const left = alignment === 'center' ? trigger.left + (trigger.right - trigger.left - surface.width) / 2
    : (alignment === 'inline-start') !== rtl ? trigger.left : trigger.right - surface.width
  const top = placement === 'top' ? trigger.top - viewportMargin - surface.height : trigger.bottom + viewportMargin
  const clamp = (start: number, size: number, limit: number) => Math.max(viewportMargin, Math.min(start, limit - viewportMargin - size))
  return { left: clamp(left, surface.width, viewport.width), top: clamp(top, surface.height, viewport.height) }
}

// Shows the surface as a manual popover (no ancestor's overflow clips the top layer) and keeps it
// placed while open: on scroll, resize and a change of the surface's size (a placement or alignment
// change re-runs the effect). Removing the surface from the document takes it out of the top layer.
function placeSurface(surface: HTMLElement, trigger: HTMLElement, placement: 'top' | 'bottom', alignment: 'inline-start' | 'center' | 'inline-end') {
  surface.showPopover?.()
  const update = () => {
    const { width, height } = surface.getBoundingClientRect()
    const root = document.documentElement
    const { left, top } = positionSurface(trigger.getBoundingClientRect(), { width, height }, { width: root.clientWidth, height: root.clientHeight }, placement, alignment, getComputedStyle(trigger).direction === 'rtl')
    surface.style.left = `${left}px`
    surface.style.top = `${top}px`
  }
  update()
  window.addEventListener('scroll', update, true)
  window.addEventListener('resize', update)
  const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
  sized?.observe(surface)
  return () => {
    window.removeEventListener('scroll', update, true)
    window.removeEventListener('resize', update)
    sized?.disconnect()
  }
}

export function userInitials(name: string) {
  return avatarInitials(name)
}

function validate(identity: UserIdentity, items: readonly UserMenuItem[]) {
  if (!identity.name.trim()) throw new Error('user-menu-name-required')
  const ids = new Set<string>()
  for (const item of items) {
    if (item.kind === 'separator') continue
    if (ids.has(item.id)) throw new Error('duplicate-user-menu-item-id')
    ids.add(item.id)
    if ((item.kind === 'action' && (!item.label.trim() || typeof item.onActivate !== 'function')) ||
      (item.kind === 'link' && (!item.label.trim() || !item.destination.trim())) ||
      (item.kind === 'custom' && item.content === null)) throw new Error('invalid-user-menu-entry')
  }
}

export function UserMenu({
  identity, items = [], onSignOut, placement = 'bottom', alignment = 'inline-end',
  open: controlledOpen, defaultOpen = false, onOpenChange, labels: labelOverrides,
  direction, canShowRail: canShowRailOverride, className, ...attributes
}: UserMenuProps) {
  validate(identity, items)
  const { t } = useHarborlineStrings()
  const labels = React.useMemo(() => resolveLabels(labelOverrides, t), [labelOverrides, t])
  const responsiveCanShowRail = useCanShowRail()
  const canShowRail = canShowRailOverride ?? responsiveCanShowRail
  const [localOpen, setLocalOpen] = React.useState(defaultOpen)
  const open = controlledOpen ?? localOpen
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const itemRefs = React.useRef(new Map<string, HTMLElement>())
  const [focusId, setFocusId] = React.useState<string | null>(null)
  const customPattern = items.some(item => item.kind === 'custom')
  const surfaceId = React.useId()
  const simpleItems = items.filter((item): item is UserMenuActionItem | UserMenuLinkItem => item.kind === 'action' || item.kind === 'link')
  const enabledIds = [...simpleItems.filter(item => !item.disabled && (item.kind !== 'link' || safeUrl(item.destination))).map(item => item.id), ...(onSignOut ? ['__sign-out'] : [])]
  const activeId = focusId !== null && enabledIds.includes(focusId) ? focusId : enabledIds[0]

  const requestOpen = React.useCallback((next: boolean, restoreFocus = false) => {
    if (controlledOpen === undefined) setLocalOpen(next)
    onOpenChange?.(next)
    if (!next && restoreFocus) queueMicrotask(() => triggerRef.current?.focus())
  }, [controlledOpen, onOpenChange])

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) requestOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, requestOpen])

  React.useLayoutEffect(() => {
    if (!open || !panelRef.current || !triggerRef.current) return
    return placeSurface(panelRef.current, triggerRef.current, placement, alignment)
  }, [open, placement, alignment])

  React.useEffect(() => {
    if (!open) return
    queueMicrotask(() => {
      if (customPattern) panelRef.current?.querySelector<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')?.focus()
      else {
        const first = enabledIds[0]
        setFocusId(first ?? null)
        if (first) itemRefs.current.get(first)?.focus()
      }
    })
  }, [customPattern, open])

  const closeAfterSelection = (closeOnSelect = true) => { if (closeOnSelect) requestOpen(false, true) }
  const activateAction = (item: UserMenuActionItem) => {
    if (item.disabled) return
    item.onActivate()
    closeAfterSelection(item.closeOnSelect)
  }
  const focusItem = (id: string) => {
    setFocusId(id)
    itemRefs.current.get(id)?.focus()
  }
  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      requestOpen(false, true)
      return
    }
    if (customPattern || enabledIds.length === 0) return
    const current = Math.max(0, enabledIds.indexOf(focusId ?? ''))
    let target: string | undefined
    if (event.key === 'ArrowDown') target = enabledIds[(current + 1) % enabledIds.length]
    else if (event.key === 'ArrowUp') target = enabledIds[(current - 1 + enabledIds.length) % enabledIds.length]
    else if (event.key === 'Home') target = enabledIds[0]
    else if (event.key === 'End') target = enabledIds.at(-1)
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const sought = event.key.toLocaleLowerCase()
      const ordered = [...enabledIds.slice(current + 1), ...enabledIds.slice(0, current + 1)]
      target = ordered.find(id => {
        const item = simpleItems.find(candidate => candidate.id === id)
        return (item?.label ?? labels.signOut).toLocaleLowerCase().startsWith(sought)
      })
    }
    if (target) {
      event.preventDefault()
      focusItem(target)
    }
  }
  const onPanelKeyDown = (event: React.KeyboardEvent) => {
    // A control inside the surface that handled the key (prevented the default) owns it.
    if (event.defaultPrevented) return
    if (event.key === 'Tab' && !customPattern) {
      // Tab out of a nonmodal menu closes it. Focus moves to the trigger first, so the browser's Tab
      // continues from there rather than from an item that is about to be removed; Shift+Tab stops
      // on the trigger, the element before the menu.
      // Controlled closure may arrive after native Tab. Match the Blazor lane: skip the
      // still-rendered panel for this default action, then restore it if the host keeps it open.
      const panel = panelRef.current
      if (!event.shiftKey && panel) {
        panel.inert = true
        setTimeout(() => { panel.inert = false }, 0)
      }
      triggerRef.current?.focus()
      if (event.shiftKey) event.preventDefault()
      requestOpen(false)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      requestOpen(false, true)
      return
    }
    onMenuKeyDown(event)
  }

  return (
    <div {...attributes} dir={direction} className={`hl-user-menu${className ? ` ${className}` : ''}`} data-placement={placement} data-alignment={alignment}>
      <button ref={triggerRef} type="button" className="hl-user-menu__trigger" data-hl-touch={!canShowRail || undefined} aria-label={labels.trigger(identity.name)} aria-haspopup={customPattern ? 'dialog' : 'menu'} aria-expanded={open} aria-controls={open ? surfaceId : undefined} onClick={() => requestOpen(!open, open)}>
        <Avatar className="hl-user-menu__avatar" decorative name={identity.name} presence={identity.presence} src={identity.avatarUri}/>
        <span className="hl-user-menu__trigger-name">{identity.name}</span>
      </button>
      {open ? (
        <div ref={panelRef} id={surfaceId} popover="manual" role={customPattern ? 'dialog' : 'menu'} aria-label={labels.panel} className="hl-user-menu__surface" data-placement={placement} data-alignment={alignment} onKeyDown={onPanelKeyDown}>
          <header className="hl-user-menu__identity">
            <strong>{identity.name}</strong>{identity.email ? <span>{identity.email}</span> : null}{identity.role ? <span>{identity.role}</span> : null}
          </header>
          <div className="hl-user-menu__items">
            {items.map((item, index) => {
              if (item.kind === 'separator') return <hr key={item.id ?? `separator-${index}`} role={customPattern ? undefined : 'separator'}/>
              if (item.kind === 'custom') return <div key={item.id} className="hl-user-menu__custom" data-item-id={item.id} data-hl-item={item.id} onClick={() => closeAfterSelection(item.closeOnSelect)}>{item.content}</div>
              const content = <>{item.icon ? <span aria-hidden="true">{item.icon}</span> : null}<span><span>{item.label}</span>{item.subtitle ? <small>{item.subtitle}</small> : null}</span></>
              const disabled = Boolean(item.disabled || (item.kind === 'link' && !safeUrl(item.destination)))
              const common = {
                ref: (element: HTMLElement | null) => { if (element) itemRefs.current.set(item.id, element); else itemRefs.current.delete(item.id) },
                role: customPattern ? undefined : 'menuitem',
                tabIndex: disabled ? -1 : customPattern ? undefined : activeId === item.id ? 0 : -1,
                'aria-disabled': disabled || undefined,
                'data-hl-item': item.id,
                onFocus: () => setFocusId(item.id),
                className: 'hl-user-menu__item',
              }
              if (item.kind === 'link') return <a {...common} key={item.id} href={disabled ? undefined : item.destination} onClick={event => { if (disabled) event.preventDefault(); else closeAfterSelection(item.closeOnSelect) }}>{content}</a>
              return <button {...common} key={item.id} type="button" disabled={item.disabled} onClick={() => activateAction(item)}>{content}</button>
            })}
            {onSignOut ? <button ref={element => { if (element) itemRefs.current.set('__sign-out', element); else itemRefs.current.delete('__sign-out') }} type="button" role={customPattern ? undefined : 'menuitem'} tabIndex={customPattern ? undefined : activeId === '__sign-out' ? 0 : -1} className="hl-user-menu__item hl-user-menu__sign-out" onFocus={() => setFocusId('__sign-out')} onClick={() => { onSignOut(); requestOpen(false, true) }}>{labels.signOut}</button> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
