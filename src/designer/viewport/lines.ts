// Lines of a width in CSS pixels, any number of them in one draw call. Each is a strip that faces the
// plate; the shader works out how much of a pixel the pen covers, so a thin line is smooth and even at
// every pixel ratio, and dashes keep their length on the screen at every zoom.
//
// What a line looks like is its style, an index into a small table (colour, width, dash) that is a
// uniform: another theme or a selection changes the table, not the lines. Colours are written as the
// stylesheet has them, in sRGB, past three's colour conversion.
//
// A line lies on the edge between two faces, so it is moved a little toward the camera along its own
// line of sight: it keeps its place in the picture and is not swallowed by the faces.
//
// Most ink is translucent, and where two lines meet it must not be twice as dark: every corner of a box
// would be a dot and every circle a string of beads. So a place takes ink once. The lines are drawn in
// three turns, first the pixels that the pen covers wholly, then those it covers for the most part, then
// the rims; the stencil keeps later ink off a pixel that has some. Of lines that cross the first counts.
import * as THREE from 'three'
import type { Vec3 } from '../../experiment/types.ts'
import { createRows } from './rows.ts'
import type { Ink } from './theme.ts'

export interface Pen {
  ink: Ink
  /** CSS pixels. */
  width: number
  /** Lengths of a dash and of the gap after it, CSS pixels; without them the line is whole. */
  dash?: readonly [number, number]
}

export interface Lines {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  /** Starts over; the lines are what is added until end(). With translucent ink the first of two counts. */
  begin(): void
  add(from: Readonly<Vec3>, to: Readonly<Vec3>, style: number): void
  end(): void
  setPens(pens: readonly Pen[]): void
  readonly count: number
  dispose(): void
}

export interface LineOptions {
  /** How many styles there are. */
  styles: number
  renderOrder: number
  /** Hidden by what is in front; default true. 'behind': seen only where something is in front. */
  depthTest?: boolean | 'behind'
  /** How far toward the camera the lines are moved, CSS pixels; default 2. */
  lift?: number
  /**
   * The number that says in the stencil where these lines have left ink, from 2 on (1 is the shade's). Sets
   * with the same number are as one: neither darkens the other. By default it follows from renderOrder.
   */
  mark?: number
}

/** The parts of the drawing by how much of a pixel the pen covers, each drawn where none before it was. */
const TURNS = [[0.9, 2], [0.5, 0.9], [0, 0.5]] as const
/** All of it in one turn, for ink that covers what is below it. */
const AT_ONCE = [0, 2] as const

/** What every material of the view has to know about the plate; one object, shared by all. */
export interface PlateUniforms {
  /** The drawing buffer, device pixels. */
  uPlate: { value: THREE.Vector2 }
  /** Device pixels per CSS pixel. */
  uRatio: { value: number }
  /** cm per CSS pixel and cm of distance (perspective), and cm per CSS pixel (flat). */
  uPixel: { value: THREE.Vector2 }
}

export const plateUniforms = (): PlateUniforms =>
  ({
    uPlate: { value: new THREE.Vector2(1, 1) }, uRatio: { value: 1 },
    uPixel: { value: new THREE.Vector2(1, 0) },
  })

const VERTEX = /* glsl */`
uniform vec2 uPlate; uniform float uRatio; uniform vec2 uPixel; uniform float uLift, uNear;
uniform vec4 uInk[STYLES]; uniform vec4 uPen[STYLES];
attribute vec3 aFrom, aTo; attribute float aStyle;
varying vec2 vAt; varying float vLength, vHalf; varying vec4 vInk; varying vec2 vDash;
void main () {
  int style = int(aStyle + 0.5);
  vInk = uInk[style];
  vHalf = uPen[style].x * uRatio * 0.5;
  vDash = uPen[style].yz * uRatio;
  vec3 a = (viewMatrix * vec4(aFrom, 1.0)).xyz, b = (viewMatrix * vec4(aTo, 1.0)).xyz;
  if (isOrthographic) {
    a.z += uLift * uPixel.y; b.z += uLift * uPixel.y;
  } else {
    if (a.z > -uNear && b.z > -uNear) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    if (a.z > -uNear) a = mix(a, b, (a.z + uNear) / (a.z - b.z));
    if (b.z > -uNear) b = mix(b, a, (b.z + uNear) / (b.z - a.z));
    float k = 1.0 - uLift * uPixel.x;
    a *= k; b *= k;
  }
  vec4 p = projectionMatrix * vec4(a, 1.0), q = projectionMatrix * vec4(b, 1.0);
  vec3 s = p.xyz / p.w, t = q.xyz / q.w;
  vec2 from = (s.xy * 0.5 + 0.5) * uPlate, to = (t.xy * 0.5 + 0.5) * uPlate;
  vec2 way = to - from;
  vLength = length(way);
  vec2 along = vLength > 1e-3 ? way / vLength : vec2(1.0, 0.0), across = vec2(-along.y, along.x);
  float reach = vHalf + 1.0;
  vec2 at = position.x < 0.5 ? from - along * reach : to + along * reach;
  at += across * position.y * reach;
  vAt = vec2(position.x < 0.5 ? -reach : vLength + reach, position.y * reach);
  // w = 1: everything above is linear on the plate, and so is depth
  gl_Position = vec4(at / uPlate * 2.0 - 1.0, position.x < 0.5 ? s.z : t.z, 1.0);
}`

const FRAGMENT = /* glsl */`
uniform vec2 uTurn;
varying vec2 vAt; varying float vLength, vHalf; varying vec4 vInk; varying vec2 vDash;
void main () {
  float beyond = max(max(-vAt.x, vAt.x - vLength), 0.0);
  float cover = clamp(vHalf + 0.5 - length(vec2(beyond, vAt.y)), 0.0, 1.0);
  if (vDash.y > 0.0) {
    // The line begins and ends with a dash
    float n = max(1.0, floor((vLength + vDash.y) / (vDash.x + vDash.y) + 0.5));
    float period = (vLength + vDash.y) / n;
    float into = mod(clamp(vAt.x, 0.0, vLength), period), dash = period - vDash.y;
    cover *= n < 1.5 ? 1.0 : clamp(dash - into + 0.5, 0.0, 1.0) + clamp(into - period + 0.5, 0.0, 1.0);
  }
  float alpha = vInk.a * cover;
  if (alpha < 0.004 || cover < uTurn.x || cover >= uTurn.y) discard;
  gl_FragColor = vec4(vInk.rgb, alpha);
}`

export function createLines(plate: PlateUniforms, options: LineOptions): Lines {
  const { styles, renderOrder, depthTest = true, lift = 2, mark = 2 + Math.round(renderOrder) } = options
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute(
    'position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3),
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  const rows = createRows(geometry, [['aFrom', 3], ['aTo', 3], ['aStyle', 1]])
  const uInk = Array.from({ length: styles }, () => new THREE.Vector4(0, 0, 0, 0))
  const uPen = Array.from({ length: styles }, () => new THREE.Vector4(1, 0, 0, 0))
  const shared = {
    ...plate, uLift: { value: lift }, uNear: { value: 0.1 }, uInk: { value: uInk }, uPen: { value: uPen },
  }
  const [mesh, ...later] = TURNS.map((_, i) => {
    const turn = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: { STYLES: styles },
      uniforms: { ...shared, uTurn: { value: new THREE.Vector2() } },
      transparent: true, depthWrite: false, depthTest: depthTest !== false, side: THREE.DoubleSide,
      depthFunc: depthTest === 'behind' ? THREE.GreaterDepth : THREE.LessEqualDepth,
      stencilRef: mark, stencilFunc: THREE.NotEqualStencilFunc,
      // The rims of two lines that go on in each other may add up: each is only a part of the pixel
      stencilZPass: i < TURNS.length - 1 ? THREE.ReplaceStencilOp : THREE.KeepStencilOp,
    }))
    turn.frustumCulled = false
    turn.renderOrder = renderOrder
    turn.matrixAutoUpdate = false
    return turn
  }) as [Lines['mesh'], ...Array<Lines['mesh']>]
  // Drawn right after the first one: three.js goes by renderOrder, then by age
  mesh.add(...later)
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    shared.uNear.value = (camera as THREE.PerspectiveCamera).near
  }
  /** Whether the lines are drawn in turns, or, with ink that nothing shines through, at once. */
  function takeTurns(translucent: boolean): void {
    [mesh, ...later].forEach(({ material }, i) => {
      material.uniforms.uTurn!.value.set(...(translucent ? TURNS[i]! : AT_ONCE))
      material.stencilWrite = translucent
    })
    for (const turn of later) turn.visible = translucent
  }

  return {
    mesh,
    get count() { return rows.count },
    begin: rows.begin,
    add: ([ax, ay, az], [bx, by, bz], style) => rows.add([ax, ay, az, bx, by, bz, style]),
    end() {
      rows.end()
      mesh.visible = rows.count > 0
    },
    setPens(pens) {
      pens.forEach(({ ink, width, dash }, i) => {
        uInk[i]!.set(...ink)
        uPen[i]!.set(width, dash?.[0] ?? 0, dash?.[1] ?? 0, 0)
      })
      takeTurns(pens.some(({ ink }) => ink[3] < 1))
    },
    dispose() {
      geometry.dispose()
      for (const { material } of [mesh, ...later]) material.dispose()
    },
  }
}
