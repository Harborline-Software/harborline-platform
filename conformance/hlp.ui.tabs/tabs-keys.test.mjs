// @vitest-environment jsdom
import { connect } from '../../projections/blazor/ui/hlp.ui.tabs/wwwroot/tabs.js'

// The Blazor lane's per-key default route, run here because bUnit cannot execute JavaScript: only the
// keys named in data-handled-keys lose their browser default, and disposing removes the listener.
describe('Tabs Blazor handled keys', () => {
  const press = (target, key) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('withholds the default for handled keys only, until disposed', () => {
    const list = document.createElement('div')
    list.dataset.handledKeys = 'ArrowLeft ArrowRight Home End Delete'
    const tab = document.createElement('button')
    list.append(tab)
    document.body.append(list)
    const connection = connect(list)
    expect(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Escape', 'Tab', 'a'].map(key => press(tab, key)))
      .toEqual([true, true, true, true, true, false, false, false])
    connection.dispose()
    expect(press(tab, 'Home')).toBe(false)
  })
})
