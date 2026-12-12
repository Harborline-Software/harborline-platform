import { fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'

import { Scheduler } from '../Scheduler'
import type { SchedulerEvent } from '../Scheduler.types'

// T-1319/defect-fixes. Auckland is UTC+12 in August, so local midnight is the previous UTC day.
const originalZone = process.env.TZ
process.env.TZ = 'Pacific/Auckland'
afterAll(() => { process.env.TZ = originalZone })
afterEach(() => vi.restoreAllMocks())

const date = new Date(2026, 7, 11, 9, 30)
const event: SchedulerEvent = { id: 'a', title: 'Inspection', start: new Date(2026, 7, 11, 9), end: new Date(2026, 7, 11, 10) }

describe('Scheduler culture defect fixes', () => {
  it.each([false, true])('shares the visible timed range with its accessible name (readOnly=%s)', (readOnly) => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US"><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip.querySelector('.hl-scheduler__event-time')).toHaveTextContent('9:00 AM – 10:00 AM')
    expect(chip).toHaveAccessibleName('Inspection: 9:00 AM – 10:00 AM')
    expect(chip.getAttribute('aria-label')).toContain('9:00 AM – 10:00 AM')
  })

  it.each([false, true])('separates the title and timed range in the DOM (readOnly=%s)', (readOnly) => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US"><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    const title = chip.querySelector('.hl-scheduler__event-title')!
    const time = chip.querySelector('.hl-scheduler__event-time')!
    expect(title.nextSibling?.nodeType).toBe(Node.TEXT_NODE)
    expect(title.nextSibling?.textContent).toBe(' ')
    expect(title.nextSibling?.nextSibling).toBe(time)
    expect(chip).toHaveAccessibleName('Inspection: 9:00 AM – 10:00 AM')
  })

  it.each([false, true])('preserves legacy names and supplies omitted time (readOnly=%s)', (readOnly) => {
    for (const [template, expectedName, expectedRange] of [
      ['{title} [{end}|{start}]', 'Inspection [10:00 AM|9:00 AM]', '10:00 AM|9:00 AM'],
      ['{title}', 'Inspection 9:00 AM – 10:00 AM', '9:00 AM – 10:00 AM'],
      ['', 'Inspection: 9:00 AM – 10:00 AM', '9:00 AM – 10:00 AM'],
    ]) {
      const { container, unmount } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabel': template }}><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
      const chip = container.querySelector('.hl-scheduler__event-main')!
      expect(chip.querySelector('.hl-scheduler__event-time')).toHaveTextContent(expectedRange)
      expect(chip).toHaveAccessibleName(expectedName)
      expect(chip.getAttribute('aria-label')).toContain(expectedRange)
      unmount()
    }
  })

  it.each([
    [false, '{title}: {start} then {start}–{end}', 'Inspection: 9:00 AM then 9:00 AM–10:00 AM 9:00 AM – 10:00 AM'],
    [true, '{title}: {start} then {start}–{end}', 'Inspection: 9:00 AM then 9:00 AM–10:00 AM 9:00 AM – 10:00 AM'],
    [false, '{title}: {end} then {end}–{start}', 'Inspection: 10:00 AM then 10:00 AM–9:00 AM 9:00 AM – 10:00 AM'],
    [true, '{title}: {end} then {end}–{start}', 'Inspection: 10:00 AM then 10:00 AM–9:00 AM 9:00 AM – 10:00 AM'],
  ])('keeps repeated time placeholders out of the shared range (readOnly=%s, template=%s)', (readOnly, template, expectedName) => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabel': template }}><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    const range = chip.querySelector('.hl-scheduler__event-time')!
    expect(range.textContent).toBe('9:00 AM – 10:00 AM')
    expect(chip).toHaveAccessibleName(expectedName)
    expect(chip.getAttribute('aria-label')).toContain('9:00 AM – 10:00 AM')
    expect(chip.textContent).not.toMatch(/[\uE000\uE001]/)
    expect(chip.getAttribute('aria-label')).not.toMatch(/[\uE000\uE001]/)
  })

  it.each([false, true])('does not place an interpolated title inside the visible range (readOnly=%s)', (readOnly) => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabel': '{start} {title} {end}' }}><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip.querySelector('.hl-scheduler__event-time')?.textContent).toBe('9:00 AM – 10:00 AM')
    expect(chip).toHaveAccessibleName('9:00 AM Inspection 10:00 AM 9:00 AM – 10:00 AM')
  })

  it.each([false, true])('uses the normal localized label for a whitespace-only timed override (readOnly=%s)', (readOnly) => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabel': '  \t ' }}><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} readOnly={readOnly} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip.querySelector('.hl-scheduler__event-time')?.textContent).toBe('9:00 AM – 10:00 AM')
    expect(chip).toHaveAccessibleName('Inspection: 9:00 AM – 10:00 AM')
  })

  it('does not put a recurrence note between the visible times', () => {
    const recurring = { ...event, recurrenceId: 'series', originalStart: event.start }
    const { container } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabelWithNote': '{title}: {start} {note} {end}' }}><Scheduler data={[recurring]} defaultDate={date} defaultView="week" now={date} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip.querySelector('.hl-scheduler__event-time')?.textContent).toBe('9:00 AM – 10:00 AM')
    expect(chip).toHaveAccessibleName('Inspection: 9:00 AM Recurring event (modified) 10:00 AM 9:00 AM – 10:00 AM')
  })

  it('keeps all-day overrides without adding a time', () => {
    const { container } = render(<HarborlineLocaleProvider locale="en-US" catalog={{ 'scheduler.eventLabel': '{title}' }}><Scheduler data={[{ ...event, allDay: true }]} defaultDate={date} defaultView="week" now={date} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip).toHaveAccessibleName('Inspection')
    expect(chip.querySelector('.hl-scheduler__event-time')).toBeNull()
  })

  it('keeps a localized RTL range in the visible text and name', () => {
    const { container } = render(<HarborlineLocaleProvider locale="ar-SA" direction="rtl"><Scheduler data={[event]} defaultDate={date} defaultView="week" now={date} /></HarborlineLocaleProvider>)
    const chip = container.querySelector('.hl-scheduler__event-main')!
    expect(chip.querySelector('.hl-scheduler__event-time')).toHaveTextContent('٩:٠٠ ص – ١٠:٠٠ ص')
    expect(chip).toHaveAccessibleName('Inspection: ٩:٠٠ ص – ١٠:٠٠ ص')
  })

  it('keys week columns by the local calendar date east of UTC', () => {
    const { container } = render(<Scheduler data={[]} defaultDate={date} defaultView="week" now={date} />)
    expect(Array.from(container.querySelectorAll('[data-day]'), node => node.getAttribute('data-day')))
      .toEqual(['2026-08-09', '2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15'])
  })

  it('dates month cells by the local calendar date east of UTC', () => {
    const { container } = render(<Scheduler data={[]} defaultDate={date} defaultView="month" now={date} />)
    const cells = Array.from(container.querySelectorAll('.hl-scheduler__month-day time'), node => node.getAttribute('datetime'))
    expect(cells[0]).toBe('2026-07-26')
    expect(cells).toContain('2026-08-11')
  })

  it('scrolls to the inline end with End in right-to-left', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    const { container } = render(
      <HarborlineLocaleProvider direction="rtl" locale="ar-SA">
        <Scheduler data={[]} defaultDate={date} defaultView="week" now={date} />
      </HarborlineLocaleProvider>,
    )
    const host = container.querySelector<HTMLElement>('.hl-scheduler__scroll')!
    Object.defineProperty(host, 'scrollLeft', { configurable: true, value: 0, writable: true })
    fireEvent.keyDown(host, { key: 'End' })
    expect(host.scrollLeft).toBe(-600)
    expect(host).toHaveAttribute('data-scroll-edge', 'end')
    fireEvent.keyDown(host, { key: 'Home' })
    expect(host.scrollLeft).toBe(0)
  })

  it('scrolls to the inline end with End in left-to-right', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    const { container } = render(<Scheduler data={[]} defaultDate={date} defaultView="week" now={date} />)
    const host = container.querySelector<HTMLElement>('.hl-scheduler__scroll')!
    Object.defineProperty(host, 'scrollLeft', { configurable: true, value: 0, writable: true })
    fireEvent.keyDown(host, { key: 'End' })
    expect(host.scrollLeft).toBe(600)
    expect(host).toHaveAttribute('data-scroll-edge', 'end')
  })

  it('scrolls by the rendered dir when it overrides the provider direction', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    const { container } = render(
      <HarborlineLocaleProvider direction="rtl" locale="ar-SA">
        <Scheduler data={[]} defaultDate={date} defaultView="week" dir="ltr" now={date} />
      </HarborlineLocaleProvider>,
    )
    const host = container.querySelector<HTMLElement>('.hl-scheduler__scroll')!
    Object.defineProperty(host, 'scrollLeft', { configurable: true, value: 0, writable: true })
    fireEvent.keyDown(host, { key: 'ArrowRight' })
    expect(host.scrollLeft).toBe(320)
    fireEvent.keyDown(host, { key: 'End' })
    expect(host.scrollLeft).toBe(600)
  })

  it('scrolls vertically with End when only the block axis overflows', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(401)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
    const { container } = render(<Scheduler data={[]} defaultDate={date} defaultView="week" now={date} />)
    const host = container.querySelector<HTMLElement>('.hl-scheduler__scroll')!
    Object.defineProperty(host, 'scrollLeft', { configurable: true, value: 0, writable: true })
    Object.defineProperty(host, 'scrollTop', { configurable: true, value: 0, writable: true })
    fireEvent.keyDown(host, { key: 'End' })
    expect(host.scrollTop).toBe(2000)
    expect(host.scrollLeft).toBe(0)
  })

  it('keeps the en-US week range and month cell day text', () => {
    const { container, unmount } = render(<Scheduler data={[]} defaultDate={date} defaultView="week" now={date} />)
    expect(container.querySelector('.hl-scheduler__range')?.textContent).toBe('Aug 9 – Aug 15, 2026')
    unmount()
    const month = render(<Scheduler data={[]} defaultDate={date} defaultView="month" now={date} />)
    expect(month.container.querySelector('.hl-scheduler__month-day time')?.textContent).toBe('26')
  })

  it('builds event, delete and week-range labels from catalog templates', () => {
    render(
      <HarborlineLocaleProvider
        catalog={{
          'scheduler.eventLabel': '{title} [{start}|{end}]',
          'scheduler.eventLabelWithNote': '{title} [{start}|{end}] ({note})',
          'scheduler.deleteEventNamed': 'Remove {title}',
          'scheduler.weekRange': 'from {start} until {end}',
        }}
        locale="en-US"
      >
        <Scheduler data={[event, { ...event, id: 'b', title: 'Drill', start: new Date(2026, 7, 12, 9), end: new Date(2026, 7, 12, 10), recurrenceRule: 'FREQ=DAILY;COUNT=1' }, { ...event, id: 'c', title: 'Moved', start: new Date(2026, 7, 13, 9), end: new Date(2026, 7, 13, 10), recurrenceId: 'b', originalStart: new Date(2026, 7, 13, 9) }]} defaultDate={date} defaultView="week" now={date} />
      </HarborlineLocaleProvider>,
    )
    expect(screen.getByRole('button', { name: /^Inspection \[[^|]+\|[^\]]+\]$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Drill \[[^|]+\|[^\]]+\] \(Recurring event\)$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Moved \[[^|]+\|[^\]]+\] \(Recurring event \(modified\)\)$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Inspection' })).toBeInTheDocument()
    expect(document.querySelector('.hl-scheduler__range')?.textContent).toMatch(/^from .+ until .+$/)
  })
})
