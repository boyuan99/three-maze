// The sheet over the plate that names, lengths and signs are written on: one SVG, so that text is text
// (the interface's fonts, crisp at every pixel ratio) and lines are as fine as a drawing's. What is
// written, and where, is decided in ./labels.ts anew for every frame; this keeps the page in step with
// it at little cost: all lines of one kind are one path, a text is measured once and then only moved.
import './labels.css'
import type { Rect } from './placement.ts'
import { element, set } from './svg.ts'

/** The kinds of lines, in the order they are drawn; the casing of all lies below them. */
export type LineKind =
  | `vp-${'zone' | 'spawn' | 'light' | 'object' | 'picked'} vp-${'leader' | 'dot'}`
  | `vp-picked vp-${'extension' | 'line' | 'tick'}`
  | 'vp-axis'
const LINES: readonly LineKind[] = [
  ...(['zone', 'spawn', 'light', 'object', 'picked'] as const)
    .flatMap((tone): LineKind[] => [`vp-${tone} vp-leader`, `vp-${tone} vp-dot`]),
  'vp-picked vp-extension', 'vp-picked vp-line', 'vp-picked vp-tick', 'vp-axis',
]

/** Words of one look; several stand in a row. */
export interface Run {
  text: string
  /** Of ./labels.css: the colour, and whether it is a figure. */
  className: string
}

/** The number of a remark in its little square. */
export interface MarkSign {
  number: number
  severity: string
}

export interface Written {
  /** The same from frame to frame, so that a text that only moves is not made anew. */
  key: string
  /** The middle, CSS pixels. */
  x: number
  y: number
  runs: readonly Run[]
  mark: MarkSign | null
}

export interface LightMark {
  x: number
  y: number
  /** The way it shines on the plate, rad; null: all around. */
  angle: number | null
  picked: boolean
}

/** Everything on the sheet. Lines are four numbers each. */
export interface Sheet {
  lines: ReadonlyMap<LineKind, readonly number[]>
  texts: readonly Written[]
  lights: readonly LightMark[]
}

export interface Notes {
  /** How wide a text is, with its mark. */
  widthOf(runs: readonly Run[], mark?: MarkSign | null): number
  show(sheet: Sheet): void
  /** The rectangle of a selection being drawn. */
  setFrame(frame: Rect | null): void
  /** The theme or the fonts changed: texts have other widths. */
  remeasure(): void
  dispose(): void
}

/** From the middle of a line of text to its baseline, CSS pixels. */
const BASE = 4.2
/** A remark's number stands in a square as in the lists (src/ui/parts/MarkTag.vue); before it is a gap. */
const SQUARE = 16
const GAP = 5

const round = (v: number) => Math.round(v * 10) / 10

function pathOf(list: readonly number[]): string {
  let d = ''
  for (let i = 0; i < list.length; i += 4) {
    d += `M${round(list[i]!)} ${round(list[i + 1]!)}L${round(list[i + 2]!)} ${round(list[i + 3]!)}`
  }
  return d
}

/** A small sun, or an arrow the way the light shines. */
function lightPath(angle: number | null): string {
  if (angle === null) {
    let d = 'M2.6 0A2.6 2.6 0 1 1 -2.6 0A2.6 2.6 0 1 1 2.6 0'
    for (let i = 0; i < 8; i++) {
      const [c, s] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]
      d += `M${(4.4 * c).toFixed(2)} ${(4.4 * s).toFixed(2)}L${(6.2 * c).toFixed(2)} ${(6.2 * s).toFixed(2)}`
    }
    return d
  }
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const at = (x: number, y: number) => `${(x * c - y * s).toFixed(2)} ${(x * s + y * c).toFixed(2)}`
  return `M${at(-5, 0)}L${at(5, 0)}M${at(1.6, -3.2)}L${at(5, 0)}L${at(1.6, 3.2)}`
}

export function createNotes(host: HTMLElement): Notes {
  const svg = element('svg', { class: 'vp-notes', 'aria-hidden': 'true' })
  const casing = element('path', { class: 'vp-casing' })
  const thickCasing = element('path', { class: 'vp-casing vp-casing--thick' })
  const paths = new Map(LINES.map(name => [name, element('path', { class: name })]))
  const lightLayer = element('g'), textLayer = element('g')
  const frame = element('rect', { class: 'vp-frame', visibility: 'hidden' })
  const probe = element('text', { visibility: 'hidden' })
  svg.append(casing, thickCasing, ...paths.values(), lightLayer, textLayer, frame, probe)
  host.append(svg)

  // ---- measuring ----
  const pen = document.createElement('canvas').getContext('2d')!
  const fonts = new Map<string, string>(), widths = new Map<string, number>()
  function fontOf(className: string): string {
    let font = fonts.get(className)
    if (!font) {
      probe.setAttribute('class', `vp-text ${className}`)
      const style = getComputedStyle(probe)
      fonts.set(className, font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`)
    }
    return font
  }
  function runWidth({ className, text }: Run): number {
    const key = `${className}|${text}`
    let width = widths.get(key)
    if (width === undefined) {
      pen.font = fontOf(className)
      width = pen.measureText(text).width
      if (widths.size > 2000) widths.clear()
      widths.set(key, width)
    }
    return width
  }
  const markWidth = ({ number }: MarkSign) => Math.max(SQUARE, runWidth({ text: String(number), className: 'vp-text--mark' }) + 8)
  const widthOf = (runs: readonly Run[], mark: MarkSign | null = null) =>
    runs.reduce((sum, run) => sum + runWidth(run), mark ? GAP + markWidth(mark) : 0)

  // ---- the page ----
  const shown = new Map<string, { group: SVGGElement, content: string }>()

  function contentOf(runs: readonly Run[], mark: MarkSign | null): SVGElement[] {
    let dx = 0
    const made: SVGElement[] = runs.map((run) => {
      const text = element('text', { class: `vp-text ${run.className}`, x: round(dx), y: BASE })
      text.textContent = run.text
      dx += runWidth(run)
      return text
    })
    if (!mark) return made
    const x = dx + GAP, width = markWidth(mark)
    const number = element('text', {
      class: `vp-text vp-text--mark vp-${mark.severity}`, x: round(x + width / 2), y: 4,
      'text-anchor': 'middle',
    })
    number.textContent = String(mark.number)
    return [
      ...made,
      element('rect', {
        x: round(x), y: -SQUARE / 2, width: round(width), height: SQUARE, rx: 3,
        class: `vp-mark vp-mark--${mark.severity}`,
      }),
      number,
    ]
  }

  function showLines(lines: Sheet['lines']): void {
    let thin = '', thick = ''
    for (const [name, path] of paths) {
      const d = pathOf(lines.get(name) ?? [])
      set(path, { d })
      if (/vp-(tick|dot)/.test(name)) thick += d
      else thin += d
    }
    set(casing, { d: thin })
    set(thickCasing, { d: thick })
  }

  function showTexts(texts: Sheet['texts']): void {
    // The left end of a text lies on a whole device pixel, and so does its middle height
    const ratio = window.devicePixelRatio, snap = (v: number) => Math.round(v * ratio) / ratio
    for (const { key, x, y, runs, mark } of texts) {
      let item = shown.get(key)
      if (!item) {
        shown.set(key, item = { group: element('g', { class: 'vp-item' }), content: '' })
        textLayer.append(item.group)
      }
      const content = JSON.stringify([runs, mark])
      if (item.content !== content) {
        item.content = content
        item.group.replaceChildren(...contentOf(runs, mark))
      }
      set(item.group, { transform: `translate(${snap(x - widthOf(runs, mark) / 2)} ${snap(y)})` })
    }
    const used = new Set(texts.map(({ key }) => key))
    for (const [key, { group }] of shown) {
      if (used.has(key)) continue
      group.remove()
      shown.delete(key)
    }
  }

  return {
    widthOf,
    show({ lines, texts, lights }) {
      showLines(lines)
      showTexts(texts)
      lightLayer.replaceChildren(...lights.map(({ x, y, angle, picked }) => {
        const group = element('g', { transform: `translate(${round(x)} ${round(y)})` })
        const name = `vp-sign${picked ? ' is-picked' : ''}`
        group.append(element('circle', { r: 9, class: name }), element('path', { class: name, d: lightPath(angle) }))
        return group
      }))
    },
    setFrame(box) {
      set(frame, { visibility: box ? 'visible' : 'hidden' })
      if (!box) return
      set(frame, {
        x: Math.floor(box.x0) + 0.5, y: Math.floor(box.y0) + 0.5,
        width: Math.max(0, Math.round(box.x1 - box.x0)), height: Math.max(0, Math.round(box.y1 - box.y0)),
      })
    },
    remeasure() {
      fonts.clear()
      widths.clear()
      // The places of the runs in a row are widths too
      for (const item of shown.values()) item.content = ''
    },
    dispose() { svg.remove() },
  }
}
