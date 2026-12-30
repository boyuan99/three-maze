// The studio look: the scene printed like a figure on paper. Flat tones by direction, thin ink on the
// edges, patterns as a light hatch, a flat shade on the floors, blue ink for what is selected. From above
// it is a plan, with the walls in full ink. The pieces are ./paper.ts (faces), ./lines.ts (edges) and
// ./shade.ts; this file decides who gets what.
//
// What is selected is outlined as a whole, also where it goes on in a neighbour; where something else
// hides it the outline is dashed, as on a technical drawing.
import * as THREE from 'three'
import type { CompiledMaterial, CompiledWorld } from '../../compiler/ir.ts'
import type { Id, Vec3 } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'
import { ownWay, pointOf } from './bodies.ts'
import type { Eye } from './camera.ts'
import { circleLines } from './colliders.ts'
import type { Drawn } from './drawn.ts'
import { wholeEdges, within } from './edges.ts'
import { without } from './intervals.ts'
import type { Layout } from './layout.ts'
import { createLines } from './lines.ts'
import type { PlateUniforms } from './lines.ts'
import { BEHIND, brightness, createPaper, TONE } from './paper.ts'
import type { Sheet, Tone } from './paper.ts'
import type { Images } from './images.ts'
import { createRows } from './rows.ts'
import { shadeOn } from './shade.ts'
import { parseInk } from './theme.ts'
import type { Palette } from './theme.ts'
import { along, cross, length, subtract, unit, UP } from './tools/vectors.ts'

export interface StudioScene {
  /** Null: there is none, and nothing is drawn of it. */
  world: CompiledWorld | null
  drawn: readonly Drawn[]
  layout: Layout
  selected: ReadonlySet<Id>
  /**
   * The axis a flat view looks along. From above (1) it is a plan: walls and posts are printed as if they
   * were cut, and of what goes over a door or from post to post there are only the lines.
   */
  flat: 0 | 1 | 2 | null
}

export interface Studio {
  readonly root: THREE.Group
  /** The scene, what is drawn of it or the selection changed. */
  update(scene: StudioScene): void
  /** The camera moved: the outlines of round things go with it. */
  turn(eye: Eye): void
  setPalette(palette: Palette): void
  dispose(): void
}

const EDGE = 0, SEAM = 1, GHOST = 2, PICKED = 3

/** A stump reaches this far into the slab below it, cm, or the plate would shine through between the two. */
const HAIR = 0.03
function sunk(body: Body): Body {
  const [x, y, z] = body.center, [hx, hy, hz] = body.half
  return { ...body, center: [x, y - HAIR / 2, z], half: [hx, hy + HAIR / 2, hz] }
}

type DrawLine = (a: Vec3, b: Vec3) => void

/** The parts of a line outside of some bodies. */
function outsideOf(a: Vec3, b: Vec3, bodies: readonly Body[], line: DrawLine): void {
  const way = subtract(b, a), long = length(way), ahead = unit(way)
  const inside = bodies.map(body => within(body, a, ahead)).filter(span => span !== null)
    .filter(([start, end]) => start < long && end > 0)
  if (!inside.length) return line(a, b)
  // What sticks out by less than two flush tops differ is no line
  for (const [start, end] of without([0, long], inside)) {
    if (end - start > 0.12) line(along(a, ahead, start), along(a, ahead, end))
  }
}

/** The outline of a round body as one sees it: lines along its sides, a circle around a ball. */
function outlineFrom(body: Body, beside: readonly Body[], { position, forward, flat }: Eye, line: DrawLine): void {
  const { center, half: [r, h] } = body
  const to: Vec3 = flat ? [-forward[0], -forward[1], -forward[2]] : subtract(position, center)
  if (body.kind === 'cylinder') {
    // In the plane across its axis the lines of sight touch the circle at two points
    const [x, , z] = ownWay(body, to), away = Math.hypot(x, z)
    if (away < (flat ? 1e-6 : r)) return
    const middle = Math.atan2(z, x), open = flat ? Math.PI / 2 : Math.acos(r / away)
    for (const turn of [middle - open, middle + open]) {
      const [p, q] = [r * Math.cos(turn), r * Math.sin(turn)]
      outsideOf(pointOf(body, p, -h, q), pointOf(body, p, h, q), beside, line)
    }
    return
  }
  const away = length(to)
  if (!flat && away <= r) return
  // The circle is nearer to the eye than the middle of the ball, and smaller
  const share = flat ? 0 : r / away, radius = r * Math.sqrt(1 - share ** 2)
  const out = unit(to), level = cross(UP, out), right = length(level) < 1e-4 ? [1, 0, 0] as const : unit(level)
  const middle = along(center, out, r * share), up = cross(out, right)
  for (const [a, b] of circleLines((c, s) => along(along(middle, right, radius * c), up, radius * s), 72)) line(a, b)
}

export function createStudio(plate: PlateUniforms, images: Images): Studio {
  const root = new THREE.Group()
  root.matrixAutoUpdate = false
  const paper = createPaper(plate)
  const lines = createLines(plate, { styles: 4, renderOrder: 6, mark: 8 })
  const outlines = createLines(plate, { styles: 4, renderOrder: 7, mark: 8 })
  const hidden = createLines(plate, { styles: 1, renderOrder: BEHIND, depthTest: 'behind' })

  // The stencil lets a place darken once, however many shadows meet there
  const shadeMaterial = new THREE.ShaderMaterial({
    vertexShader: 'void main () { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec4 uInk; void main () { gl_FragColor = uInk; }',
    uniforms: { uInk: { value: new THREE.Vector4() } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // It lies on the floor, whose depth the graphics card works out from other corners: a little before it,
    // but not by its slope, or it would come through a wall at the edge of the floor in a low view
    polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  })
  const shadeMesh = new THREE.Mesh(new THREE.BufferGeometry(), shadeMaterial)
  const shadeCorners = createRows(shadeMesh.geometry, [['position', 3]])
  shadeMesh.frustumCulled = false
  shadeMesh.matrixAutoUpdate = false
  shadeMesh.renderOrder = 2
  root.add(paper.root, shadeMesh, lines.mesh, outlines.mesh, hidden.mesh)

  let scene: StudioScene | null = null
  let round: Drawn[] = []

  function toneOf({ id, cut }: Drawn, { layout, selected, flat }: StudioScene): Tone {
    const part = layout.parts.get(id), kind = part?.kind
    const solid = kind === 'wall' || kind === 'post' || (part?.kind === 'mounted' && part.over === 'wall')
    const isCut = cut !== null || (flat === 1 && solid)
    if (selected.has(id)) return isCut ? TONE.pickedCut : TONE.picked
    return isCut ? TONE.cut : kind === 'floor' ? TONE.floor : TONE.thing
  }
  function sheetOf(drawn: Drawn, scene: StudioScene): Sheet {
    const { world, layout } = scene, body = drawn.cut === null ? drawn.body : sunk(drawn.body)
    const material: CompiledMaterial | null = body.material === null ? null : world!.materials[body.material] ?? null
    const texture = material?.texture ? world!.textures[material.texture] ?? null : null
    const print = texture && drawn.cut === null ? images.print(texture.image) : null
    const ink = parseInk(material?.color ?? '#ffffff')
    const floor = layout.parts.get(drawn.id)?.kind === 'floor'
    const [hx, , hz] = body.half
    return {
      body, map: print?.texture ?? null, tint: [ink[0], ink[1], ink[2]], period: texture?.period ?? null,
      tone: toneOf(drawn, scene), light: brightness(ink) * (print?.light ?? 1),
      top: floor || body.kind === 'sphere' || Math.min(hx, hz) >= 1.5,
      sides: material?.side ?? 'front', opacity: material ? 0.25 + 0.75 * material.opacity : 1,
    }
  }

  function castShade({ drawn, layout }: StudioScene): void {
    // A cut wall casts no shade: it is drawn as if it were not there
    const whole = drawn.filter(({ cut }) => cut === null).map(({ body }) => body)
    const floors = whole.filter(({ id }) => layout.parts.get(id)?.kind === 'floor')
    shadeCorners.begin()
    for (const caster of whole) {
      if (caster.kind === 'plane') continue
      for (const floor of floors) {
        const shade = floor === caster ? null : shadeOn(floor, caster)
        if (!shade) continue
        const { points, height } = shade
        for (let i = 2; i < points.length; i++) {
          for (const [x, z] of [points[0]!, points[i - 1]!, points[i]!]) shadeCorners.add([x, height, z])
        }
      }
    }
    shadeCorners.end()
    shadeMesh.visible = shadeCorners.count > 0
  }

  return {
    root,
    update(next) {
      const { drawn, selected, layout, flat } = next
      if (drawn !== scene?.drawn || layout !== scene.layout) castShade(next)
      scene = next
      paper.print(drawn.filter(({ id, cut }) => {
        const part = layout.parts.get(id)
        return cut !== 'gone' && !(flat === 1 && part?.kind === 'mounted' && part.over === 'gap')
      }).map(d => sheetOf(d, next)))
      // Of lines that cross the first counts: blue, then the edges, then what is only hinted at
      for (const list of [lines, hidden]) list.begin()
      const [picked, others] = [drawn.filter(d => selected.has(d.id)), drawn.filter(d => !selected.has(d.id))]
      for (const { id, whole, creases } of picked) {
        // The rim of a floor is under walls nearly everywhere: only from the side it says something
        const dashed = flat === 0 || flat === 2 || layout.parts.get(id)?.kind !== 'floor'
        for (const { from, to } of wholeEdges(whole)) {
          lines.add(from, to, PICKED)
          if (dashed) hidden.add(from, to, 0)
        }
        for (const { from, to } of creases) lines.add(from, to, PICKED)
      }
      for (const { edges, creases } of others) {
        for (const { from, to, seam } of edges) if (!seam) lines.add(from, to, EDGE)
        for (const { from, to, seam, with: other } of creases) {
          if (selected.has(other)) lines.add(from, to, PICKED)
          else if (!seam) lines.add(from, to, EDGE)
        }
      }
      for (const { edges, creases } of others) {
        for (const { from, to, seam } of [...edges, ...creases]) if (seam) lines.add(from, to, SEAM)
      }
      for (const { ghost } of others) for (const { from, to } of ghost) lines.add(from, to, GHOST)
      for (const list of [lines, hidden]) list.end()
      round = drawn.filter(({ id, body: { kind }, cut, filler }) =>
        (kind === 'sphere' || kind === 'cylinder') && cut !== 'gone' && (selected.has(id) || !filler))
    },
    turn(eye) {
      if (!round.length && !outlines.count) return
      outlines.begin()
      for (const { id, body, whole, beside } of round) {
        const picked = scene!.selected.has(id), line: DrawLine = (a, b) => outlines.add(a, b, picked ? PICKED : EDGE)
        outlineFrom(picked ? whole : body, picked ? [] : beside, eye, line)
      }
      outlines.end()
    },
    setPalette(p) {
      paper.setPalette(p)
      shadeMaterial.uniforms.uInk!.value.set(...p.shade)
      const pens = [
        { ink: p.edge, width: 1 }, { ink: p.seam, width: 1 }, { ink: p.ghost, width: 1 },
        { ink: p.pickEdge, width: 1.75 },
      ]
      lines.setPens(pens)
      outlines.setPens(pens)
      const [r, g, b] = p.pickEdge
      hidden.setPens([{ ink: [r, g, b, 0.6], width: 1.25, dash: [4, 3] }])
    },
    dispose() {
      paper.dispose()
      for (const list of [lines, outlines, hidden]) list.dispose()
      shadeMesh.geometry.dispose()
      shadeMaterial.dispose()
    },
  }
}
