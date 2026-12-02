import { Badge, Card, CardActions, CardContent, CardDescription, CardFooter, CardHeader, CardMedia, CardOverline, CardTitle, Chart, Collapsible, IconButton } from '@harborline-software/ui-react'

// T-1317: every example composes the same Card parts with Badge, Chart, IconButton and Collapsible. Pieces no platform
// component owns yet are plain markup marked "ponytail:" with the component that should own them.
// CardExamples.razor renders the same markup from the same data.
export type CardExampleId = 'card.area' | 'card.catalogue' | 'card.metrics' | 'card.distribution' | 'card.list' | 'card.bar-lists' | 'card.people' | 'card.teams'
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

// ponytail: stand-in for the Avatar component (PR #615), including its ring and the avatar stack; phase 2 replaces it.
const portrait = (bg: string, skin: string, hair: string, shirt: string) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23${bg}'/%3E%3Cpath d='M10 64c2-13 11-19 22-19s20 6 22 19z' fill='%23${shirt}'/%3E%3Ccircle cx='32' cy='29' r='12' fill='%23${skin}'/%3E%3Cpath d='M19 28c-1-10 5-16 13-16s14 6 13 16c-3-6-8-8-13-8s-10 2-13 8z' fill='%23${hair}'/%3E%3C/svg%3E`
const faces = [
  portrait('3b5b7a', 'f1c7a5', '5a3825', '2f6f4f'), portrait('6b4a7a', 'c98b62', '1f1a17', 'c06a3a'),
  portrait('2f6b6b', '8d5a3b', '151210', '3f5fa8'), portrait('7a5a2f', 'f3d6bf', 'c9a35a', '7b3b5b'),
  portrait('4a5d2f', 'e0a98a', '7a3b22', '2d4b6b'), portrait('5a3b3b', '6e4a33', '2a2a2a', '8a8a3a'),
  portrait('2f4a6b', 'f0c9b0', '3a2a22', 'a84a4a'), portrait('3b3b5a', 'b07a56', 'd8d0c8', '4a7a5a'),
]
function Avatar({ face, initials, size, ring }: { face?: number; initials?: string; size?: 'sm' | 'lg'; ring?: boolean }) {
  return face === undefined
    ? <span className="hl-gallery-avatar" data-size={size} aria-hidden="true">{initials}</span>
    : <img className="hl-gallery-avatar" data-size={size} data-ring={ring ? 'true' : undefined} src={faces[face]} alt="" />
}

const bands = [['critical', 'Critical'], ['poor', 'Poor'], ['fair', 'Fair'], ['none', 'Not recorded'], ['good', 'Good']] as const
const describe = (counts: number[]) => bands.map(([, label], index) => `${counts[index]} ${label}`).join(', ')
const downloadIcon = <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 2v8m-3.5-3.5L8 10l3.5-3.5M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
const pinIcon = <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M5.5 2h5m-4 0v4.5L4 9.5h8L9.5 6.5V2M8 9.5V14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
// ponytail: column glyph until Chart has a bar kind.
const glyph = (red: number[]) => <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">{[14, 20, 10, 24, 18, 12, 22, 16].map((height, index) => <rect key={index} x={index * 4} y={30 - height} width="3" height={height} rx="1" fill={red.includes(index) ? '#f87171' : '#a78bfa'} />)}</svg>
// ponytail: headline figure until a Stat component exists.
const figure = (value: string, caption?: string, tone?: Tone) => <p className="hl-gallery-card-figure"><span className="hl-gallery-card-big">{value}</span>{caption && <span className="hl-gallery-card-caption" data-tone={tone}>{caption}</span>}</p>
const legend = (counts: number[]) => <div className="hl-gallery-card-chips">{bands.map(([band, label], index) => <Badge key={band} fillMode="outline" rounded="full" leadingIcon={<span className="hl-gallery-card-swatch" data-band={band} />}><b>{counts[index]}</b> {label}</Badge>)}</div>

const areas: { kind: string; title: string; question: string; figure: string; caption: string; tone?: Tone; rows: [Tone, string][]; more?: string; coverage?: number }[] = [
  { kind: 'fund', title: 'Fund', question: 'What should we fund, and what does that leave open?', figure: '3', caption: 'decisions waiting', tone: 'danger', rows: [['warning', 'Approve the current plan, or keep the reserve for the roof programme'], ['danger', '7 mandatory requirements have no work planned']], more: 'and 1 more' },
  { kind: 'sequence', title: 'Sequence', question: 'Can the funded work actually be done?', figure: '2', caption: 'decisions waiting', tone: 'danger', rows: [['danger', '14 funded renovation phases close the same building twice'], ['warning', '1 renewal waits for roofing in the same block']] },
  { kind: 'explain', title: 'Explain', question: 'How sure are we, and why do the numbers say what they say?', figure: '5%', caption: 'assessment coverage', rows: [], coverage: 5 },
]
const reports: { slug: string; title: string; description: string; segments: [string, number][]; count: string; label: string; records: string }[] = [
  { slug: 'asset-inventory', title: 'Asset inventory', description: 'What the organization owns: campuses, buildings, systems and equipment, with their condition.', segments: [['critical', 2], ['poor', 3], ['fair', 6], ['none', 3], ['good', 8]], count: '42', label: 'critical', records: '1,212 records' },
  { slug: 'assessment-coverage', title: 'Assessment coverage and data quality', description: 'Which buildings, equipment and systems have been inspected, and how complete the records are.', segments: [['critical', 18], ['good', 4]], count: '987', label: 'never inspected', records: '1,037 records' },
  { slug: 'facility-condition', title: 'Facility condition', description: 'What is the observed condition, what is failing first, and what it costs to put right.', segments: [['critical', 16], ['poor', 6]], count: '20', label: 'critical', records: '27 records' },
]
const weeks = ['4 weeks ago', '3 weeks ago', '2 weeks ago', 'Last week', 'This week']
const metrics: { value: string; trend: string; values: number[]; term: string; definition: string; missing?: string }[] = [
  { value: '25 and 175', trend: 'no change in 4 weeks', values: [175, 175, 175, 175, 175], term: 'Buildings and component sections', definition: 'Each building counts once; component sections are the parts a building is assessed in.' },
  { value: '$416.4M', trend: 'no change in 4 weeks', values: [416.4, 416.4, 416.4, 416.4, 416.4], term: 'Buildings replacement value', definition: 'What it would cost to rebuild every building to its current specification.' },
  { value: '$19.0M', trend: '+$26k in 4 weeks', values: [18.974, 18.974, 18.974, 18.98, 19], term: 'Equipment and infrastructure value', definition: 'Replacement value of plant, equipment and site infrastructure.' },
  { value: '200 of 1,212', trend: 'no change in 4 weeks', values: [200, 200, 200, 200, 200], term: 'Installed date recorded', definition: 'Records with an installation or last-renewal year.', missing: 'show the missing' },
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
const barLists: [string, [string, number, number][]][] = [
  ['Records by campus', [['Riverside Residential Campus', 309, 100], ['Elmwood Training Campus', 288, 93], ['Kestrel Learning Campus', 214, 69], ['Southgate Campus', 161, 52], ['Lakeside Campus', 121, 39], ['Northfield Campus', 103, 33]]],
  ['Records by building, top 6', [['Estates Store', 117, 100], ['Energy Centre', 75, 64], ['Ashby Hall', 74, 63], ['Grounds Depot', 70, 60], ['Wren Hall', 66, 56], ['Linden Hall', 62, 53]]],
]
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
const teams: { slug: string; team: string; tone: Tone; lead: string; role: string; face: number; stack: (number | string)[]; more: string; people: string; open?: string; dotted?: string; away?: string; members: string[] }[] = [
  { slug: 'grounds', team: 'Grounds', tone: 'success', lead: 'Devon Achebe', role: 'Grounds lead', face: 1, stack: ['BE', 2, 4, 6, 7, 0], more: '+18', people: '25', open: '1', away: '1', members: ['Blake Eriksen', 'Rowan Ferreira', 'Quinn Adeyemi'] },
  { slug: 'plant', team: 'Plant', tone: 'warning', lead: 'Taylor Brennan', role: 'Plant lead', face: 0, stack: ['AF', 3, 5, 'DK', 2, 7], more: '+17', people: '24', dotted: '24', away: '4', members: ['Alex Fournier', 'Dana Kowal', 'Jules Okafor'] },
  { slug: 'planning', team: 'Planning', tone: 'info', lead: 'Lee Varga', role: 'Planning lead', face: 3, stack: [4, 6, 'FX', 1, 5, 2], more: '+16', people: '23', away: '2', members: ['Frankie Xu', 'Morgan Lindqvist', 'Reese Kaur'] },
]

export function CardExample({ scenarioId }: { scenarioId: CardExampleId }) {
  switch (scenarioId) {
    case 'card.area': return <div className="hl-gallery-card-grid">{areas.map(area => <Card key={area.kind}>
      <CardHeader><CardMedia>{area.coverage === undefined ? glyph(area.kind === 'sequence' ? [3, 6] : []) : <Chart definition={{ kind: 'donut', accessibleName: `${area.caption}: ${area.coverage}%`, legend: 'hidden', tooltip: 'disabled', slices: [{ label: 'Assessed', value: area.coverage }, { label: 'Not assessed', value: 100 - area.coverage }] }} />}</CardMedia>
        <CardTitle as="h3">{area.title}</CardTitle><CardDescription>{area.question}</CardDescription></CardHeader>
      {/* ponytail: toned decision rows and the overflow line until a List component exists. */}
      <CardContent>{figure(area.figure, area.caption, area.tone)}{area.rows.length > 0 && <ul className="hl-gallery-card-rows">{area.rows.map(([tone, text]) => <li key={text} data-tone={tone}>{text}</li>)}</ul>}{area.more && <p className="hl-gallery-card-muted">{area.more}</p>}</CardContent>
    </Card>)}</div>
    case 'card.catalogue': return <div className="hl-gallery-card-grid">{reports.map(report => <Card key={report.slug} interactive>
      <CardHeader><CardMedia><span className="hl-gallery-card-thumb" aria-hidden="true">{report.segments.map(([band, width], index) => <span key={index} data-band={band} style={{ flexGrow: width }} />)}</span></CardMedia><CardTitle as="h3" href={`#report-${report.slug}`}>{report.title}</CardTitle><CardDescription lines={2}>{report.description}</CardDescription>
        <CardActions><IconButton aria-label={`Download ${report.title}`} variant="outline" size="sm">{downloadIcon}</IconButton><IconButton aria-label={`Pin ${report.title}`} variant="outline" size="sm">{pinIcon}</IconButton></CardActions></CardHeader>
      <CardContent><div className="hl-gallery-card-chips"><Badge themeColor="error" fillMode="flat" rounded="full"><b>{report.count}</b> {report.label}</Badge></div><p className="hl-gallery-card-muted">{report.records}</p></CardContent>
    </Card>)}</div>
    case 'card.metrics': return <div className="hl-gallery-card-grid">{metrics.map(metric => <Card key={metric.term}><CardContent>
      {figure(metric.value)}
      <div className="hl-gallery-card-trend"><Chart definition={{ kind: 'line', accessibleName: `${metric.term}, last 4 weeks`, legend: 'hidden', tooltip: 'disabled', categories: weeks, series: [{ name: metric.term, values: metric.values }] }} /><span>{metric.trend}</span></div>
      <p className="hl-gallery-card-term"><dfn title={metric.definition}>{metric.term}</dfn>{metric.missing && <a href="#installed-missing">{metric.missing}</a>}</p>
    </CardContent></Card>)}</div>
    case 'card.distribution': return <div className="hl-gallery-card-stack">
      {/* ponytail: segmented bar and waffle until Chart has proportion kinds. */}
      <Card><CardContent>{figure('1,212', 'records by condition band')}{legend(distribution)}<div className="hl-gallery-card-segments" role="img" aria-label={describe(distribution)}>{bands.map(([band], index) => <span key={band} data-band={band} style={{ flexGrow: distribution[index] }} />)}</div></CardContent></Card>
      <Card><CardContent>{figure('200', 'records by condition band')}{legend(waffle)}<div className="hl-gallery-card-waffle" role="img" aria-label={describe(waffle)}>{bands.flatMap(([band], index) => Array.from({ length: waffle[index] }, (_, cell) => <span key={`${band}-${cell}`} data-band={band} />))}</div></CardContent></Card>
    </div>
    case 'card.list': return <Card><CardHeader><CardTitle as="h3">Look at these first</CardTitle></CardHeader>
      {/* ponytail: linked rows until a List component exists. */}
      <CardContent><ol className="hl-gallery-card-list">{spotlight.map(([code, name, cost, place]) => <li key={code}><a href={`#record-${code.toLowerCase()}`}>
        <span className="hl-gallery-card-list-name"><code>{code}</code> {name}</span><span className="hl-gallery-card-list-meta"><Badge themeColor="error" fillMode="flat" rounded="full">Critical</Badge><span>{cost}</span></span><span className="hl-gallery-card-list-place">{place}</span><span className="hl-gallery-card-list-arrow" aria-hidden="true">→</span>
      </a></li>)}</ol></CardContent></Card>
    case 'card.bar-lists': return <div className="hl-gallery-card-stack">
      {/* ponytail: bar lists and small multiples until Chart has bar and column kinds. */}
      <div className="hl-gallery-card-grid" data-columns="2">{barLists.map(([title, rows]) => <Card key={title}><CardHeader><CardTitle as="h3">{title}</CardTitle></CardHeader><CardContent><ol className="hl-gallery-card-bars">{rows.map(([label, count, share]) => <li key={label}><span className="hl-gallery-card-bar" style={{ inlineSize: `${share}%` }} /><span>{label}</span><b>{count}</b></li>)}</ol></CardContent></Card>)}</div>
      <Card><CardHeader><CardTitle as="h3">Records by installed or last renewed, each campus on the same scale</CardTitle></CardHeader><CardContent><div className="hl-gallery-card-multiples">{multiples.map(([campus, years]) => <figure key={campus}>
        <figcaption><span>{campus}</span><b>{years.reduce((total, value) => total + value, 0)}</b></figcaption>
        <div className="hl-gallery-card-columns" role="img" aria-label={`${campus}: ${years.map((value, index) => `${2026 + index} ${value}`).join(', ')}`}>{years.map((value, index) => <span key={index} style={{ blockSize: `${value * 25}%` }} />)}</div>
        <p className="hl-gallery-card-axis"><span>2026</span><span>2036</span></p>
      </figure>)}</div></CardContent></Card>
    </div>
    case 'card.people': return <div className="hl-gallery-card-grid">{people.map(person => <Card key={person.slug} interactive selected={person.selected} padding="sm">
      <CardHeader><CardMedia><Avatar face={person.face} initials={person.initials} /></CardMedia><CardTitle as="h3" href={`#person-${person.slug}`}>{person.name}</CardTitle><CardDescription lines={1}>{person.detail}</CardDescription>{person.away && <CardActions><Badge themeColor="warning" fillMode="flat" rounded="full">{person.away}</Badge></CardActions>}</CardHeader>
    </Card>)}</div>
    case 'card.teams': return <div className="hl-gallery-card-grid">{teams.map(team => <Card key={team.slug} tone={team.tone} accent="top" interactive>
      <CardHeader><CardMedia><Avatar face={team.face} size="lg" ring /></CardMedia><CardOverline>{team.team}</CardOverline><CardTitle as="h3" href={`#team-${team.slug}`}>{team.lead}</CardTitle><CardDescription>{team.role}</CardDescription></CardHeader>
      <CardContent><p className="hl-gallery-avatar-stack">{team.stack.map(entry => typeof entry === 'number' ? <Avatar key={entry} face={entry} size="sm" /> : <Avatar key={entry} initials={entry} size="sm" />)}<span>{team.more}</span></p>
        <div className="hl-gallery-card-chips"><Badge fillMode="outline" rounded="full"><b>{team.people}</b> people</Badge>{team.open && <Badge fillMode="outline" rounded="full" dashed><b>{team.open}</b> open role</Badge>}{team.dotted && <Badge themeColor="warning" fillMode="outline" rounded="full" dashed><b>{team.dotted}</b> dotted line</Badge>}{team.away && <Badge themeColor="warning" fillMode="outline" rounded="full"><b>{team.away}</b> away</Badge>}</div></CardContent>
      <CardFooter><Collapsible title="Show the team"><ul className="hl-gallery-card-names">{team.members.map(member => <li key={member}>{member}</li>)}</ul></Collapsible></CardFooter>
    </Card>)}</div>
  }
}
