import { useState } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { AppShellRev7 } from '../../../../projections/react/ui/hlp.ui.app-shell/src/rev7/AppShellRev7'
import '../../../../projections/react/ui/hlp.ui.app-shell/src/rev7/style.css'

function Fixture() {
  const [ids, setIds] = useState<Array<'A' | 'B' | 'C' | 'D'>>(['A', 'B', 'C', 'D'])
  const [overfull, setOverfull] = useState(false)
  const heights = overfull ? { A: 500, B: 500, C: 100, D: 400 } : { A: 400, B: 100, C: 100, D: 400 }
  return <AppShellRev7 shellId="column-fixture" main={<button onClick={() => setOverfull(true)}>Increase first stack minima</button>}
    openEndPanels={ids.map(id => ({ id, title: id, minHeight: heights[id], body:
      <div style={{ height: '100%', display: 'flex', alignItems: 'end' }}><input aria-label={`Draft ${id}`} /></div>,
    }))} onCloseEndPanel={id => setIds(previous => previous.filter(p => p !== id))}/>
}

const root = document.getElementById('root')!
root.innerHTML = renderToString(<Fixture />)
window.addEventListener('hydrate-dock', () => hydrateRoot(root, <Fixture />), { once: true })
