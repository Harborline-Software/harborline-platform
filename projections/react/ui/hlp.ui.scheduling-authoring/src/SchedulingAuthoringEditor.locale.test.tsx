import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { defaultStrings } from '@harborline-platform/hlp.ui.default-strings'
import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'
import { SchedulingAuthoringEditor, type ScheduleBody, type ScheduleCatalogue, type ScheduleRefusal } from './index'

// Oracle (T-1321 acceptance a): a machine-derived en-XA catalog over the whole default-strings catalog. Every
// ASCII letter outside a {placeholder} becomes its fullwidth form and the text is bracketed, so any text node
// or accessible name that still holds an ASCII letter never reached the catalog. Host data in these renders is
// Greek, so it cannot hide or fake a leak; code, pre and textarea contents are producer data and are skipped.
const pseudo = (value: string) => `⟦ ${value.replace(/\{\w+\}|[A-Za-z]/g, match => match.length > 1 ? match : String.fromCodePoint(match.codePointAt(0)! + 0xfee0))} ⟧`
const pseudoCatalog = Object.fromEntries(Object.entries(defaultStrings).map(([key, value]) => [key, pseudo(value)]))
const greek: ScheduleCatalogue = {
  types: [{ id: 'τύπος', label: 'Τύπος' }],
  starts: [{ id: 'φόρμα', label: 'Φόρμα' }],
  legality: [{ id: 'νόμος', label: 'Νόμος' }],
  backends: [{ id: 'μηχανή', label: 'Μηχανή', guarantees: ['εγγύηση'] }],
  modules: [{ id: 'αλυσίδα', label: 'Αλυσίδα', scope: 'chain' }, { id: 'πόρος', label: 'Πόρος', scope: 'resource' }, { id: 'συμβάν', label: 'Συμβάν', scope: 'occurrence' }],
}
const refusals: ScheduleRefusal[] = [{ code: 'E1', pointer: '/name', target: 'όνομα', detail: { reason: 'x' } }]

function leaks(container: HTMLElement): { checked: number, leaked: string[] } {
  const leaked: string[] = []
  let checked = 0
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('code, pre, textarea')) continue
    checked++
    if (/[A-Za-z]/.test(node.textContent ?? '')) leaked.push(node.textContent ?? '')
  }
  for (const element of container.querySelectorAll('[aria-label]')) {
    checked++
    const name = element.getAttribute('aria-label') ?? ''
    if (/[A-Za-z]/.test(name)) leaked.push(`aria-label=${name}`)
  }
  return { checked, leaked }
}

function renderPseudo(value: ScheduleBody, extra: { refusals?: ScheduleRefusal[], catalogue?: ScheduleCatalogue } = {}) {
  return render(<HarborlineLocaleProvider locale="en-XA" catalog={pseudoCatalog}>
    <SchedulingAuthoringEditor value={value} catalogue={extra.catalogue ?? greek} refusals={extra.refusals ?? refusals} onChange={() => undefined} onCreate={() => undefined} />
  </HarborlineLocaleProvider>)
}

describe('Schedule editor locale (T-1321)', () => {
  it('renders every label, message and action pseudo-localized under en-XA', () => {
    const bodies: ScheduleBody[] = [
      { on_type_id: 'άγνωστο', due_date: '2026-01-01', window: { earliest: '', latest: '' }, tolerance: { early: '', late: '' }, escalation: { after: 'P1D', to: 'ομάδα' }, solver: { backend_id: 'μηχανή', parameters: {} }, modules: [{ module: 'αλυσίδα', parameters: {} }, { module: 'πόρος', parameters: {} }, { module: 'χαμένο', parameters: {} }] },
      { basis: { kind: 'threshold', reading: 'μέτρηση', crossing: 'above', value: 1 } },
      { basis: { kind: 'event_anchored_chain', anchor: 'α', nodes: [{ node_id: 'β', after_node_id: null, offset: '', tolerance: { early: '', late: '' }, window: { earliest: '', latest: '' } }] } },
      { basis: { kind: 'fixed_calendar', rrule: '' }, missed_behaviour: 'window_closed', problem_class: 'JobShop' },
      { basis: { kind: 'completion_offset', offset: '' } },
    ]
    for (const body of bodies) {
      const view = renderPseudo(body)
      const result = leaks(view.container)
      expect(result.leaked).toEqual([])
      expect(result.checked).toBeGreaterThan(20)
      view.unmount()
    }
    const empty = renderPseudo({}, { refusals: [], catalogue: {} })
    expect(leaks(empty.container).leaked).toEqual([])
    expect(screen.getByText(pseudo('No refusals supplied. The server must validate before publish.'))).toBeInTheDocument()
    empty.unmount()
  })

  it('pseudo-localizes every validation message under en-XA', () => {
    const view = renderPseudo({ basis: { kind: 'threshold', value: 1 }, solver: { backend_id: 'μηχανή', parameters: {} }, modules: [{ module: 'αλυσίδα', parameters: {} }] })
    fireEvent.blur(screen.getByLabelText(pseudo('Threshold')), { target: { value: 'ψ' } })
    fireEvent.blur(screen.getByLabelText(pseudo('Work budget')), { target: { value: 'ψ' } })
    fireEvent.blur(screen.getByLabelText(pseudo('Backend parameters')), { target: { value: '[' } })
    fireEvent.blur(screen.getByLabelText(pseudo('{label} parameters').replace('{label}', 'Αλυσίδα')), { target: { value: '[' } })
    const alerts = screen.getAllByRole('alert').map(alert => alert.textContent)
    expect(alerts).toEqual([
      pseudo('{label} must be an exact decimal with at most 15 significant digits and scale 28.').replace('{label}', pseudo('Threshold')),
      pseudo('{label} must be a 32-bit integer in plain decimal notation.').replace('{label}', pseudo('Work budget')),
      pseudo('{label} must be a JSON object.').replace('{label}', pseudo('Backend parameters')),
      pseudo('{label} must be a JSON object.').replace('{label}', pseudo('{label} parameters').replace('{label}', 'Αλυσίδα')),
    ])
    expect(leaks(view.container).leaked).toEqual([])
  })

  // Oracle (T-1321 acceptance b): literal translated strings written here, not derived from the catalog.
  it('lets a catalog override replace a label and templated messages', () => {
    render(<HarborlineLocaleProvider locale="de-DE" catalog={{
      'schedulingAuthoring.workBudget': 'Arbeitsbudget',
      'schedulingAuthoring.integerInvalid': '{label} muss eine ganze Zahl in Dezimalschreibweise sein.',
      'schedulingAuthoring.removeNode': 'Knoten {index} entfernen',
      'schedulingAuthoring.refusalAt': '{pointer}: {code}',
      'schedulingAuthoring.node': 'Knoten {index}',
    }}>
      <SchedulingAuthoringEditor value={{ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'n1' }] }, solver: {} }} refusals={[{ code: 'E1', pointer: '/name' }]} onChange={() => undefined} />
    </HarborlineLocaleProvider>)
    fireEvent.blur(screen.getByLabelText('Arbeitsbudget'), { target: { value: '1.5' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Arbeitsbudget muss eine ganze Zahl in Dezimalschreibweise sein.')
    expect(screen.getByLabelText('Arbeitsbudget')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Knoten 1 entfernen' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Knoten 1' })).toBeInTheDocument()
    const refusal = within(screen.getByRole('list')).getByRole('listitem')
    expect(refusal.textContent).toBe('/name: E1')
    expect([...refusal.querySelectorAll('code')].map(code => code.textContent)).toEqual(['/name', 'E1'])
  })

  it('preserves an unsupplied index in the unindexed due date label override', () => {
    render(<HarborlineLocaleProvider locale="de-DE" catalog={{ 'schedulingAuthoring.dueDate': 'Fällig am ({index})' }}>
      <SchedulingAuthoringEditor value={{ due_date: '2026-01-01' }} onChange={() => undefined} />
    </HarborlineLocaleProvider>)
    // The default-strings contract leaves unsupplied placeholders visible.
    expect(screen.getByDisplayValue('2026-01-01')).toHaveAccessibleName('Fällig am ({index})')
    expect(screen.getByText('Fällig am ({index})', { selector: 'label' })).toBeVisible()
  })

  // Oracle: literal translated strings written here. An unknown placeholder stays visible (default-strings invariant).
  it('localizes module scope words and the Remove action, and keeps an unknown refusal placeholder visible', () => {
    render(<HarborlineLocaleProvider locale="de-DE" catalog={{
      'common.remove': 'Entfernen',
      'schedulingAuthoring.moduleOption': '{label} — Bereich {scope}',
      'schedulingAuthoring.moduleOptionOptIn': '{label} — Bereich {scope} (ausdrücklich)',
      'schedulingAuthoring.option.chain': 'Kette',
      'schedulingAuthoring.option.resource': 'Ressource',
      'schedulingAuthoring.refusalAt': '{code} bei {pointer} ({extra})',
    }}>
      <SchedulingAuthoringEditor value={{ modules: [{ module: 'gone', parameters: {} }] }} catalogue={{ modules: [{ id: 'c', label: 'C', scope: 'chain' }, { id: 'r', label: 'R', scope: 'resource' }] }} refusals={[{ code: 'E1', pointer: '/name' }]} onChange={() => undefined} />
    </HarborlineLocaleProvider>)
    expect(screen.getByRole('checkbox', { name: 'C — Bereich Kette (ausdrücklich)' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'R — Bereich Ressource' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove unavailable module gone' })).toHaveTextContent(/^Entfernen$/)
    const refusal = within(screen.getByRole('list')).getByRole('listitem')
    expect(refusal.textContent).toBe('E1 bei /name ({extra})')
    expect([...refusal.querySelectorAll('code')].map(code => code.textContent)).toEqual(['E1', '/name'])
  })

  // Oracle: literal German overrides and literal en-US default strings written here (Gemini F3 on #647). An alert
  // already on screen re-resolves in the current locale; it does not keep the words it was raised in.
  it('re-resolves standing validation alerts when the locale changes', () => {
    const editor = <SchedulingAuthoringEditor value={{ basis: { kind: 'threshold', value: 1 }, solver: { parameters: {} }, modules: [{ module: 'm', parameters: {} }] }} catalogue={{ modules: [{ id: 'm', label: 'M', scope: 'resource' }] }} onChange={() => undefined} />
    const { rerender } = render(<HarborlineLocaleProvider locale="de-DE" catalog={{
      'schedulingAuthoring.threshold': 'Schwelle',
      'schedulingAuthoring.workBudget': 'Arbeitsbudget',
      'schedulingAuthoring.backendParameters': 'Backend-Parameter',
      'schedulingAuthoring.moduleParameters': '{label}-Parameter',
      'schedulingAuthoring.decimalInvalid': '{label} muss eine Dezimalzahl sein.',
      'schedulingAuthoring.integerInvalid': '{label} muss eine ganze Zahl sein.',
      'schedulingAuthoring.jsonObjectInvalid': '{label} muss ein JSON-Objekt sein.',
    }}>{editor}</HarborlineLocaleProvider>)
    fireEvent.blur(screen.getByLabelText('Schwelle'), { target: { value: 'x' } })
    fireEvent.blur(screen.getByLabelText('Arbeitsbudget'), { target: { value: 'x' } })
    fireEvent.blur(screen.getByLabelText('Backend-Parameter'), { target: { value: '[' } })
    fireEvent.blur(screen.getByLabelText('M-Parameter'), { target: { value: '[' } })
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([
      'Schwelle muss eine Dezimalzahl sein.',
      'Arbeitsbudget muss eine ganze Zahl sein.',
      'Backend-Parameter muss ein JSON-Objekt sein.',
      'M-Parameter muss ein JSON-Objekt sein.',
    ])
    rerender(<HarborlineLocaleProvider locale="en-US" catalog={{}}>{editor}</HarborlineLocaleProvider>)
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([
      'Threshold must be an exact decimal with at most 15 significant digits and scale 28.',
      'Work budget must be a 32-bit integer in plain decimal notation.',
      'Backend parameters must be a JSON object.',
      'M parameters must be a JSON object.',
    ])
  })
})
