// The colours of the 3D view, read from the design tokens (src/designer/ui/tokens.css), so that the
// drawing and the interface around it change together. The values stay as they are written, in sRGB:
// the studio look prints them straight onto the plate, without lights or colour conversion.
//
// They are read from a small element that carries the theme itself. The page's own attribute may still
// be the old one at that moment: the interface tells the view first and changes the page a little later.

/** A colour as the stylesheet writes it: sRGB parts and opacity, 0 to 1. */
export type Ink = readonly [r: number, g: number, b: number, a: number]

const COLOURS = {
  plate: '--plate', floor: '--scene-floor', top: '--scene-top', x: '--scene-x', z: '--scene-z',
  hatch: '--scene-hatch',
  edge: '--scene-edge', seam: '--scene-seam', shade: '--scene-shade', ghost: '--scene-ghost',
  cutTop: '--scene-cut-top', cutX: '--scene-cut-x', cutZ: '--scene-cut-z',
  pickTop: '--scene-pick-top', pickX: '--scene-pick-x', pickZ: '--scene-pick-z',
  pickHatch: '--scene-pick-hatch', pickEdge: '--scene-pick-edge',
  hoverEdge: '--scene-hover-edge', zone: '--scene-zone', zoneEdge: '--scene-zone-edge',
  zonePick: '--scene-zone-pick',
  spawnFill: '--scene-spawn-fill', body: '--scene-body', light: '--scene-light', collider: '--scene-collider',
  walkable: '--scene-walkable', grid: '--scene-grid', gridFine: '--scene-grid-fine',
  blue: '--blue', green: '--green', yellow: '--yellow', tick: '--tick',
} as const

export type Palette = Readonly<Record<keyof typeof COLOURS, Ink>> & {
  readonly hatchStrength: number
  readonly pickHatchStrength: number
}

/** '#1F6C9F', 'rgb(17 17 17 / 0.72)' or 'rgba(17, 17, 17, 0.72)'; anything else is a mistake in the tokens. */
export function parseInk(text: string): Ink {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text.trim())?.[1]
  if (hex && hex.length !== 5 && hex.length !== 7) {
    const full = hex.length < 6 ? [...hex].map(c => c + c).join('') : hex
    const at = (i: number) => parseInt(full.slice(2 * i, 2 * i + 2), 16) / 255
    return [at(0), at(1), at(2), full.length === 8 ? at(3) : 1]
  }
  const parts = /^rgba?\(([^)]*)\)$/i.exec(text.trim())?.[1]!.split(/[\s,/]+/).filter(Boolean) ?? []
  // A colour part counts to 255, the opacity to 1; both may be written in per cent
  const share = (part: string, whole: number) =>
    part.endsWith('%') ? Number(part.slice(0, -1)) / 100 : Number(part) / whole
  const [r, g, b, a = '1', ...more] = parts
  const ink = [share(r ?? '', 255), share(g ?? '', 255), share(b ?? '', 255), share(a, 1)] as const
  if (b === undefined || more.length || !ink.every(Number.isFinite)) {
    throw new SyntaxError(`not a colour: ${JSON.stringify(text)}`)
  }
  return ink
}

/** The palette of a theme, as the stylesheet of the page the host is in defines it. */
export function readPalette(host: HTMLElement, theme: 'light' | 'dark'): Palette {
  const probe = document.createElement('i')
  probe.dataset.theme = theme
  probe.style.display = 'none'
  host.append(probe)
  try {
    const style = getComputedStyle(probe)
    const read = (name: string) => style.getPropertyValue(name).trim()
    const inks = Object.entries(COLOURS).map(([key, name]) => [key, parseInk(read(name))] as const)
    return {
      ...Object.fromEntries(inks) as Record<keyof typeof COLOURS, Ink>,
      hatchStrength: Number(read('--scene-hatch-strength')),
      pickHatchStrength: Number(read('--scene-pick-hatch-strength')),
    }
  } finally {
    probe.remove()
  }
}
