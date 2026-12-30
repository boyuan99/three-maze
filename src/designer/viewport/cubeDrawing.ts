// The view cube as a drawing: paper faces with thin ink edges and a word on each, like the maze itself, the
// axes with their letters where they come out from behind it, and the signs beside it. One SVG over the
// canvas, like the names (./notes.ts), so that letters stay sharp however a face is turned and the colours
// are the stylesheet's (./cube.css). What lies where is worked out in ./cube.ts.
import './cube.css'
import type { Vec3 } from '../../experiment/types.ts'
import type { Look } from './camera.ts'
import {
  axisBeside, clamp, cornersOf, eyeOf, FACES, onFace, patchesOf, REACH, SIGNS, signAt, topTurn,
} from './cube.ts'
import type { CubeEye, CubePlace, CubeSign, Face, Matrix, Region } from './cube.ts'
import { axesFrom } from './framing.ts'
import { element, set } from './svg.ts'

export interface CubeDrawing {
  readonly svg: SVGSVGElement
  /** Puts it in its place on the plate; null: takes it off. */
  lay(place: CubePlace | null): void
  /** Draws it as a camera sees it that looks this way. */
  turn(look: Look): void
  /** Marks a part of it, or none. */
  mark(region: Region | null): void
  /** Which signs there are to be seen, and which of them is lit. */
  show(signs: ReadonlySet<CubeSign>, lit: CubeSign | null): void
  /** What a screen reader says of it. */
  say(degrees: number, words: string): void
  /** The fonts are there: letters have other widths. */
  remeasure(): void
}

/** A word on a face: how far below the middle its line is, CSS pixels, and the half face it is drawn for. */
const BASE = 5
const DRAWN_AT = 26.5
/** A face that is seen less squarely than this has no word, and one that is seen better has it in full. */
const READ = { from: 0.13, to: 0.19 }

const TRIANGLE = 'M-2.5 -4.5L3 0L-2.5 4.5Z'
const PATHS: Readonly<Record<CubeSign, string>> = {
  // Roof, walls and door go round the same way: filled, they are one house
  home: 'M-6.5 .5L0 -5.5L6.5 .5M4.5 -1V5.5H-4.5V-1M-1.5 5.5V2H1.5V5.5',
  right: TRIANGLE, down: TRIANGLE, left: TRIANGLE, up: TRIANGLE,
  clockwise: 'M2.3 4.5A4.6 4.6 0 1 1 4 -1.8M4.5 -5.3L4 -1.8L.7 -3.1',
  anticlockwise: 'M-2.3 4.5A4.6 4.6 0 1 0 -4 -1.8M-4.5 -5.3L-4 -1.8L-.7 -3.1',
}
const TURNED: Readonly<Partial<Record<CubeSign, number>>> = { down: 90, left: 180, up: 270 }

const matrix = ([a, b, c, d, x, y]: Matrix, k: number) =>
  `matrix(${[a, b, c, d].map(v => (v * k).toFixed(4)).join(' ')} ${x.toFixed(2)} ${y.toFixed(2)})`

export function createCubeDrawing(host: HTMLElement): CubeDrawing {
  const svg = element('svg', {
    class: 'vp-cube', tabindex: 0, role: 'slider', 'aria-label': 'View cube', 'aria-valuemin': 0,
    'aria-valuemax': 359,
  })
  const room = element('rect', { class: 'vp-cube-room' })
  const axes = [...'xyz'].map((name) => {
    const group = element('g', { class: 'vp-cube-axis' })
    const lines = [element('path', { class: 'vp-cube-rim' }), element('path')]
    const letter = element('text', { 'text-anchor': 'middle', y: 3.2 })
    letter.textContent = name
    group.append(...lines, letter)
    return { group, lines, letter }
  })
  const faces = FACES.map(({ out }) => element('path', {
    class: `vp-cube-face vp-cube-face--${out[1] ? 'top' : out[0] ? 'x' : 'z'}`,
  }))
  const marked = element('path', { class: 'vp-cube-mark' })
  const markedEdge = element('path', { class: 'vp-cube-mark-edge' })
  const edges = element('path', { class: 'vp-cube-edges' })
  const words = FACES.map(({ name }) => {
    const group = element('g', { class: 'vp-cube-word' })
    const letters = [...name].map((letter) => {
      const text = element('text', { y: BASE })
      text.textContent = letter
      return text
    })
    group.append(...letters)
    return { group, letters }
  })
  const signs = SIGNS.map((sign) => {
    const isWay = PATHS[sign] === TRIANGLE, d = PATHS[sign]
    const group = element('g', {
      class: `vp-cube-sign vp-cube-sign--${sign} vp-cube-sign--${isWay ? 'solid' : 'line'}`,
    })
    const square = { x: -REACH, y: -REACH, width: 2 * REACH, height: 2 * REACH }
    group.append(
      element('rect', { ...square, class: 'vp-cube-hit' }), element('path', { d, class: 'vp-cube-rim' }),
      element('path', { d }),
    )
    return { sign, group }
  })
  svg.append(
    room, ...axes.map(({ group }) => group), ...faces, marked, edges, markedEdge,
    ...words.map(({ group }) => group), ...signs.map(({ group }) => group),
  )
  host.append(svg)

  let half = DRAWN_AT
  let look: Look | null = null
  let region: Region | null = null
  /** How the word on the top face lies, quarters. */
  let quarter = 0

  const pen = document.createElement('canvas').getContext('2d')!
  /** From the middle of each word to the middle of each letter, CSS pixels. */
  let places: number[][] = []
  function remeasure(): void {
    const { fontWeight, fontSize, fontFamily } = getComputedStyle(words[0]!.group)
    pen.font = `${fontWeight} ${fontSize} ${fontFamily}`
    places = FACES.map(({ name }, i) => {
      // The width of what stands before a letter has the kerning in it
      const ends = [...name].map((_, n) => pen.measureText(name.slice(0, n + 1)).width), all = ends.at(-1)!
      return ends.map((end, n) => {
        const start = ends[n - 1] ?? 0
        set(words[i]!.letters[n]!, { x: ((start - end) / 2).toFixed(2) })
        return (start + end - all) / 2
      })
    })
  }

  const outline = (eye: CubeEye, corners: readonly Vec3[]) =>
    `M${corners.map(p => eye.at(p).map(v => v.toFixed(2)).join(' ')).join('L')}Z`

  /** Each letter lies on the face by itself, so that a word gets smaller toward the back as the face does. */
  function drawWord(eye: CubeEye, face: Face, i: number): void {
    const { group, letters } = words[i]!
    const strength = clamp((eye.facing(face) - READ.from) / (READ.to - READ.from))
    set(group, { opacity: strength.toFixed(2) })
    if (!strength) return
    // Straight up on an upright face; on the top one the way that is nearest to up in the picture
    const lies = face.view === 'top' ? { ...face, ...axesFrom((quarter * Math.PI) / 2, Math.PI / 2) } : face
    letters.forEach((letter, n) => {
      const at = onFace(lies, places[i]![n]! / DRAWN_AT, 0)
      set(letter, { transform: matrix(eye.flatOn(at, lies.right, lies.up), half / DRAWN_AT) })
    })
  }

  function drawAxis(eye: CubeEye, i: 0 | 1 | 2): void {
    const { group, lines, letter } = axes[i]!, { strength, line, letter: place } = axisBeside(eye, half, i)
    set(group, { opacity: strength.toFixed(2) })
    if (!strength) return
    const [from, to, at] = [...line, place].map(p => p.map(v => v.toFixed(2)).join(' '))
    for (const path of lines) set(path, { d: `M${from}L${to}` })
    set(letter, { transform: `translate(${at})` })
  }

  function draw(): void {
    if (!look) return
    const eye = eyeOf(axesFrom(look.yaw, look.pitch), half)
    const outlines = FACES.map(face => (eye.facing(face) > 0 ? outline(eye, cornersOf(face)) : ''))
    outlines.forEach((d, i) => set(faces[i]!, { d }))
    set(edges, { d: outlines.join('') })
    const patches = region ? patchesOf(region).filter(({ face }) => eye.facing(face) > 0) : []
    const d = patches.map(({ corners }) => outline(eye, corners)).join('')
    for (const path of [marked, markedEdge]) set(path, { d })
    quarter = topTurn(look.yaw, quarter)
    FACES.forEach((face, i) => drawWord(eye, face, i))
    for (const i of [0, 1, 2] as const) drawAxis(eye, i)
  }

  remeasure()
  return {
    svg,
    lay(place) {
      svg.style.display = place ? '' : 'none'
      if (!place) return
      half = place.half
      const { x, y, room: { x0, y0, x1, y1 } } = place, size = { width: x1 - x0, height: y1 - y0 }
      Object.assign(svg.style, { left: `${x0}px`, top: `${y0}px` })
      set(svg, { ...size, viewBox: `${x0 - x} ${y0 - y} ${size.width} ${size.height}` })
      set(room, { ...size, x: x0 - x, y: y0 - y })
      for (const { sign, group } of signs) {
        set(group, { transform: `translate(${signAt(sign, place).join(' ')}) rotate(${TURNED[sign] ?? 0})` })
      }
      draw()
    },
    turn(next) {
      look = next
      draw()
    },
    mark(next) {
      region = next
      draw()
    },
    show(shown, lit) {
      for (const { sign, group } of signs) {
        set(group, { visibility: shown.has(sign) ? 'visible' : 'hidden' })
        group.classList.toggle('is-lit', sign === lit)
      }
    },
    say(degrees, words) {
      set(svg, { 'aria-valuenow': degrees, 'aria-valuetext': words })
    },
    remeasure() {
      remeasure()
      draw()
    },
  }
}
