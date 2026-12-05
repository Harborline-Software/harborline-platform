import * as React from 'react'
import { safeUrl } from '../../hlp.ui.button/src/safe-url.js'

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

// Intl.Segmenter is ES2022, this package's target, so there is no code-point fallback to split a grapheme.
function graphemes(value: string) {
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].map(part => part.segment)
}

// The locale-independent simple Unicode mapping, as .NET's ToUpperInvariant: a code point whose
// uppercase is longer than one code point (ß to SS) is kept.
function upper(value: string) {
  return Array.from(value, char => {
    const mapped = char.toUpperCase()
    return Array.from(mapped).length === 1 ? mapped : char
  }).join('')
}

/** The first grapheme of the first and last name segments, or the first two of a single segment. */
export function avatarInitials(name: string) {
  const parts = name.trim().split(/\s+/u).filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return upper(graphemes(parts[0]).slice(0, 2).join(''))
  return upper(`${graphemes(parts[0])[0] ?? ''}${graphemes(parts.at(-1) ?? '')[0] ?? ''}`)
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
  // The failure belongs to the source it happened on; any change of source tries the image again.
  const [image, setImage] = React.useState({ src, failed: false })
  if (image.src !== src) setImage({ src, failed: false })
  if (!name.trim()) throw new Error('avatar-name-required')
  const showImage = safeUrl(src, true) && !(image.src === src && image.failed)
  const label = presence !== 'none' && presenceLabel?.trim() ? `${name}, ${presenceLabel}` : name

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
        ? <img alt="" className="hl-avatar__image" onError={() => setImage({ src, failed: true })} src={src} />
        : <span className="hl-avatar__initials">{avatarInitials(name)}</span>}
      {presence === 'none' ? null : <span className="hl-avatar__presence" />}
    </span>
  )
}
