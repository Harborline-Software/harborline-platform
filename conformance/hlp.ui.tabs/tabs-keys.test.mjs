// @vitest-environment jsdom
import { connect } from '../../projections/blazor/ui/hlp.ui.tabs/wwwroot/tabs.js'

// The Blazor lane's per-key default route, run here because bUnit cannot execute JavaScript: each tab names
// the keys it handles in data-handled-keys, only those keys lose their browser default (Delete and Backspace
// only on a closable tab), and disposing removes the listener.
describe('Tabs Blazor handled keys', () => {
  const press = (target, key) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Backspace', 'Escape', 'Tab', 'a']

  it('withholds the default for the keys each tab handles, until disposed', () => {
    const list = document.createElement('div')
    const plain = document.createElement('button')
    plain.dataset.handledKeys = 'ArrowLeft ArrowRight Home End'
    const closable = document.createElement('button')
    closable.dataset.handledKeys = 'ArrowLeft ArrowRight Home End Delete Backspace'
    list.append(plain, closable)
    document.body.append(list)
    const connection = connect(list)
    expect(keys.map(key => press(plain, key))).toEqual([true, true, true, true, false, false, false, false, false])
    expect(keys.map(key => press(closable, key))).toEqual([true, true, true, true, true, true, false, false, false])
    connection.dispose()
    expect(press(plain, 'Home')).toBe(false)
  })
})
