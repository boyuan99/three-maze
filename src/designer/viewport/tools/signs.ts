// The small signs the tools draw over the scene: squares, knobs, the move disc, arrows. Each is one
// quad of a few pixels at a place of the world; its shape is worked out per pixel from a distance
// function, so it has the same size at every zoom, clean edges on every display, and needs no image.
// The lines of the turn handle are the view's own wide lines (../lines.ts), with a casing in the colour
// of the plate that keeps them readable over a pattern. Colours are written as the stylesheet has them,
// in sRGB, like everything on the plate.
import * as THREE from 'three'
import type { Vec3 } from '../../../experiment/types.ts'
import { createLines } from '../lines.ts'
import type { Pen } from '../lines.ts'
import type { Stage } from '../stage.ts'
import type { Ink, Palette } from '../theme.ts'

/**
 * What a sign looks like: the number that tells the shader which; half the size of the quad, CSS pixels, in
 * which the shape and its glow must fit; and when it is drawn. The heads of the arc belong to its line; what
 * can be held lies over it, squares and knobs on top.
 */
const SHAPES = {
  square: { code: 0, half: 11, order: 24 },
  knob: { code: 1, half: 12, order: 24 },
  move: { code: 2, half: 18, order: 22 },
  lift: { code: 3, half: 21, order: 22 },
  tip: { code: 4, half: 10, order: 21 },
  dot: { code: 5, half: 6, order: 24 },
  ring: { code: 6, half: 10, order: 24 },
} as const
export type SignShape = keyof typeof SHAPES

const VERTEX = /* glsl */ `
uniform vec2 uPlate; uniform float uRatio; uniform vec3 uAt; uniform vec2 uShift; uniform float uHalf, uGrow;
varying vec2 vP;
void main () {
  vP = position.xy * uHalf;
  vec4 c = projectionMatrix * viewMatrix * vec4(uAt, 1.0);
  if (c.w <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // In device pixels, and on whole ones: a square's sides would blur between two
  vec2 px = floor((c.xy / c.w * 0.5 + 0.5) * uPlate + vec2(uShift.x, -uShift.y) * uRatio + 0.5);
  px += vP * uGrow * uRatio;
  gl_Position = vec4(px / uPlate * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
uniform int uShape; uniform vec3 uFill, uEdge, uLit; uniform float uLight, uAngle, uRatio, uGrow;
varying vec2 vP;
float cover (float d) { return clamp(0.5 - d * uRatio * uGrow, 0.0, 1.0); }
float segment (vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
/* One arrow along +x: a shaft from s to e and a head of two strokes. */
float arrow (vec2 p, float s, float e, float h) {
  p.y = abs(p.y);
  return min(segment(p, vec2(s, 0.0), vec2(e, 0.0)), segment(p, vec2(e, 0.0), vec2(e - h, h)));
}
void main () {
  float s = sin(uAngle), c = cos(uAngle);
  vec2 p = mat2(c, -s, s, c) * vP;
  float body = 1e3, ink = 1e3;
  if (uShape == 0) { vec2 q = abs(p) - 2.75; body = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 1.5; }
  else if (uShape == 1) body = length(p) - 5.0;
  else if (uShape == 2) {
    body = length(p) - 11.0;
    vec2 q = abs(p);
    if (q.y > q.x) q = q.yx;
    ink = arrow(q, 2.4, 6.9, 1.9) - 0.6;
  } else if (uShape == 3) {
    vec2 q = vec2(abs(p.y), p.x);
    body = length(vec2(max(q.x - 6.0, 0.0), q.y)) - 7.0;
    ink = arrow(q, 0.0, 8.2, 2.5) - 0.65;
  } else if (uShape == 4) {
    /* A slender head along +x, its point at the place itself */
    vec2 q = vec2(p.x, abs(p.y));
    ink = max(dot(q, normalize(vec2(3.1, 7.5))), -7.5 - q.x);
    body = ink - 1.5;
  } else if (uShape == 5) { ink = length(p) - 2.5; body = ink - 1.5; }
  else body = abs(length(p) - 6.0) - 0.75;
  float inside = cover(body);
  vec3 color = mix(uFill, uLit, uLight);
  if (uShape < 4) color = mix(color, uEdge, 1.0 - cover(body + 1.5));
  color = uShape == 6 ? uEdge : mix(color, uEdge, cover(ink));
  float glow = uLight * (1.0 - smoothstep(0.0, 4.5, body)) * 0.3, alpha = max(inside, glow);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(mix(uEdge, color, inside), alpha);
}`

const QUAD = new THREE.PlaneGeometry(2, 2)

interface SignLook {
  /** How far from its place it is drawn, CSS pixels: right, down. */
  shift?: readonly [number, number]
  /** rad, counter-clockwise. */
  angle?: number
  lit?: boolean
}
/** It is seen from the first show() on. */
export interface Sign {
  show(at: Readonly<Vec3>, look?: SignLook): void
  hide(): void
}

export type Segment = readonly [Readonly<Vec3>, Readonly<Vec3>]

export interface Signs {
  sign(shape: SignShape): Sign
  /** Lines in the colour of the handles, and thinner ones; in place of those before. */
  setLines(lines: readonly Segment[], thin?: readonly Segment[]): void
  /** Hides every sign and takes the lines away. */
  hide(): void
  /** The end: gives back what the renderer keeps for them. */
  clear(): void
}

const CASING = 0
const LINE = 1
const THIN = 2

export function createSigns(stage: Stage): Signs {
  /** In one theme's colours, which all signs share. */
  const colours = {
    uFill: { value: new THREE.Vector3() },
    uEdge: { value: new THREE.Vector3() },
    uLit: { value: new THREE.Vector3() },
  }
  const meshes: Array<THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>> = []
  const lines = createLines(stage.uniforms, { styles: 3, renderOrder: 20, depthTest: false })
  stage.handles.add(lines.mesh)
  let painted: Palette | null = null

  function paint(): void {
    const { palette } = stage
    if (palette === painted) return
    painted = palette
    const { plate: fill, blue, pickTop } = palette
    const put = ({ value }: { value: THREE.Vector3 }, [r, g, b]: Ink) => value.set(r, g, b)
    put(colours.uFill, fill)
    put(colours.uEdge, blue)
    put(colours.uLit, pickTop)
    const pens: Pen[] = []
    pens[CASING] = { ink: fill, width: 4.5 }
    pens[LINE] = { ink: blue, width: 1.5 }
    pens[THIN] = { ink: blue, width: 1, dash: [4, 3] }
    lines.setPens(pens)
  }

  const signs: Signs = {
    sign(shape) {
      const { code, half, order } = SHAPES[shape]
      const own = {
        uAt: { value: new THREE.Vector3() },
        uShift: { value: new THREE.Vector2() },
        uHalf: { value: half },
        uGrow: { value: 1 },
        uShape: { value: code },
        uAngle: { value: 0 },
        uLight: { value: 0 },
      }
      const material = new THREE.ShaderMaterial({
        uniforms: { ...stage.uniforms, ...colours, ...own },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(QUAD, material)
      mesh.renderOrder = order
      mesh.frustumCulled = false
      mesh.visible = false
      stage.handles.add(mesh)
      meshes.push(mesh)
      return {
        show([x, y, z], { shift: [right, down] = [0, 0], angle = 0, lit = false } = {}) {
          paint()
          own.uAt.value.set(x, y, z)
          own.uShift.value.set(right, down)
          own.uAngle.value = angle
          own.uLight.value = lit ? 1 : 0
          own.uGrow.value = lit ? 1.12 : 1
          mesh.visible = true
        },
        hide() {
          mesh.visible = false
        },
      }
    },
    setLines(segments, thin = []) {
      paint()
      lines.begin()
      // The casing of all of them first: a line is not cut where another crosses it
      for (const [a, b] of segments) lines.add(a, b, CASING)
      for (const [a, b] of thin) lines.add(a, b, THIN)
      for (const [a, b] of segments) lines.add(a, b, LINE)
      lines.end()
    },
    hide() {
      for (const mesh of meshes) mesh.visible = false
      signs.setLines([])
    },
    clear() {
      for (const mesh of meshes) {
        mesh.removeFromParent()
        mesh.material.dispose()
      }
      lines.mesh.removeFromParent()
      lines.dispose()
    },
  }
  return signs
}

/** A polyline as segments. */
export const polyline = (points: readonly Readonly<Vec3>[]): Segment[] =>
  points.slice(1).map((point, i) => [points[i]!, point])
