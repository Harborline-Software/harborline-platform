import { useState } from 'react'
import { Badge, Button, Card, CardActions, CardContent, CardDescription, CardFooter, CardHeader, CardMedia, CardOverline, CardTitle, Collapsible, IconButton, SelectField } from '@harborline-software/ui-react'

// T-1317: the Card examples the owner asked for. CardExamples.razor renders the same markup from the same data.
export type CardExampleId = 'card.area' | 'card.catalogue' | 'card.metrics' | 'card.distribution' | 'card.list' | 'card.bar-lists' | 'card.people' | 'card.teams' | 'card.outside' | 'card.sections'
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const portrait = (bg: string, skin: string, hair: string, shirt: string) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23${bg}'/%3E%3Cpath d='M10 64c2-13 11-19 22-19s20 6 22 19z' fill='%23${shirt}'/%3E%3Ccircle cx='32' cy='29' r='12' fill='%23${skin}'/%3E%3Cpath d='M19 28c-1-10 5-16 13-16s14 6 13 16c-3-6-8-8-13-8s-10 2-13 8z' fill='%23${hair}'/%3E%3C/svg%3E`
const faces = [
  portrait('3b5b7a', 'f1c7a5', '5a3825', '2f6f4f'), portrait('6b4a7a', 'c98b62', '1f1a17', 'c06a3a'),
  portrait('2f6b6b', '8d5a3b', '151210', '3f5fa8'), portrait('7a5a2f', 'f3d6bf', 'c9a35a', '7b3b5b'),
  portrait('4a5d2f', 'e0a98a', '7a3b22', '2d4b6b'), portrait('5a3b3b', '6e4a33', '2a2a2a', '8a8a3a'),
  portrait('2f4a6b', 'f0c9b0', '3a2a22', 'a84a4a'), portrait('3b3b5a', 'b07a56', 'd8d0c8', '4a7a5a'),
]
function Avatar({ face, initials, size }: { face?: number; initials?: string; size?: 'sm' | 'lg' }) {
  return face === undefined
    ? <span className="hl-gallery-avatar" data-size={size} aria-hidden="true">{initials}</span>
    : <img className="hl-gallery-avatar" data-size={size} src={faces[face]} alt="" />
}

const bands = [['critical', 'Critical'], ['poor', 'Poor'], ['fair', 'Fair'], ['none', 'Not recorded'], ['good', 'Good']] as const
const downloadIcon = <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 2v8m-3.5-3.5L8 10l3.5-3.5M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
const pinIcon = <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5.5 2h5m-4 0v4.5L4 9.5h8L9.5 6.5V2M8 9.5V14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
const linkIcon = <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
function AreaIcon({ kind }: { kind: string }) {
  if (kind === 'explain') return <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="#52525b" strokeWidth="5" /><path d="M16 5a11 11 0 0 1 9.5 5.5" fill="none" stroke="#a78bfa" strokeWidth="5" /></svg>
  const red = kind === 'sequence' ? [3, 6] : []
  return <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">{[14, 20, 10, 24, 18, 12, 22, 16].map((height, index) => <rect key={index} x={index * 4} y={30 - height} width="3" height={height} rx="1" fill={red.includes(index) ? '#f87171' : '#a78bfa'} />)}</svg>
}

const areas: { kind: string; title: string; question: string; figure: string; caption: string; tone?: Tone; rows: [Tone, string][]; more?: string }[] = [
  { kind: 'fund', title: 'Fund', question: 'What should we fund, and what does that leave open?', figure: '3', caption: 'decisions waiting', tone: 'danger', rows: [['warning', 'Approve the current plan, or keep the reserve for the roof programme'], ['danger', '7 mandatory requirements have no work planned']], more: 'and 1 more' },
  { kind: 'sequence', title: 'Sequence', question: 'Can the funded work actually be done?', figure: '2', caption: 'decisions waiting', tone: 'danger', rows: [['danger', '14 funded renovation phases close the same building twice'], ['warning', '1 renewal waits for roofing in the same block']] },
  { kind: 'explain', title: 'Explain', question: 'How sure are we, and why do the numbers say what they say?', figure: '5%', caption: 'assessment coverage', rows: [] },
]
const reports: { slug: string; title: string; description: string; segments: [string, number][]; count: string; label: string; records: string }[] = [
  { slug: 'asset-inventory', title: 'Asset inventory', description: 'What the organization owns: campuses, buildings, systems and equipment, with their condition.', segments: [['critical', 2], ['poor', 3], ['fair', 6], ['none', 3], ['good', 8]], count: '42', label: 'critical', records: '1,212 records' },
  { slug: 'assessment-coverage', title: 'Assessment coverage and data quality', description: 'Which buildings, equipment and systems have been inspected, and how complete the records are.', segments: [['critical', 18], ['good', 4]], count: '987', label: 'never inspected', records: '1,037 records' },
  { slug: 'facility-condition', title: 'Facility condition', description: 'What is the observed condition, what is failing first, and what it costs to put right.', segments: [['critical', 16], ['poor', 6]], count: '20', label: 'critical', records: '27 records' },
]
const metrics: { value: string; trend: string; rising?: boolean; term: string; definition: string; missing?: string }[] = [
  { value: '25 and 175', trend: 'no change in 4 weeks', term: 'Buildings and component sections', definition: 'Each building counts once; component sections are the parts a building is assessed in.' },
  { value: '$416.4M', trend: 'no change in 4 weeks', term: 'Buildings replacement value', definition: 'What it would cost to rebuild every building to its current specification.' },
  { value: '$19.0M', trend: '+$26k in 4 weeks', rising: true, term: 'Equipment and infrastructure value', definition: 'Replacement value of plant, equipment and site infrastructure.' },
  { value: '200 of 1,212', trend: 'no change in 4 weeks', term: 'Installed date recorded', definition: 'Records with an installation or last-renewal year.', missing: 'show the missing' },
]
const distribution = [42, 154, 323, 200, 493]
const waffle = [12, 40, 60, 30, 58]
const spotlight: [string, string, string, string][] = [
  ['BLR-02', 'Boiler 02, Main plant room', '$134k', 'Riverside Residential Campus'],
  ['RRC-RTU-01', 'Rooftop unit 01, Roof', '$52k', 'Riverside Residential Campus'],
  ['ETC-PMP-01', 'Pump 01, 2D05 Main mechanical room', '$21k', 'Elmwood Training Campus'],
  ['ETC-WH-02', 'Water heater 02, 2D05 Main mechanical room', '$20k', 'Elmwood Training Campus'],
  ['KLC-VF-01', 'Ventilation fan 01, Plant room', '$18k', 'Kestrel Learning Campus'],
]
const byCampus: [string, number, number][] = [['Riverside Residential Campus', 309, 100], ['Elmwood Training Campus', 288, 93], ['Kestrel Learning Campus', 214, 69], ['Southgate Campus', 161, 52], ['Lakeside Campus', 121, 39], ['Northfield Campus', 103, 33]]
const byBuilding: [string, number, number][] = [['Estates Store', 117, 100], ['Energy Centre', 75, 64], ['Ashby Hall', 74, 63], ['Grounds Depot', 70, 60], ['Wren Hall', 66, 56], ['Linden Hall', 62, 53]]
const multiples: [string, number[]][] = [
  ['Riverside Residential Campus', [4, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0]], ['Elmwood Training Campus', [1, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0]],
  ['Kestrel Learning Campus', [2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 2]], ['Southgate Campus', [4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ['Lakeside Campus', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ['Northfield Campus', [1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0]],
]
const people: { slug: string; name: string; detail: string; face?: number; initials?: string; away?: string; selected?: boolean }[] = [
  { slug: 'taylor-brennan', name: 'Taylor Brennan', detail: 'Plant lead · Plant · Riverside Residential Campus', face: 0 },
  { slug: 'devon-achebe', name: 'Devon Achebe', detail: 'Grounds lead · Grounds · Kestrel Learning Campus', face: 1 },
  { slug: 'avery-moreau', name: 'Avery Moreau', detail: 'Custodial lead · Custodial · Elmwood Training Campus', face: 3 },
  { slug: 'ola-mensah', name: 'Ola Mensah', detail: 'Custodian · Custodial · Lakeside Campus', face: 5, selected: true },
  { slug: 'sam-kato', name: 'Sam Kato', detail: 'Facilities coordinator · Planning · Elmwood Training Campus', face: 6, away: 'Away until Nov 24' },
  { slug: 'noa-fischer', name: 'Noa Fischer', detail: 'Custodian · Custodial · Kestrel Learning Campus', initials: 'NF' },
]
const teams: { slug: string; team: string; tone: Tone; lead: string; role: string; face: number; stack: (number | string)[]; more: string; facts: [string, string, string?][]; members: string[] }[] = [
  { slug: 'grounds', team: 'Grounds', tone: 'success', lead: 'Devon Achebe', role: 'Grounds lead', face: 1, stack: ['BE', 2, 4, 6, 7, 0], more: '+18', facts: [['25', 'people'], ['1', 'open role', 'open'], ['1', 'away', 'away']], members: ['Blake Eriksen', 'Rowan Ferreira', 'Quinn Adeyemi'] },
  { slug: 'plant', team: 'Plant', tone: 'warning', lead: 'Taylor Brennan', role: 'Plant lead', face: 0, stack: ['AF', 3, 5, 'DK', 2, 7], more: '+17', facts: [['24', 'people'], ['24', 'dotted line', 'dotted'], ['4', 'away', 'away']], members: ['Alex Fournier', 'Dana Kowal', 'Jules Okafor'] },
  { slug: 'planning', team: 'Planning', tone: 'info', lead: 'Lee Varga', role: 'Planning lead', face: 3, stack: [4, 6, 'FX', 1, 5, 2], more: '+16', facts: [['23', 'people'], ['2', 'away', 'away']], members: ['Frankie Xu', 'Morgan Lindqvist', 'Reese Kaur'] },
]
const endOptions = [{ value: 'none', label: 'No end date' }, { value: '30', label: 'In 30 days' }, { value: '90', label: 'In 90 days' }]
const areaOptions = [{ value: 'organization', label: 'Organization' }, { value: 'riverside', label: 'Riverside Residential Campus' }, { value: 'elmwood', label: 'Elmwood Training Campus' }]
const groupOptions = [{ value: 'stewards', label: 'Records stewards' }, { value: 'planners', label: 'Capital planners' }]

function Figure({ value, caption, tone }: { value: string; caption: string; tone?: Tone }) {
  return <p className="hl-gallery-card-figure"><span className="hl-gallery-card-big">{value}</span><span className="hl-gallery-card-caption" data-tone={tone}>{caption}</span></p>
}
function Legend({ counts }: { counts: number[] }) {
  return <ul className="hl-gallery-card-legend">{bands.map(([band, label], index) => <li key={band}><span className="hl-gallery-card-swatch" data-band={band} /><b>{counts[index]}</b>{label}</li>)}</ul>
}
const describe = (counts: number[]) => bands.map(([, label], index) => `${counts[index]} ${label}`).join(', ')
function BarList({ title, rows }: { title: string; rows: [string, number, number][] }) {
  return <Card><CardHeader><CardTitle as="h3">{title}</CardTitle></CardHeader><CardContent><ol className="hl-gallery-card-bars">{rows.map(([label, count, share]) => <li key={label}><span className="hl-gallery-card-bar" style={{ inlineSize: `${share}%` }} /><span>{label}</span><b>{count}</b></li>)}</ol></CardContent></Card>
}

function SectionCards() {
  const [end, setEnd] = useState('none')
  const [area, setArea] = useState('organization')
  const [group, setGroup] = useState('stewards')
  return <div className="hl-gallery-card-stack">
    <Card variant="raised"><CardHeader><CardTitle as="h3" overline>Access</CardTitle></CardHeader><CardContent>
      <dl className="hl-gallery-card-fields"><dt>Role and team</dt><dd><b>Director of Facilities</b> · Leadership team</dd><dd>From the HR directory. Change them there; groups that follow a role or team change with them.</dd><dt>Groups</dt><dd>In no admin group.</dd><dt>Admin areas</dt><dd>Holds no admin area.</dd></dl>
      <div className="hl-gallery-card-controls"><SelectField name="access-end" accessibleName="Access ends" options={endOptions} value={end} onValueChange={setEnd} /><SelectField name="access-area" accessibleName="Admin area" options={areaOptions} value={area} onValueChange={setArea} /><Button>Grant</Button><SelectField name="access-group" accessibleName="Group" options={groupOptions} value={group} onValueChange={setGroup} /><Button>Add to group</Button></div>
    </CardContent></Card>
    <Card variant="raised"><CardHeader><CardTitle as="h3" overline>Skills</CardTitle></CardHeader><CardContent><div className="hl-gallery-button-row"><Badge variant="secondary" appearance="subtle" shape="pill">Strategy</Badge><Badge variant="secondary" appearance="subtle" shape="pill">Vendors</Badge><Badge variant="secondary" appearance="subtle" shape="pill">Capital planning</Badge></div></CardContent></Card>
  </div>
}

export function CardExample({ scenarioId }: { scenarioId: CardExampleId }) {
  switch (scenarioId) {
    case 'card.area': return <div className="hl-gallery-card-grid">{areas.map(area => <Card key={area.kind} className="hl-gallery-card-area">
      <CardHeader><CardMedia><AreaIcon kind={area.kind} /></CardMedia><CardTitle as="h3">{area.title}</CardTitle><CardDescription>{area.question}</CardDescription></CardHeader>
      <CardContent><Figure value={area.figure} caption={area.caption} tone={area.tone} />{area.rows.length > 0 && <div className="hl-gallery-card-rows">{area.rows.map(([tone, text]) => <Card key={text} variant="flat" tone={tone} padding="sm"><CardContent>{text}</CardContent></Card>)}</div>}{area.more && <p className="hl-gallery-card-more">{area.more}</p>}</CardContent>
    </Card>)}</div>
    case 'card.catalogue': return <div className="hl-gallery-card-grid">{reports.map(report => <Card key={report.slug} interactive>
      <CardHeader><CardMedia><span className="hl-gallery-card-thumb" aria-hidden="true">{report.segments.map(([band, width], index) => <span key={index} data-band={band} style={{ flexGrow: width }} />)}</span></CardMedia><CardTitle as="h3"><a href={`#report-${report.slug}`}>{report.title}</a></CardTitle><CardDescription lines={2}>{report.description}</CardDescription>
        <CardActions><IconButton aria-label={`Download ${report.title}`} variant="outline" size="sm">{downloadIcon}</IconButton><IconButton aria-label={`Pin ${report.title}`} variant="outline" size="sm">{pinIcon}</IconButton></CardActions></CardHeader>
      <CardContent><Badge variant="danger" appearance="subtle" shape="pill"><b>{report.count}</b> {report.label}</Badge><p className="hl-gallery-card-count">{report.records}</p></CardContent>
    </Card>)}</div>
    case 'card.metrics': return <div className="hl-gallery-card-grid">{metrics.map(metric => <Card key={metric.term}><CardContent>
      <p className="hl-gallery-card-big">{metric.value}</p>
      <p className="hl-gallery-card-trend"><svg viewBox="0 0 96 24" width="96" height="24" aria-hidden="true"><polyline points={metric.rising ? '0,22 72,22 84,10 96,2' : '0,16 96,16'} fill="none" stroke="currentColor" strokeWidth="2" /></svg><span>{metric.trend}</span></p>
      <p className="hl-gallery-card-term"><dfn title={metric.definition}>{metric.term}</dfn>{metric.missing && <a href="#installed-missing">{metric.missing}</a>}</p>
    </CardContent></Card>)}</div>
    case 'card.distribution': return <div className="hl-gallery-card-stack">
      <Card><CardContent><Figure value="1,212" caption="records by condition band" /><Legend counts={distribution} /><div className="hl-gallery-card-segments" role="img" aria-label={describe(distribution)}>{bands.map(([band], index) => <span key={band} data-band={band} style={{ flexGrow: distribution[index] }} />)}</div></CardContent></Card>
      <Card><CardContent><Figure value="200" caption="records by condition band" /><Legend counts={waffle} /><div className="hl-gallery-card-waffle" role="img" aria-label={describe(waffle)}>{bands.flatMap(([band], index) => Array.from({ length: waffle[index] }, (_, cell) => <span key={`${band}-${cell}`} data-band={band} />))}</div></CardContent></Card>
    </div>
    case 'card.list': return <Card className="hl-gallery-card-narrow"><CardHeader><CardTitle as="h3">Look at these first</CardTitle></CardHeader><CardContent><ol className="hl-gallery-card-list">{spotlight.map(([code, name, cost, place]) => <li key={code}><a href={`#record-${code.toLowerCase()}`}>
      <span className="hl-gallery-card-list-name"><code>{code}</code> {name}</span><span className="hl-gallery-card-list-meta"><Badge variant="danger" appearance="subtle" shape="pill">Critical</Badge><span>{cost}</span></span><span className="hl-gallery-card-list-place">{place}</span><span className="hl-gallery-card-list-arrow" aria-hidden="true">→</span>
    </a></li>)}</ol></CardContent></Card>
    case 'card.bar-lists': return <div className="hl-gallery-card-stack">
      <div className="hl-gallery-card-grid" data-columns="2"><BarList title="Records by campus" rows={byCampus} /><BarList title="Records by building, top 6" rows={byBuilding} /></div>
      <Card><CardHeader><CardTitle as="h3">Records by installed or last renewed, each campus on the same scale</CardTitle></CardHeader><CardContent><div className="hl-gallery-card-multiples">{multiples.map(([campus, years]) => <figure key={campus}>
        <figcaption><span>{campus}</span><b>{years.reduce((total, value) => total + value, 0)}</b></figcaption>
        <div className="hl-gallery-card-columns" role="img" aria-label={`${campus}: ${years.map((value, index) => `${2026 + index} ${value}`).join(', ')}`}>{years.map((value, index) => <span key={index} style={{ blockSize: `${value * 25}%` }} />)}</div>
        <p className="hl-gallery-card-axis"><span>2026</span><span>2036</span></p>
      </figure>)}</div></CardContent></Card>
    </div>
    case 'card.people': return <div className="hl-gallery-card-grid">{people.map(person => <Card key={person.slug} interactive selected={person.selected} padding="sm">
      <CardHeader><CardMedia><Avatar face={person.face} initials={person.initials} /></CardMedia><CardTitle as="h3"><a href={`#person-${person.slug}`} aria-current={person.selected ? 'true' : undefined}>{person.name}</a></CardTitle><CardDescription lines={1}>{person.detail}</CardDescription>{person.away && <CardActions><span className="hl-gallery-card-status">{person.away}</span></CardActions>}</CardHeader>
    </Card>)}</div>
    case 'card.teams': return <div className="hl-gallery-card-grid">{teams.map(team => <Card key={team.slug} tone={team.tone} accentEdge interactive>
      <CardHeader><CardMedia ring><Avatar face={team.face} size="lg" /></CardMedia><CardOverline>{team.team}</CardOverline><CardTitle as="h3"><a href={`#team-${team.slug}`}>{team.lead}</a></CardTitle><CardDescription>{team.role}</CardDescription></CardHeader>
      <CardContent><p className="hl-gallery-avatar-stack">{team.stack.map(entry => typeof entry === 'number' ? <Avatar key={entry} face={entry} size="sm" /> : <Avatar key={entry} initials={entry} size="sm" />)}<span>{team.more}</span></p>
        <ul className="hl-gallery-card-facts">{team.facts.map(([count, label, kind]) => <li key={label} data-kind={kind}><b>{count}</b> {label}</li>)}</ul></CardContent>
      <CardFooter><Collapsible title="Show the team"><ul className="hl-gallery-card-names">{team.members.map(member => <li key={member}>{member}</li>)}</ul></Collapsible></CardFooter>
    </Card>)}</div>
    case 'card.outside': return <Card dashed><CardHeader><CardTitle as="h3" overline>Outside the reporting line</CardTitle><CardDescription>No manager here: contractors, new starts and people whose manager isn’t set.</CardDescription></CardHeader><CardContent>
      <Card variant="raised" interactive padding="sm" className="hl-gallery-card-pill"><CardHeader><CardMedia><Avatar face={4} /></CardMedia><CardTitle as="h4"><a href="#person-robin-castell">Robin Castell</a></CardTitle><CardDescription>Contractor, Northgate Mechanical</CardDescription></CardHeader></Card>
      <p className="hl-gallery-card-note">{linkIcon}<span>works with Taylor Brennan</span></p>
    </CardContent></Card>
    case 'card.sections': return <SectionCards />
  }
}
