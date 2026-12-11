import { withAction } from './gallery-actions'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { HarborlineLocaleProvider, Scheduler, type SchedulerEvent, type SchedulerProps, type SchedulerViewType } from '@harborline-software/ui-react'
import { Blueprint, type BlueprintSpecimens, type PlateId } from './Blueprint'

// T-1317: the Scheduler Blueprint, one story per plate. The specimen ids match
// specs/modules/ui/hlp.ui.scheduler/blueprint.json; the events and catalogs are the Scheduler scenario
// stories' own, restated so the scenario stories stay as they are.
const selectedDate = new Date(2026, 7, 11, 12, 0, 0)
const frozenNow = new Date(2026, 7, 11, 10, 15, 0)
const at = (dayOffset: number, hour: number, minute = 0) => new Date(2026, 7, 11 + dayOffset, hour, minute, 0)

const baseEvents: SchedulerEvent[] = [
  { id: 'all-day', title: 'Structure safety review', start: at(0, 0), end: at(1, 0), allDay: true, color: '#2563eb' },
  { id: 'capture', title: 'Photo-with-pose capture', start: at(0, 9), end: at(0, 10, 30), description: 'Capture grid C-14 and record camera pose.', color: '#0f766e' },
  { id: 'blueprint', title: 'Blueprint placement', start: at(0, 9, 30), end: at(0, 11), description: 'Place the captured pose within the primary structure.', color: '#7c3aed' },
  { id: 'handoff', title: 'Inspection handoff', start: at(0, 13), end: at(0, 14), color: '#b45309' },
  { id: 'field', title: 'Field verification', start: at(1, 8, 30), end: at(1, 10), color: '#be123c' },
]
const monthEvents: SchedulerEvent[] = [...baseEvents, ...Array.from({ length: 4 }, (_, index) => ({ id: `month-${index}`, title: `Additional review ${index + 1}`, start: at(0, 14 + index), end: at(0, 15 + index) }))]
const recurringMaster: SchedulerEvent = {
  id: 'recurring-review',
  title: 'Weekly spatial review',
  start: at(0, 15),
  end: at(0, 16),
  description: 'Review capture placement with the structural team.',
  recurrenceRule: 'FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8',
  recurrenceExceptions: [at(7, 15)],
  color: '#0f766e',
}
const pseudoEvents = baseEvents.map(event => ({ ...event, title: `⟦ ${event.title} ······ ⟧`, description: event.description ? `⟦ ${event.description} ······ ⟧` : undefined }))
const arabicEvents = baseEvents.map((event, index) => ({ ...event, title: ['مراجعة سلامة الهيكل', 'التقاط صورة مع الوضعية', 'موضع المخطط', 'تسليم الفحص', 'التحقق الميداني'][index]! }))
const pseudoCatalog = {
  'scheduler.day': '⟦ Đåÿ ··· ⟧',
  'scheduler.week': '⟦ Ŵëëķ ··· ⟧',
  'scheduler.month': '⟦ Møñţh ···· ⟧',
  'scheduler.agenda': '⟦ Åĝëñđå ······ ⟧',
  'scheduler.today': '⟦ Ţøđåÿ ···· ⟧',
  'scheduler.previous': '⟦ Þřëṽîøûš ······ ⟧',
  'scheduler.next': '⟦ Ñëxţ ··· ⟧',
  'scheduler.now': '⟦ Ñøŵ ··· ⟧',
  'scheduler.allDay': '⟦ Åļļ đåÿ ······ ⟧',
  'scheduler.noUpcomingEvents': '⟦ Ñø ûþçømîñĝ šçhëđûļëđ ëṽëñţš ········ ⟧',
  'scheduler.more': '⟦ +{count} møřë šçhëđûļëđ ëṽëñţš ······ ⟧',
}
const arabicCatalog = {
  'scheduler.day': 'اليوم',
  'scheduler.week': 'الأسبوع',
  'scheduler.month': 'الشهر',
  'scheduler.agenda': 'جدول الأعمال',
  'scheduler.today': 'اليوم الحالي',
  'scheduler.previous': 'السابق',
  'scheduler.next': 'التالي',
  'scheduler.now': 'الآن',
  'scheduler.allDay': 'طوال اليوم',
  'scheduler.noUpcomingEvents': 'لا توجد أحداث قادمة',
  'scheduler.more': '+{count} إضافية',
}

// The Scheduler is controlled here, as in the scenario stories: view and date live in state and the
// change callbacks write them back, so the toolbar navigates.
type LiveProps = Omit<SchedulerProps, 'view' | 'selectedDate' | 'onViewChange' | 'onDateChange' | 'data'> & { initialView: SchedulerViewType; data?: readonly SchedulerEvent[] }
function Live({ initialView, data = baseEvents, ...props }: LiveProps) {
  const [view, setView] = useState(initialView)
  const [date, setDate] = useState(selectedDate)
  return <Scheduler data={data} now={frozenNow} onDateChange={withAction('Scheduler.onDateChange', setDate)} onViewChange={withAction('Scheduler.onViewChange', setView)} selectedDate={date} view={view} {...props} />
}
// Editable specimens keep their own events, so add, move, edit and delete requests show their result.
function Editable({ initialView, initialData }: { initialView: SchedulerViewType; initialData: readonly SchedulerEvent[] }) {
  const [events, setEvents] = useState<readonly SchedulerEvent[]>(initialData)
  return <Live data={events} initialView={initialView}
    onEventAdd={withAction('Scheduler.onEventAdd', event => setEvents(current => [...current, event]))}
    onEventDelete={withAction('Scheduler.onEventDelete', event => setEvents(current => current.filter(candidate => candidate.id !== event.id && candidate.recurrenceId !== event.id)))}
    onEventUpdate={withAction('Scheduler.onEventUpdate', event => setEvents(current => upsert(current, event)))} />
}
// An occurrence edit arrives with the series id and an originalStart. Keep the master and store the edit as an
// exception with its own id, replacing any earlier exception for the same occurrence. Anything else replaces by id;
// a master update also drops stored exceptions for the occurrences it now excludes.
function upsert(current: readonly SchedulerEvent[], event: SchedulerEvent): readonly SchedulerEvent[] {
  const original = event.originalStart
  if (event.recurrenceId === undefined || !original) {
    const excluded = new Set((event.recurrenceExceptions ?? []).map(date => date.getTime()))
    return current
      .filter(candidate => !(candidate.recurrenceId === event.id && candidate.originalStart && excluded.has(candidate.originalStart.getTime())))
      .map(candidate => candidate.id === event.id ? event : candidate)
  }
  const sameOccurrence = (candidate: SchedulerEvent) => candidate.recurrenceId === event.recurrenceId && candidate.originalStart?.getTime() === original.getTime()
  return [...current.filter(candidate => !sameOccurrence(candidate)), { ...event, id: `${String(event.recurrenceId)}@${original.toISOString()}` }]
}

const week = <Live initialView="week" readOnly />
const specimens: BlueprintSpecimens = {
  anatomy: <Live initialView="day" readOnly />,
  states: [
    ['default', <Editable initialData={baseEvents} initialView="day" />],
    ['readonly', <Live initialView="day" readOnly />],
    ['empty', <Live accessibleName="Agenda schedule" data={[]} initialView="agenda" readOnly />],
    ['pseudo', <HarborlineLocaleProvider catalog={pseudoCatalog} locale="en-XA"><Live data={pseudoEvents} initialView="month" readOnly /></HarborlineLocaleProvider>],
    ['rtl', <div dir="rtl"><HarborlineLocaleProvider catalog={arabicCatalog} direction="rtl" locale="ar-SA"><Live data={arabicEvents} initialView="agenda" readOnly /></HarborlineLocaleProvider></div>],
    ['dark', <div className="hl-gallery-scene bp-scene" data-theme="dark"><Live initialView="day" readOnly /></div>],
  ],
  variants: [
    ['day', <Live initialView="day" readOnly />],
    ['week', <Live initialView="week" readOnly workingHours={{ start: 9, end: 17 }} />],
    ['month', <Live accessibleName="Month schedule" data={monthEvents} initialView="month" readOnly />],
    ['agenda', <Live initialView="agenda" readOnly />],
    ['views-subset', <Live initialView="day" readOnly views={[{ type: 'day', title: 'Day' }, { type: 'agenda', title: 'Agenda' }]} />],
    ['recurring', <Editable initialData={[...baseEvents, recurringMaster]} initialView="week" />],
  ],
  containers: [['sm', week], ['md', week], ['lg', week]],
}

function SchedulerBlueprint({ plate }: { plate: PlateId }) {
  return <HarborlineLocaleProvider locale="en-US"><Blueprint moduleId="hlp.ui.scheduler" plate={plate} specimens={specimens} /></HarborlineLocaleProvider>
}
const meta = { title: 'Platform/Scheduler/Blueprint', component: SchedulerBlueprint, parameters: { layout: 'fullscreen', controls: { disable: true } } } satisfies Meta<typeof SchedulerBlueprint>
export default meta
type Story = StoryObj<typeof meta>
// The export names give the story ids (platform-scheduler-blueprint--a1-anatomy), the same ids Blazing Story derives from the names.
export const A1_Anatomy: Story = { name: 'A1 Anatomy', args: { plate: 'A1' } }
export const A2_API: Story = { name: 'A2 API', args: { plate: 'A2' } }
export const A3_States: Story = { name: 'A3 States', args: { plate: 'A3' } }
export const A4_Density_and_variants: Story = { name: 'A4 Density and variants', args: { plate: 'A4' } }
export const A5_Screen_sizes: Story = { name: 'A5 Screen sizes', args: { plate: 'A5' } }
export const B1_Usage: Story = { name: 'B1 Usage', args: { plate: 'B1' } }
export const B2_Contract: Story = { name: 'B2 Contract', args: { plate: 'B2' } }
export const B3_Behaviour: Story = { name: 'B3 Behaviour', args: { plate: 'B3' } }
export const C1_Acceptance: Story = { name: 'C1 Acceptance', args: { plate: 'C1' } }
