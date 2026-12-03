import type { ReactNode } from 'react'

// T-1317: one plate of the component Blueprint, as one story. It renders only the plate's live
// specimens; the shared gallery/blueprint/blueprint.js fills every [data-bp-fill] slot from the
// generated blueprint data and measures the anatomy specimen. Blazor renders the same skeleton
// (Stories/Blueprint.razor).
export type Specimen = readonly [id: string, content: ReactNode]
export type PlateId = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'B1' | 'B2' | 'B3' | 'C1'
export interface BlueprintSpecimens {
  anatomy: ReactNode
  states: readonly Specimen[]
  variants: readonly Specimen[]
  containers: readonly Specimen[]
}

function Gallery({ id, group, specimens, contained = false }: { id: PlateId; group: string; specimens: readonly Specimen[]; contained?: boolean }) {
  return <div className="bp-body">
    <div data-bp-fill={`${id}:head`} />
    <div className={contained ? 'bp-gallery bp-gallery-wide' : 'bp-gallery'}>
      {specimens.map(([specimenId, content]) => <figure className="bp-cell" data-bp-specimen={`${group}/${specimenId}`} key={specimenId}>
        <figcaption data-bp-caption="" />
        <div className="bp-board">{contained ? <div className="bp-container" data-bp-container={specimenId}>{content}</div> : content}</div>
      </figure>)}
    </div>
    <div data-bp-fill={`${id}:tail`} />
  </div>
}

function Body({ plate, specimens }: { plate: PlateId; specimens: BlueprintSpecimens }) {
  if (plate === 'A1') return <div className="bp-body">
    <div data-bp-fill="A1:head" />
    <div className="bp-anatomy">
      <div className="bp-board bp-anatomy-board">
        <div data-bp-specimen="anatomy">{specimens.anatomy}</div>
        <div className="bp-overlay" data-bp-overlay="" aria-hidden="true" />
      </div>
      <div data-bp-fill="A1:legend" />
    </div>
    <div data-bp-fill="A1:measures" />
  </div>
  if (plate === 'A3') return <Gallery id="A3" group="states" specimens={specimens.states} />
  if (plate === 'A4') return <Gallery id="A4" group="variants" specimens={specimens.variants} />
  if (plate === 'A5') return <Gallery id="A5" group="containers" specimens={specimens.containers} contained />
  return <div className="bp-body" data-bp-fill={plate} />
}

export function Blueprint({ moduleId, plate, specimens }: { moduleId: string; plate: PlateId; specimens: BlueprintSpecimens }) {
  return <article className="hl-gallery-scene bp-page" data-blueprint={moduleId} data-bp-host="react" data-bp-plate={plate}>
    <header className="bp-titleblock" data-bp-fill="title" />
    <section className="bp-plate">
      <div className="bp-code" data-bp-fill={`${plate}:code`} />
      <Body plate={plate} specimens={specimens} />
    </section>
  </article>
}
