// The picture on the plate: the scene in one of its two looks, what lies over it, the handles of the
// tools on top, and the names. Bringing it up to date and drawing it are two steps, because the pointer
// goes by what is drawn and may ask for it between two frames.
//
// Everything shares one renderer, made by the render host's own function, so that the stimulus look is
// what the animal sees to the pixel; the studio look and the overlays bring their colours themselves.
import * as THREE from 'three'
import { createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS } from '../../render/renderer.ts'
import { marksOf } from '../app/marks.ts'
import type { DesignerModel } from '../app/model.ts'
import type { Ref } from '../core/refs.ts'
import type { Guide } from '../core/snapping.ts'
import type { Rig } from './camera.ts'
import { createCutaway } from './cutaway.ts'
import type { Cuts } from './cutaway.ts'
import { createDrawnList } from './drawn.ts'
import type { DrawnList } from './drawn.ts'
import { createGrid } from './grid.ts'
import { createLabels } from './labels.ts'
import type { Labels } from './labels.ts'
import { plateUniforms } from './lines.ts'
import type { PlateUniforms } from './lines.ts'
import { frameOf, measuredOf } from './measured.ts'
import { namesOf } from './names.ts'
import { createOverlays } from './overlays.ts'
import { createImages } from './images.ts'
import { around } from './placement.ts'
import type { Rect } from './placement.ts'
import type { SceneState } from './scene.ts'
import type { SpawnFigure } from './spawns.ts'
import { createStimulus, hostDepths } from './stimulus.ts'
import { createStudio } from './studio.ts'
import { readPalette } from './theme.ts'
import type { Palette } from './theme.ts'
import { distance } from './tools/vectors.ts'
import type { ViewportState } from './types.ts'
import { createWash } from './wash.ts'

export interface PictureParts {
  canvas: HTMLCanvasElement
  /** Where names and lengths are written. */
  labelHost: HTMLElement
  model: DesignerModel
  scene: SceneState
  rig: Rig
  state: () => ViewportState
  /** Asks for a frame. */
  request: () => void
  /** What the view cube takes of the plate, if there is one. */
  corner: () => Rect | null
}

export interface Picture {
  /** What the tools draw: handles over everything, previews as a part of the scene. */
  readonly handles: THREE.Group
  readonly previews: THREE.Group
  readonly labels: Labels
  readonly drawn: DrawnList
  readonly spawns: readonly SpawnFigure[]
  /** The colours of the theme, and what a shader has to know of the plate. */
  readonly palette: Palette
  readonly uniforms: PlateUniforms
  /** How far the strong lines of the grid stand apart, cm; 0 before the first picture. */
  readonly pitch: number
  /**
   * What is pointed at; the lines that show what a drag snaps to; and whether the selection is being dragged:
   * the figure at the pointer says what matters then, its name and lengths go. renew() has to follow a change.
   */
  hover: Ref | null
  guides: readonly Guide[]
  quiet: boolean
  /** Whether more than the camera has changed since it was last brought up to date. */
  readonly stale: boolean
  /** Things, their look or what is written about them have changed. */
  renew(): void
  /** Brings it up to date for where the camera is now. */
  arrange(): void
  /** Draws it; true while a name is still on its way to another place. */
  draw(now: number): boolean
  /** The size of the plate, CSS pixels. */
  resize(width: number, height: number): void
  /** The theme of the setup is another. */
  repaint(): void
  /** Images that had not been there may be there now. */
  retryImages(): void
  dispose(): void
}

/** The stencil lets shadows meet without adding up; everything else is the render host's renderer. */
class StencilRenderer extends THREE.WebGLRenderer {
  constructor(parameters: THREE.WebGLRendererParameters) {
    super({ ...parameters, stencil: true })
  }
}

export function createPicture(
  { canvas, labelHost, model, scene, rig, state, request, corner }: PictureParts,
): Picture {
  const { width, height } = canvas.getBoundingClientRect()
  const renderer = createStimulusRenderer({
    canvas,
    width: Math.max(1, width),
    height: Math.max(1, height),
    pixelRatio: window.devicePixelRatio,
    settings: { ...DEFAULT_STIMULUS_SETTINGS },
    WebGLRenderer: StencilRenderer,
  })
  renderer.autoClear = false
  const anisotropy = renderer.capabilities.getMaxAnisotropy()
  let palette: Palette
  const plate = plateUniforms()
  const images = createImages(anisotropy, () => {
    picture.renew()
    request()
  })
  const drawn = createDrawnList()
  const cutaway = createCutaway()
  const studio = createStudio(plate, images)
  const stimulus = createStimulus(images, anisotropy)
  const grid = createGrid(plate)
  const wash = createWash(plate)
  const overlays = createOverlays(plate)
  const labels = createLabels(labelHost, request)

  const over = new THREE.Scene()
  const onTop = new THREE.Scene()
  const handles = new THREE.Group()
  const previews = new THREE.Group()
  previews.renderOrder = 5
  over.add(studio.root, grid.mesh, wash.root, overlays.root, previews)
  onTop.add(handles)
  /**
   * Geometries drawn for the tools and not disposed of by them so far: one that they share between views
   * would keep this renderer alive beyond the view.
   */
  const lent = new Set<THREE.BufferGeometry>()
  const returned = ({ target }: { target: THREE.BufferGeometry }) => {
    lent.delete(target)
    target.removeEventListener('dispose', returned)
  }

  let stale = true
  let pitch = 0

  /** What looks like a drawing; so does the empty plate of a world that has never compiled. */
  const inStudio = () => state().shading === 'studio' || !scene.ir

  function arrange(): void {
    // From where an animal can be the stimulus is what the animal sees: nothing is left out of it
    const isCut = state().cutaway && !rig.flat && (inStudio() || !hostDepths(scene.bounds, rig.position))
    const cuts = cutaway.decide(scene.layout, scene.bodies.byId, isCut ? rig.position : null)
    const hidden = new Set(scene.bodies.list.filter(b => scene.isHidden(`object:${b.id}`)).map(b => b.id))
    const changed = drawn.update(scene.bodies, hidden, cuts) || stale
    if (changed) redraw(hidden, cuts)
    const { eye } = rig, pixel = rig.pixelSize(scene.middle)
    if (studio.root.visible) studio.turn(eye)
    overlays.turn(eye, pixel)
    wash.turn(pixel)
    layGrid(pixel)
    // After the spawns have been drawn, which their names go by
    if (changed) annotate()
  }

  /** Everything that does not go by the camera alone. */
  function redraw(hidden: ReadonlySet<string>, cuts: Cuts): void {
    const { overlays: shown } = state(), printed = inStudio(), world = scene.ir?.world ?? null
    const flat = rig.flat?.axis ?? null
    stale = false
    images.use(model.assets)
    const stumps = drawn.list.filter(({ cut }) => typeof cut === 'number')
    // Over the stimulus the studio's part is only what is left of the walls that are cut
    studio.root.visible = printed || stumps.length > 0
    if (studio.root.visible) {
      const { layout, selected } = scene
      studio.update({ world, drawn: printed ? drawn.list : stumps, layout, selected: selected.objects, flat })
    }
    if (!printed) stimulus.update(scene.ir!, hidden, new Set(cuts.keys()))
    wash.show(world && shown.walkable ? model.walkable : null, {
      fill: printed, falls: world?.fall === 'gravity',
    })
    grid.setInks(palette, printed ? null : world!.environment.background)
    grid.mesh.visible = shown.grid
    overlays.update({
      scene, drawn: drawn.byId, overlays: shown, printed, rig: model.rig, guides: picture.guides, flat,
      hover: scene.mean(picture.hover ? [picture.hover] : []), frame: frameOf(model),
    })
  }

  /** What is written beside the things: names, the lengths of the selection, the signs of lights. */
  function annotate(): void {
    const { overlays: shown } = state(), { hover, quiet } = picture
    const { selection, worldId, scope } = model.doc
    const marks = marksOf(model.problems, worldId)
    const lights = shown.lights ? scene.lights.filter(({ id }) => !scene.isHidden(`light:${id}`)) : []
    const names = shown.labels
      ? namesOf({ scene, figures: overlays.spawns, selection, hover, marks, shown }) : []
    labels.show({
      unit: scope.unit,
      names: quiet ? names.filter(name => name.tone !== 'picked') : names,
      measured: shown.dimensions && !quiet ? measuredOf(model, scene.layout) : null,
      signs: lights.map(({ id, light }) => ({
        at: light.position,
        toward: light.type === 'directional' ? light.target : null,
        picked: scene.selected.lights.has(id),
      })),
    })
  }

  /** The grid lies on the ground; in a view from a side it stands behind the scene, as paper does. */
  function layGrid(pixel: number): void {
    const { bounds, middle: [x, y, z] } = scene, { right, forward } = rig.axes
    const size = bounds ? Math.max(20, distance(bounds.min, bounds.max)) : 100
    const axis = rig.flat?.axis ?? 1
    const behind = (i: 0 | 2) => forward[i] < 0 ? (bounds?.min[i] ?? 0) - 1 : (bounds?.max[i] ?? 0) + 1
    pitch = axis === 1
      ? grid.lay([x, 0, z], [1, 0, 0], [0, 0, 1], size, pixel)
      : grid.lay(axis === 2 ? [x, y, behind(2)] : [behind(0), y, z], right, [0, 1, 0], size, pixel)
  }

  function render(): void {
    // The page hears of a lost context a little after it is gone, and three.js fails on a shader that it
    // compiles in between. When the context is back everything is drawn anew
    if (renderer.getContext().isContextLost()) return
    const printed = inStudio()
    rig.setDepths(printed ? null : hostDepths(scene.bounds, rig.position))
    renderer.getDrawingBufferSize(plate.uPlate.value)
    plate.uRatio.value = renderer.getPixelRatio()
    plate.uPixel.value.set(rig.spread, rig.flat ? 1 / rig.pose.scale : 0)
    if (printed || !stimulus.scene) {
      const [r, g, b] = palette.plate
      renderer.setClearColor(new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace), 1)
      renderer.clear()
    } else stimulus.draw(renderer, rig.camera, rig.eye, scene.bounds)
    renderer.render(over, rig.camera)
    for (const group of [handles, previews]) {
      group.traverse((part) => {
        const { geometry } = part as THREE.Mesh
        if (!geometry || lent.has(geometry)) return
        lent.add(geometry)
        geometry.addEventListener('dispose', returned)
      })
    }
    if (!handles.children.length) return
    renderer.clearDepth()
    renderer.render(onTop, rig.camera)
  }

  /**
   * Where the tool's handles are on the plate, so that figures and names keep off them. A sign of the
   * tools has its place, its shift in pixels and half its size as uniforms (./tools/signs.ts); any other
   * mesh is where its matrix puts it, and lines, whose points are in the world already, do not count.
   */
  function handlePlaces(): Rect[] {
    const places: Rect[] = []
    handles.traverseVisible((part) => {
      const mesh = part as THREE.Mesh
      if (!mesh.isMesh) return
      const { uniforms } = mesh.material as Partial<THREE.ShaderMaterial>
      const [place, shift, half] = [
        uniforms?.uAt?.value, uniforms?.uShift?.value, uniforms?.uHalf?.value,
      ] as unknown[]
      const isSign = place instanceof THREE.Vector3
      const at = isSign ? place : new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld)
      if (!isSign && at.lengthSq() === 0) return
      const p = rig.project([at.x, at.y, at.z])
      if (!p) return
      const [dx, dy] = shift instanceof THREE.Vector2 ? [shift.x, shift.y] : [0, 0]
      // Its square has room for a glow, which text may come near to
      const size = 2 * (typeof half === 'number' ? half - 4 : 11)
      places.push(around(p.x + dx, p.y + dy, size, size))
    })
    return places
  }

  const picture: Picture = {
    handles, previews, labels, drawn, uniforms: plate, arrange, hover: null, guides: [], quiet: false,
    get palette() { return palette },
    get spawns() { return overlays.spawns },
    get stale() { return stale },
    get pitch() { return pitch },
    renew() { stale = true },
    draw(now) {
      render()
      const { flat, axes, width, height } = rig, { bounds } = scene
      return labels.place({
        lens: rig, axes, flat: flat !== null, width, height, now, handles: handlePlaces(),
        spawns: overlays.spawns, cube: corner(),
        foot: flat && flat.axis !== 1 && bounds ? rig.project(bounds.min)!.y : -Infinity,
      })
    },
    resize(plateWidth, plateHeight) {
      // Fine lines need more than one sample per pixel; the stimulus gets exactly the host's
      const ratio = window.devicePixelRatio
      renderer.setPixelRatio(state().shading === 'studio' && ratio < 1.25 ? 2 : ratio)
      renderer.setSize(plateWidth, plateHeight, false)
    },
    repaint() {
      palette = readPalette(labelHost, state().theme)
      for (const part of [studio, wash, overlays]) part.setPalette(palette)
      labels.remeasure()
      stale = true
    },
    retryImages: images.retry,
    dispose() {
      labels.dispose()
      for (const geometry of [...lent]) geometry.dispose()
      for (const part of [studio, stimulus, grid, wash, overlays, images]) part.dispose()
      renderer.dispose()
      // The browser keeps 16 graphics contexts and takes the oldest away for a 17th, which may well be one
      // in use. A canvas has the same context for good, so another view needs another canvas
      renderer.forceContextLoss()
    },
  }
  picture.repaint()
  return picture
}
