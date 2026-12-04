import { afterEach, expect, it, vi } from 'vitest'
import { connect } from '../../projections/blazor/ui/hlp.ui.tabs/wwwroot/tabs.js'

afterEach(() => document.body.replaceChildren())

it('does not reveal the selected tab when a strip slot changes', async () => {
  document.body.innerHTML = '<div><div class="leading"></div><div role="tablist"><button class="hl-tabs__tab" data-selected="true">Tasks</button></div><div class="hl-tabs__closes"></div><div class="trailing"></div></div>'
  const list = document.querySelector<HTMLElement>('[role=tablist]')!
  const tab = list.querySelector('button')!
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, top: 0, bottom: 30, width: 100, height: 30 } as DOMRect)
  const bounds = vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 30, top: 0, bottom: 30, width: 30, height: 30 } as DOMRect)
  const scroll = vi.fn()
  list.scrollTo = scroll
  const connection = connect(list)
  try {
    bounds.mockReturnValue({ left: -40, right: -10, top: 0, bottom: 30, width: 30, height: 30 } as DOMRect)
    document.querySelector('.leading')!.append(document.createElement('span'))
    document.querySelector('.trailing')!.append(document.createElement('span'))
    await Promise.resolve()
    expect(scroll).not.toHaveBeenCalled()
    tab.append(document.createElement('span'))
    await Promise.resolve()
    expect(scroll).toHaveBeenCalledOnce()
  } finally { connection.dispose() }
})
