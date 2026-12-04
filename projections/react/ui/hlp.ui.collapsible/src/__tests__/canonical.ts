// The same canonical form the Blazor lane computes (copied from the Conversation List tests): attributes sorted by name, generated id values
// renamed id-1, id-2 in order of first use, whitespace-only text dropped, comments dropped.
export function canonicalMarkup(root: Element): string {
  const ids = new Map<string, string>()
  const id = (value: string) => {
    if (!ids.has(value)) ids.set(value, `id-${ids.size + 1}`)
    return ids.get(value)!
  }
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      return text ? escape(text) : ''
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const element = node as Element
    const tag = element.tagName.toLowerCase()
    const attributes = [...element.attributes]
      .map(attribute => [attribute.name, ['id', 'aria-labelledby', 'aria-controls'].includes(attribute.name) ? id(attribute.value) : attribute.value] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, value]) => ` ${name}="${escape(value)}"`)
      .join('')
    return `<${tag}${attributes}>${[...element.childNodes].map(walk).join('')}</${tag}>`
  }
  return walk(root)
}
