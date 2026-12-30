// What the drawings that lie over the canvas are made of: elements of SVG, with their attributes.

const NS = 'http://www.w3.org/2000/svg'
type Value = string | number

export function element<K extends keyof SVGElementTagNameMap>(
  name: K, attributes: Record<string, Value> = {},
): SVGElementTagNameMap[K] {
  const made = document.createElementNS(NS, name)
  set(made, attributes)
  return made
}

/** Sets those attributes that have another value: what stands still costs the page nothing. */
export function set(node: Element, attributes: Record<string, Value>): void {
  for (const [key, value] of Object.entries(attributes)) {
    const text = String(value)
    if (node.getAttribute(key) !== text) node.setAttribute(key, text)
  }
}
