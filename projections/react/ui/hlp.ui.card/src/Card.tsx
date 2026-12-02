import * as React from 'react'

export type CardVariant = 'flat' | 'raised' | 'outlined' | 'elevated'
export type CardPadding = 'none' | 'sm' | 'md' | 'lg'
export type CardOrientation = 'vertical' | 'horizontal'
export type CardTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export type CardAccent = 'none' | 'top'

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant
  padding?: CardPadding
  orientation?: CardOrientation
  separators?: boolean
  tone?: CardTone
  accent?: CardAccent
  interactive?: boolean
  selected?: boolean
  asChild?: boolean
  children: React.ReactNode
}

export interface CardHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

export interface CardTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  as?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
  href?: string
  children: React.ReactNode
}

export interface CardDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {
  lines?: 1 | 2 | 3
  children: React.ReactNode
}

export interface CardContentProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

export interface CardFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

export interface CardMediaProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

export interface CardOverlineProps extends React.HTMLAttributes<HTMLParagraphElement> {
  children: React.ReactNode
}

export interface CardActionsProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode
}

interface CardContextValue {
  orientation: CardOrientation
  padding: CardPadding
  selected?: boolean
}

const CardContext = React.createContext<CardContextValue>({ orientation: 'vertical', padding: 'md' })
const classes = (...values: Array<string | undefined>) => values.filter(Boolean).join(' ')
const flag = (value: boolean | undefined) => (value ? 'true' : undefined)

interface SlottableProps extends React.HTMLAttributes<HTMLElement> {
  [attribute: `data-${string}`]: string | undefined
}

function renderAsChild(
  children: React.ReactNode,
  rootProps: SlottableProps,
): React.ReactElement {
  const child = React.Children.only(children)
  if (!React.isValidElement<SlottableProps>(child)) throw new Error('card-as-child-requires-element')

  const mergedProps: Record<string, unknown> = {
    ...rootProps,
    ...child.props,
    className: classes(rootProps.className, child.props.className),
    style: { ...rootProps.style, ...child.props.style },
  }
  const rootRecord = rootProps as unknown as Record<string, unknown>
  const childRecord = child.props as unknown as Record<string, unknown>

  for (const name of Object.keys(childRecord)) {
    const rootHandler = rootRecord[name]
    const childHandler = childRecord[name]
    if (/^on[A-Z]/.test(name) && typeof rootHandler === 'function' && typeof childHandler === 'function') {
      mergedProps[name] = (...args: unknown[]) => {
        childHandler(...args)
        rootHandler(...args)
      }
    }
  }

  return React.cloneElement(child, mergedProps as unknown as Partial<SlottableProps>)
}

export function Card({
  variant = 'outlined',
  padding = 'md',
  orientation = 'vertical',
  separators = false,
  tone,
  accent,
  interactive,
  selected,
  asChild = false,
  children,
  className,
  ...hostAttributes
}: CardProps) {
  const rootProps: SlottableProps = {
    ...hostAttributes,
    className: classes('hl-card', className),
    'data-hl-variant': variant,
    'data-hl-padding': padding,
    'data-hl-orientation': orientation,
    'data-hl-separators': separators ? 'true' : 'false',
    'data-hl-tone': tone,
    'data-hl-accent': accent === 'top' ? 'top' : undefined,
    'data-hl-interactive': flag(interactive),
    'data-hl-selected': flag(selected),
  }

  return (
    <CardContext.Provider value={{ orientation, padding, selected }}>
      {asChild ? renderAsChild(children, rootProps) : <div {...rootProps}>{children}</div>}
    </CardContext.Provider>
  )
}

export function CardHeader({ children, className, ...hostAttributes }: CardHeaderProps) {
  const { padding } = React.useContext(CardContext)
  return (
    <div
      {...hostAttributes}
      className={classes('hl-card__header', className)}
      data-hl-padding={padding}
    >
      {children}
    </div>
  )
}

export function CardTitle({ as: Heading = 'h3', href, children, className, ...hostAttributes }: CardTitleProps) {
  const { selected } = React.useContext(CardContext)
  return (
    <Heading {...hostAttributes} className={classes('hl-card__title', className)}>
      {href === undefined ? children : <a className="hl-card__link" href={href} aria-current={selected ? 'true' : undefined}>{children}</a>}
    </Heading>
  )
}

export function CardDescription({ lines, children, className, ...hostAttributes }: CardDescriptionProps) {
  if (lines !== undefined && ![1, 2, 3].includes(lines)) throw new Error('card-description-lines-invalid')
  return (
    <p {...hostAttributes} className={classes('hl-card__description', className)} data-hl-clamp={lines?.toString()}>
      {children}
    </p>
  )
}

export function CardContent({ children, className, ...hostAttributes }: CardContentProps) {
  const { orientation, padding } = React.useContext(CardContext)
  return (
    <div
      {...hostAttributes}
      className={classes('hl-card__content', className)}
      data-hl-flex={orientation === 'horizontal' ? 'true' : 'false'}
      data-hl-padding={padding}
    >
      {children}
    </div>
  )
}

export function CardFooter({ children, className, ...hostAttributes }: CardFooterProps) {
  const { padding } = React.useContext(CardContext)
  return (
    <div
      {...hostAttributes}
      className={classes('hl-card__footer', className)}
      data-hl-padding={padding}
    >
      {children}
    </div>
  )
}

export function CardMedia({ children, className, ...hostAttributes }: CardMediaProps) {
  return (
    <div {...hostAttributes} className={classes('hl-card__media', className)}>
      {children}
    </div>
  )
}

export function CardOverline({ children, className, ...hostAttributes }: CardOverlineProps) {
  return (
    <p {...hostAttributes} className={classes('hl-card__overline', className)}>
      {children}
    </p>
  )
}

export function CardActions({ children, className, ...hostAttributes }: CardActionsProps) {
  return (
    <div {...hostAttributes} className={classes('hl-card__actions', className)}>
      {children}
    </div>
  )
}
