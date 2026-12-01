import * as React from 'react'

export type AvatarPresence = 'online' | 'away' | 'busy' | 'offline' | 'none'
export type AvatarSize = 'sm' | 'md' | 'lg' | 'xl'

export interface AvatarProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, 'children' | 'role'> {
  /** The person's name: the source of the initials and of the accessible name. */
  name: string
  /** Photo address. A load error falls back to initials until the address changes. */
  src?: string
  presence?: AvatarPresence
  size?: AvatarSize
  /** Caller-localized presence text appended to the accessible name ("Ada Lovelace, Away"). */
  presenceLabel?: string
  /** Inside a control that already names the person: hidden from assistive technology. */
  decorative?: boolean
}

function graphemes(value: string) {
  if (typeof Intl.Segmenter === 'function') return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].map(part => part.segment)
  return Array.from(value)
}

/** The first grapheme of the first and last name segments, or the first two of a single segment. */
export function avatarInitials(name: string) {
  const parts = name.trim().split(/\s+/u).filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return graphemes(parts[0]).slice(0, 2).join('').toLocaleUpperCase()
  return `${graphemes(parts[0])[0] ?? ''}${graphemes(parts.at(-1) ?? '')[0] ?? ''}`.toLocaleUpperCase()
}

export function Avatar({
  name,
  src,
  presence = 'none',
  size = 'md',
  presenceLabel,
  decorative = false,
  className,
  ...attributes
}: AvatarProps) {
  const [failedSrc, setFailedSrc] = React.useState<string>()
  if (!name.trim()) throw new Error('avatar-name-required')
  const showImage = Boolean(src) && failedSrc !== src
  const label = presenceLabel?.trim() ? `${name}, ${presenceLabel}` : name

  return (
    <span
      {...attributes}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : label}
      className={className ? `hl-avatar ${className}` : 'hl-avatar'}
      data-presence={presence === 'none' ? undefined : presence}
      data-size={size}
      role={decorative ? undefined : 'img'}
    >
      {showImage
        ? <img alt="" className="hl-avatar__image" onError={() => setFailedSrc(src)} src={src} />
        : <span className="hl-avatar__initials">{avatarInitials(name)}</span>}
      {presence === 'none' ? null : <span className="hl-avatar__presence" />}
    </span>
  )
}
