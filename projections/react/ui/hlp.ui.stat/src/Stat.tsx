import * as React from 'react'

export type StatSize = 'md' | 'lg'
export type StatDirection = 'up' | 'down' | 'flat'
export type StatTone = 'neutral' | 'success' | 'warning' | 'danger'

export interface StatProps extends React.HTMLAttributes<HTMLDivElement> {
  /** md (default) for a KPI strip, lg for a card's headline figure. */
  size?: StatSize
  children: React.ReactNode
}

export interface StatPartProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

export interface StatCaptionProps extends StatPartProps {
  /** Which way the figure moved. Draws a decorative icon; the caption text still states the change. */
  direction?: StatDirection
  /** Whether this caption is good or bad news, independent of direction (more overdue work is up and danger). */
  tone?: StatTone
}

const classes = (base: string, className?: string) => className ? `${base} ${className}` : base

const paths: Record<StatDirection, string> = { up: 'M8 13V3M4 7l4-4 4 4', down: 'M8 3v10M4 9l4 4 4-4', flat: 'M3 8h10' }

/** One headline figure. Parts render in the caller's order, which is the reading order; CSS grid areas place them. */
export function Stat({ size = 'md', className, children, ...attributes }: StatProps) {
  return <div {...attributes} className={classes('hl-stat', className)} data-size={size}>{children}</div>
}

export function StatValue({ className, children, ...attributes }: StatPartProps) {
  return <div {...attributes} className={classes('hl-stat__value', className)}>{children}</div>
}

export function StatLabel({ className, children, ...attributes }: StatPartProps) {
  return <div {...attributes} className={classes('hl-stat__label', className)}>{children}</div>
}

export function StatCaption({ direction, tone = 'neutral', className, children, ...attributes }: StatCaptionProps) {
  return <div {...attributes} className={classes('hl-stat__caption', className)} data-direction={direction} data-tone={tone === 'neutral' ? undefined : tone}>
    {direction && <svg className="hl-stat__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d={paths[direction]} /></svg>}
    {children}
  </div>
}

/** Takes any child, usually a Chart sparkline. */
export function StatTrend({ className, children, ...attributes }: StatPartProps) {
  return <div {...attributes} className={classes('hl-stat__trend', className)}>{children}</div>
}
