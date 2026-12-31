// What is drawn over the scene besides its shapes: zones as translucent boxes, spawns as an arrow with
// the animal's body, the stems of lights, the colliders of the motion core, and the lines that mark what
// is selected or pointed at, with the frame around several things and the guides of a snap.
//
// Over the stimulus no surface is tinted: a zone is only its edges there. All lines get a casing in the
// colour of the plate, so that they can be seen on black and on white.
import * as THREE from 'three'
import type { Id, Vec3 } from '../../experiment/types.ts'
import type { RigFacts } from '../analysis/index.ts'
import type { Overlays as Switches } from '../app/workbench.ts'
import { add, boundsCenter, boundsSize } from '../core/geometry.ts'
import type { Bounds } from '../core/geometry.ts'
import type { Guide } from '../core/snapping.ts'
import type { Body } from './bodies.ts'
import type { Eye } from './camera.ts'
import { boxLines, circleLines, colliderLines } from './colliders.ts'
import type { Drawn } from './drawn.ts'
import { wholeEdges } from './edges.ts'
import { createLines } from './lines.ts'
import type { Pen, PlateUniforms } from './lines.ts'
import { createRows } from './rows.ts'
import type { Marked, PlacedLight, SceneState } from './scene.ts'
import { ARROW_TRIANGLES, arrowScale, spawnFigure } from './spawns.ts'
import type { SpawnFigure } from './spawns.ts'
import type { Ink, Palette } from './theme.ts'
import { scale } from './tools/vectors.ts'
import { createVeils } from './veils.ts'

export interface OverlayLook {
  scene: SceneState
  drawn: ReadonlyMap<Id, Drawn>
  overlays: Switches
  /** Whether they lie over the drawing, or over the stimulus. */
  printed: boolean
  rig: RigFacts
  /** What is pointed at. */
  hover: Marked
  /** Around what is selected, if that is several things or a group. */
  frame: Bounds | null
  guides: readonly Guide[]
  /** The axis a flat view looks along, or null. */
  flat: 0 | 1 | 2 | null
}

export interface OverlayDrawing {
  readonly root: THREE.Group
  readonly spawns: readonly SpawnFigure[]
  update(look: OverlayLook): void
  /** The camera moved; `pixel`: cm per CSS pixel in the middle of the scene. */
  turn(eye: Eye, pixel: number): void
  setPalette(palette: Palette): void
  dispose(): void
}

const FIELD = { zone: 0, zonePicked: 1, light: 2, lightPicked: 3, reach: 4, zoneOver: 5 } as const
const SPAWN = { plain: 0, picked: 1, hover: 2 } as const
const MARK = { picked: 0, hover: 1, frame: 2, guide: 3, worn: 4 } as const

/** The arrows of spawns: flat, in one of two inks. */
const ARROW_VERTEX = /* glsl */ `
attribute float aInk; varying float vInk;
void main () { vInk = aInk; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`
const ARROW_FRAGMENT = /* glsl */ `
uniform vec3 uInk[2]; varying float vInk;
void main () { gl_FragColor = vec4(vInk > 0.5 ? uInk[1] : uInk[0], 1.0); }`

/** Lines, and the casing that they get over the stimulus. */
function createCased(plate: PlateUniforms, styles: number, order: number, below: { order: number, lift: number }) {
  const lines = createLines(plate, { styles, renderOrder: order, lift: 3 })
  const casing = createLines(plate, { styles, renderOrder: below.order, lift: below.lift }), both = [lines, casing]
  let isCased = false
  const add = (from: Readonly<Vec3>, to: Readonly<Vec3>, style: number) => {
    lines.add(from, to, style)
    if (isCased) casing.add(from, to, style)
  }
  return {
    meshes: both.map(({ mesh }) => mesh),
    begin(cased: boolean) {
      isCased = cased
      for (const list of both) list.begin()
    },
    add,
    /** The edges of a body, all of them. */
    outline(body: Body, style: number) {
      for (const { from, to } of wholeEdges(body)) add(from, to, style)
    },
    end() { for (const list of both) list.end() },
    setPens(pens: readonly Pen[], [r, g, b]: Ink) {
      lines.setPens(pens)
      casing.setPens(pens.map(({ width }) => ({ ink: [r, g, b, 0.8], width: width + 2.5 })))
    },
    dispose() { for (const list of both) list.dispose() },
  }
}

export function createOverlays(plate: PlateUniforms): OverlayDrawing {
  const root = new THREE.Group()
  root.matrixAutoUpdate = false
  const zones = createVeils('box', 2, 10), bodies = createVeils('cylinder', 2, 12)
  const fields = createCased(plate, 6, 11, { order: 9, lift: 3 })
  const solids = createLines(plate, { styles: 1, renderOrder: 8, lift: 3 })
  // The spawns are drawn anew with every move of the camera: the sides of the body turn with it
  const spawnLines = createCased(plate, 3, 13, { order: 9, lift: 3 })
  const marks = createCased(plate, 5, 15, { order: 14, lift: 2.5 })
  const guideLines = createLines(plate, { styles: 5, renderOrder: 16, depthTest: false })

  const arrowMaterial = new THREE.ShaderMaterial({
    vertexShader: ARROW_VERTEX, fragmentShader: ARROW_FRAGMENT,
    uniforms: { uInk: { value: [new THREE.Vector3(), new THREE.Vector3()] } }, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3,
  })
  const arrows = new THREE.Mesh(new THREE.BufferGeometry(), arrowMaterial)
  const arrowCorners = createRows(arrows.geometry, [['position', 3], ['aInk', 1]])
  arrows.frustumCulled = false
  arrows.matrixAutoUpdate = false
  arrows.renderOrder = 4
  root.add(
    zones.mesh, bodies.mesh, ...fields.meshes, solids.mesh, ...marks.meshes, guideLines.mesh,
    ...spawnLines.meshes, arrows,
  )

  let look: OverlayLook | null = null
  let figures: SpawnFigure[] = []

  function drawFields({ scene, overlays, printed, hover }: OverlayLook): void {
    const { selected, ground } = scene
    const isPicked = ({ id }: Body) => selected.zones.has(id)
    const shown = overlays.zones ? scene.zones.filter(({ id }) => !scene.isHidden(`zone:${id}`)) : []
    zones.hang(printed ? shown.map(body => ({ body, ink: isPicked(body) ? 1 : 0 })) : [])
    fields.begin(!printed)
    // Of lines that lie on each other the first is seen: the selected zones begin
    for (const zone of [...shown].sort((a, b) => Number(isPicked(b)) - Number(isPicked(a)))) {
      if (hover.zones.has(zone.id)) continue
      fields.outline(zone, isPicked(zone) ? FIELD.zonePicked : printed ? FIELD.zone : FIELD.zoneOver)
    }
    for (const { id, light } of overlays.lights ? scene.lights : []) {
      if (!scene.isHidden(`light:${id}`)) drawLight(light, selected.lights.has(id), ground)
    }
    fields.end()
  }

  /** A stem from the light to the floor, where a directional light shines to, how far a point light reaches. */
  function drawLight(light: PlacedLight['light'], picked: boolean, ground: number): void {
    const [x, y, z] = light.position, down = Math.abs(y - ground)
    // Where a directional light hangs says only from which side it shines: its stem would lead nowhere
    if (down > 0.01 && (picked || light.type === 'point')) {
      fields.add([x, y, z], [x, ground, z], picked ? FIELD.lightPicked : FIELD.light)
    }
    if (!picked) return
    if (light.type === 'directional') return fields.add([x, y, z], light.target, FIELD.reach)
    const circle = (r: number, height: number) => {
      for (const [a, b] of circleLines((c, s) => [x + r * c, height, z + r * s], 72)) fields.add(a, b, FIELD.reach)
    }
    const reach = light.distance
    if (reach > 0) circle(reach, y)
    if (down < reach && down > 0.01) circle(Math.sqrt(reach * reach - down * down), ground)
  }

  /** The arrows, the bodies and what is seen of them from where the camera is. */
  function drawSpawns({ scene, overlays, printed, rig, hover }: OverlayLook, eye: Eye, size: number): void {
    const { selected } = scene
    figures = overlays.spawns
      ? scene.spawns.filter(({ id }) => !scene.isHidden(`spawn:${id}`))
        .map(({ id, spawn }) => spawnFigure(id, spawn, rig, scene.bodies.list, size))
      : []
    bodies.hang(figures.map(({ id, body }) => ({ body, ink: selected.spawns.has(id) ? 1 : 0 })))
    bodies.sort(eye.forward)
    spawnLines.begin(!printed)
    arrowCorners.begin()
    for (const { id, body, arrow, height } of figures) {
      const { center: [x, y, z], half: [r, h] } = body, picked = selected.spawns.has(id)
      const style = hover.spawns.has(id) ? SPAWN.hover : picked ? SPAWN.picked : SPAWN.plain
      const corners = arrow.map(([ax, az]): Vec3 => [ax, height, az])
      corners.forEach((corner, i) => spawnLines.add(corner, corners[(i + 1) % corners.length]!, style))
      spawnLines.outline(body, style)
      const [dx, dz] = eye.flat
        ? [-eye.forward[0], -eye.forward[2]]
        : [eye.position[0] - x, eye.position[2] - z]
      const away = Math.hypot(dx, dz)
      for (const s of away > 1e-6 ? [-r / away, r / away] : []) {
        spawnLines.add([x - s * dz, y - h, z + s * dx], [x - s * dz, y + h, z + s * dx], style)
      }
      for (const i of ARROW_TRIANGLES) arrowCorners.add([...corners[i]!, picked ? 1 : 0])
    }
    spawnLines.end()
    arrowCorners.end()
    arrows.visible = arrowCorners.count > 0
  }

  function drawMarks({ scene, drawn, printed, hover, frame, guides, flat }: OverlayLook): void {
    const { selected, bounds } = scene
    marks.begin(!printed)
    const outline = (ids: Iterable<Id>, style: number) => {
      for (const id of ids) if (drawn.has(id)) marks.outline(drawn.get(id)!.whole, style)
    }
    // The studio look prints what is selected; over the stimulus there is only the outline
    if (!printed) outline(selected.objects, MARK.picked)
    outline(selected.wearers, MARK.worn)
    if (frame) {
      const middle = boundsCenter(frame)
      for (const [a, b] of boxLines(scale(boundsSize(frame), 0.5))) {
        marks.add(add(middle, a), add(middle, b), MARK.frame)
      }
    }
    outline([...new Set([...hover.objects, ...hover.wearers])].filter(id => !selected.objects.has(id)), MARK.hover)
    for (const zone of scene.zones) {
      if (hover.zones.has(zone.id)) marks.outline(zone, selected.zones.has(zone.id) ? MARK.picked : MARK.hover)
    }
    marks.end()
    guideLines.begin()
    for (const { axis, at, from, to } of guides) {
      // From above it lies on the ground; in a view along it, it stands upright
      const upright = flat === (axis === 0 ? 2 : 0)
      const [low, high] = [bounds?.min[1] ?? 0, (bounds?.max[1] ?? 10) + 5]
      const place = (other: number, y: number): Vec3 => axis === 0 ? [at, y, other] : [other, y, at]
      guideLines.add(place(from, upright ? low : 0), place(upright ? from : to, upright ? high : 0), MARK.guide)
    }
    guideLines.end()
  }

  return {
    root,
    get spawns() { return figures },
    update(next) {
      look = next
      drawFields(next)
      drawMarks(next)
      const { scene: { manifest }, overlays } = next
      solids.begin()
      if (overlays.colliders && manifest) for (const [a, b] of colliderLines(manifest)) solids.add(a, b, 0)
      solids.end()
    },
    turn(eye, pixel) {
      zones.sort(eye.forward)
      if (look) drawSpawns(look, eye, arrowScale(pixel))
    },
    setPalette(p) {
      const soft = ([r, g, b]: Ink, a: number): Ink => [r, g, b, a]
      zones.setInks([p.zone, p.zonePick])
      bodies.setInks([p.body, soft(p.blue, 0.35)])
      const fieldPens: Pen[] = []
      fieldPens[FIELD.zone] = { ink: p.zoneEdge, width: 1 }
      fieldPens[FIELD.zonePicked] = { ink: p.pickEdge, width: 1.75 }
      fieldPens[FIELD.zoneOver] = { ink: soft(p.zoneEdge, 1), width: 1.25 }
      fieldPens[FIELD.light] = { ink: soft(p.light, 0.75), width: 1, dash: [3, 3] }
      fieldPens[FIELD.lightPicked] = { ink: p.pickEdge, width: 1.25, dash: [3, 3] }
      fieldPens[FIELD.reach] = { ink: soft(p.light, 0.6), width: 1 }
      fields.setPens(fieldPens, p.plate)
      const spawnPens: Pen[] = []
      spawnPens[SPAWN.plain] = { ink: p.yellow, width: 1.25 }
      spawnPens[SPAWN.picked] = { ink: p.pickEdge, width: 1.75 }
      spawnPens[SPAWN.hover] = { ink: p.hoverEdge, width: 1.75 }
      spawnLines.setPens(spawnPens, p.plate)
      const markPens: Pen[] = []
      markPens[MARK.picked] = { ink: p.pickEdge, width: 1.75 }
      markPens[MARK.hover] = { ink: p.hoverEdge, width: 1.5 }
      markPens[MARK.frame] = { ink: soft(p.blue, 0.6), width: 1, dash: [5, 4] }
      markPens[MARK.guide] = { ink: p.blue, width: 1, dash: [4, 3] }
      markPens[MARK.worn] = { ink: p.pickEdge, width: 1.5 }
      marks.setPens(markPens, p.plate)
      guideLines.setPens(markPens)
      solids.setPens([{ ink: p.collider, width: 1, dash: [6, 4] }])
      const { value: [plain, picked] } = arrowMaterial.uniforms.uInk as { value: THREE.Vector3[] }
      plain!.set(p.spawnFill[0], p.spawnFill[1], p.spawnFill[2])
      picked!.set(p.pickTop[0], p.pickTop[1], p.pickTop[2])
    },
    dispose() {
      for (const part of [zones, bodies, fields, solids, marks, guideLines, spawnLines]) part.dispose()
      arrows.geometry.dispose()
      arrowMaterial.dispose()
    },
  }
}
