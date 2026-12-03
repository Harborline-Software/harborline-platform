import type { ReactNode } from 'react'

// T-1317: the component Blueprint page skeleton. It renders only the live specimens; the shared
// gallery/blueprint/blueprint.js fills every [data-bp-fill] slot from the generated blueprint data and
// measures the anatomy specimen. Blazor renders the same skeleton (Stories/Blueprint.razor).
export type Specimen = readonly [id: string, content: ReactNode]
export interface BlueprintProps {
  moduleId: string
  anatomy: ReactNode
  states: readonly Specimen[]
  variants: readonly Specimen[]
  containers: readonly Specimen[]
}

function Plate({ id, children }: { id: string; children?: ReactNode }) {
  return <section className="bp-plate" data-bp-plate={id}>
    <div className="bp-code" data-bp-fill={`${id}:code`} />
    {children ?? <div className="bp-body" data-bp-fill={id} />}
  </section>
}

function Gallery({ id, group, specimens, contained = false }: { id: string; group: string; specimens: readonly Specimen[]; contained?: boolean }) {
  return <Plate id={id}>
    <div className="bp-body">
      <div data-bp-fill={`${id}:head`} />
      <div className={contained ? 'bp-gallery bp-gallery-wide' : 'bp-gallery'}>
        {specimens.map(([specimenId, content]) => <figure className="bp-cell" data-bp-specimen={`${group}/${specimenId}`} key={specimenId}>
          <figcaption data-bp-caption="" />
          <div className="bp-board">{contained ? <div className="bp-container" data-bp-container={specimenId}>{content}</div> : content}</div>
        </figure>)}
      </div>
      <div data-bp-fill={`${id}:tail`} />
    </div>
  </Plate>
}

export function Blueprint({ moduleId, anatomy, states, variants, containers }: BlueprintProps) {
  return <article className="hl-gallery-scene bp-page" data-blueprint={moduleId} data-bp-host="react">
    <header className="bp-titleblock" data-bp-fill="title" />
    <Plate id="A1">
      <div className="bp-body">
        <div data-bp-fill="A1:head" />
        <div className="bp-anatomy">
          <div className="bp-board bp-anatomy-board">
            <div data-bp-specimen="anatomy">{anatomy}</div>
            <div className="bp-overlay" data-bp-overlay="" aria-hidden="true" />
          </div>
          <div data-bp-fill="A1:legend" />
        </div>
        <div data-bp-fill="A1:measures" />
      </div>
    </Plate>
    <Plate id="A2" />
    <Gallery id="A3" group="states" specimens={states} />
    <Gallery id="A4" group="variants" specimens={variants} />
    <Gallery id="A5" group="containers" specimens={containers} contained />
    <Plate id="B1" />
    <Plate id="B2" />
    <Plate id="B3" />
    <Plate id="C1" />
  </article>
}
