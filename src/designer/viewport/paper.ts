// The printed faces of the studio look. All shapes of one kind with one pattern are one draw call; what
// makes them different (place, turn, size, tone) is in a row of numbers per shape. A maze of hundreds of
// walls is a handful of calls, and moving a wall rewrites its numbers.
//
// A face has the flat tone of its direction: one for up, one for left and right, one for front and
// back; what is slanted or round gets the mixture. Over it goes one ink: a plain colour as a faint
// tint, more of it the darker the colour is, so that a black, a grey and a white wall can be told
// apart; a picture as a hatch, its light parts like a plain colour and the rest by as much ink as it
// is darker. Stripes, dots and checks stay what they are, and a floor of two greys stays calm. Tones
// and inks are written as the stylesheet has them, in sRGB, without lights or colour conversion.
//
// Texture coordinates count tiles from the lower left corner of each face, as those of the render
// content do (createPrimitiveGeometry in src/render/sceneContent.ts): a stripe is where the animal
// sees it.
import * as THREE from 'three'
import type { Vec2 } from '../../compiler/ir.ts'
import type { Body } from './bodies.ts'
import type { PlateUniforms } from './lines.ts'
import { createRows } from './rows.ts'
import type { Rows } from './rows.ts'
import type { Ink, Palette } from './theme.ts'

/** The tones a shape can be printed in: places in the shader's table. From `cut` on they are printed late. */
export const TONE = { thing: 0, floor: 1, cut: 2, picked: 3, pickedCut: 4 } as const
export type Tone = (typeof TONE)[keyof typeof TONE]
const TONES = 5

export interface Sheet {
  body: Body
  tone: Tone
  /** Brightness of the plain colour, or of the light parts of the pattern, 0 to 1. */
  light: number
  /** The pattern: a texture, and the cm of a tile; null: the picture covers each face once. */
  map: THREE.Texture | null
  period: Vec2 | null
  /** The material's colour under the pattern, as sRGB parts. */
  tint: readonly [number, number, number]
  /** Whether faces that look up carry the pattern too; on the narrow top of a wall it is only noise. */
  top: boolean
  /** Printed on both sides, or only on the front of a panel. */
  sides: 'front' | 'back' | 'double'
  /** 1 for paper; less for glass. */
  opacity: number
}

export interface Paper {
  readonly root: THREE.Group
  /**
   * What is cut or picked is printed after the rest, among the translucent things: a line that is to show
   * where something hides it is drawn in between (BEHIND), and neither its own faces nor a low stump count.
   */
  print(sheets: readonly Sheet[]): void
  setPalette(palette: Palette): void
  dispose(): void
}

const VERTEX = /* glsl */`
uniform vec2 uPixel;
attribute vec3 aCenter, aHalf, aTint; attribute vec4 aTurn, aLook; attribute vec3 aPeriod;
varying vec3 vNormal, vTint; varying vec2 vMap; varying float vSide;
flat varying vec4 vLook;
vec3 turn (vec3 v) { return v + 2.0 * cross(aTurn.xyz, cross(aTurn.xyz, v) + aTurn.w * v); }
void main () {
  vec3 p = position * aHalf;
  vNormal = turn(normal);
  vLook = aLook;
  vTint = aTint;
  vSide = aPeriod.z;
  bool tiled = aPeriod.x > 0.0;
  vec2 face = vec2(1.0);
  #if KIND == 0
    vec2 side = abs(normal.x) > 0.5 ? aHalf.zy : abs(normal.y) > 0.5 ? aHalf.xz : aHalf.xy;
    if (tiled) face = 2.0 * side / aPeriod.xy;
    vMap = uv * face;
  #elif KIND == 1
    if (tiled) face = 2.0 * aHalf.xy / aPeriod.xy;
    vMap = uv * face;
  #elif KIND == 2
    float r = aHalf.x;
    vec2 tile = tiled ? aPeriod.xy : vec2(2.0 * r);
    if (abs(normal.y) > 0.5) vMap = vec2(r + p.x, r - normal.y * p.z) / tile;
    else vMap = tiled ? uv * vec2(6.283185307 * r, 2.0 * aHalf.y) / tile : uv;
  #else
    if (tiled) face = vec2(6.283185307, 3.141592654) * aHalf.x / aPeriod.xy;
    vMap = uv * face;
  #endif
  vec3 way = turn(p), at = (viewMatrix * vec4(way + aCenter, 1.0)).xyz;
  if (abs(vNormal.y) < 0.5 && way.y > 0.0) {
    // A side ends above in a top, its own or that of a neighbour it stands in. Up to a pixel from there it
    // would win and leave a row of dots in the top: it leans back by what a level face falls off in a pixel
    // and a half.
    // At its foot it is in place, and covers the edge of what it stands on
    vec3 sight = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(at);
    float down = max(0.25, abs(dot(sight, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)));
    float pixel = isOrthographic ? uPixel.y : -at.z * uPixel.x;
    at += sight * 1.5 * pixel * sqrt(max(0.0, 1.0 - down * down)) / down;
  }
  gl_Position = projectionMatrix * vec4(at, 1.0);
}`

const FRAGMENT = /* glsl */`
uniform vec3 uTop[TONES], uAcross[TONES], uAlong[TONES], uInk[2]; uniform float uStrength[2];
#ifdef MAPPED
uniform sampler2D uMap;
#endif
varying vec3 vNormal, vTint; varying vec2 vMap; varying float vSide;
flat varying vec4 vLook; // tone, brightness, pattern on top, opacity
void main () {
  vec3 n = normalize(vNormal); n *= n;
  int tone = int(vLook.x + 0.5);
  vec3 c = uTop[tone] * n.y + uAcross[tone] * n.x + uAlong[tone] * n.z;
  int press = tone > 2 ? 1 : 0;
  float light = vLook.y;
  // Cut faces and the sides of a slab show what the thing is made of: paper
  bool section = tone == 2 || tone == 4 || (tone == 1 && n.y < 0.5);
  // A floor is the ground everything else stands out from: lighter
  float ink = section ? 0.0 : (tone == 1 ? 0.5 : 1.0) * PLAIN * (1.0 - light);
  #ifdef MAPPED
    // Printed only on the side the material shows: the back of a cue panel is plain paper
    bool shown = vSide == 0.0 || (vSide > 0.0) == gl_FrontFacing;
    if (shown && !section && (vLook.z > 0.5 || n.y < 0.5)) {
      vec3 rgb = pow(texture2D(uMap, vMap).rgb * vTint, vec3(2.2));
      ink += max(0.0, light - pow(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 1.0 / 2.2));
    }
  #endif
  gl_FragColor = vec4(mix(c, uInk[press], ink * uStrength[press]), vLook.w);
}`

/** How much of the pattern's ink a plain colour gets: a black wall is told from a white one, no more. */
const PLAIN = 0.45

/** Brightness of a colour as the eye orders it, 0 to 1, from sRGB parts; the shader above does the same. */
export function brightness([r, g, b]: readonly [r: number, g: number, b: number, a?: number]): number {
  return (0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2) ** (1 / 2.2)
}

const KINDS = ['box', 'plane', 'cylinder', 'sphere'] as const

/** Shapes that reach from -1 to 1 along their own axes, with texture coordinates from 0 to 1 on each face. */
function unitGeometry(kind: Body['kind']): THREE.BufferGeometry {
  switch (kind) {
    case 'box': return new THREE.BoxGeometry(2, 2, 2)
    case 'plane': return new THREE.PlaneGeometry(2, 2)
    case 'cylinder': return new THREE.CylinderGeometry(1, 1, 2, 96)
    case 'sphere': return new THREE.SphereGeometry(1, 64, 32)
  }
}

/** The shapes of one draw call, each a row of numbers. */
interface Stack {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  rows: Rows
}

const LAYOUT = [['aCenter', 3], ['aHalf', 3], ['aTurn', 4], ['aLook', 4], ['aPeriod', 3], ['aTint', 3]] as const

/** The renderOrder of lines that show what is hidden, and of what is printed after them. */
export const BEHIND = 1.2
const LATE = 1.5

export function createPaper(plate: PlateUniforms): Paper {
  const root = new THREE.Group()
  root.matrixAutoUpdate = false
  const vectors = (n: number) => Array.from({ length: n }, () => new THREE.Vector3())
  const tones = {
    uTop: { value: vectors(TONES) }, uAcross: { value: vectors(TONES) }, uAlong: { value: vectors(TONES) },
    uInk: { value: vectors(2) }, uStrength: { value: [0, 0] },
  }
  const shapes = new Map(KINDS.map(kind => [kind, unitGeometry(kind)]))
  const stacks = new Map<string, Stack>()

  function makeStack(
    kind: Body['kind'], map: THREE.Texture | null, glass: boolean, late: boolean,
  ): Stack {
    const base = shapes.get(kind)!
    const geometry = new THREE.InstancedBufferGeometry()
    for (const name of ['position', 'normal', 'uv']) geometry.setAttribute(name, base.getAttribute(name))
    geometry.setIndex(base.getIndex())
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      defines: { KIND: KINDS.indexOf(kind), PLAIN: PLAIN.toFixed(3), TONES, ...(map ? { MAPPED: '' } : {}) },
      uniforms: { ...tones, uPixel: plate.uPixel, ...(map ? { uMap: { value: map } } : {}) },
      // Only a panel is seen from behind. The far sides of the others would show through the hairlines
      // that are left where two shapes meet without sharing a corner
      side: kind === 'plane' ? THREE.DoubleSide : THREE.FrontSide, transparent: glass || late,
      // Late is only the place in the order. Blended, a face that is hidden at its edge would still leave a
      // quarter of its colour in the pixels there, a row of dots across the top of the next stump
      blending: glass ? THREE.NormalBlending : THREE.NoBlending,
      depthWrite: !glass,
      // Behind the lines that lie on their edges
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.renderOrder = late ? LATE : glass ? 1 : 0
    root.add(mesh)
    return { mesh, rows: createRows(geometry, LAYOUT) }
  }
  function drop(key: string, { mesh }: Stack): void {
    mesh.geometry.dispose()
    mesh.material.dispose()
    root.remove(mesh)
    stacks.delete(key)
  }

  return {
    root,
    print(sheets) {
      for (const { rows } of stacks.values()) rows.begin()
      for (const { body, tone, light, map, period, tint, top, sides, opacity } of sheets) {
        const { kind, center, half: [x, y, z], rotation } = body, glass = opacity < 1, late = tone >= TONE.cut
        const key = `${kind} ${map?.uuid ?? ''}${glass ? ' glass' : ''}${late ? ' late' : ''}`
        let stack = stacks.get(key)
        if (!stack) stacks.set(key, stack = makeStack(kind, map, glass, late))
        stack.rows.add([
          ...center, x, y, z, ...rotation, tone, light, top ? 1 : 0, opacity,
          period?.[0] ?? 0, period?.[1] ?? 0, sides === 'double' ? 0 : sides === 'front' ? 1 : -1, ...tint,
        ])
      }
      for (const [key, stack] of stacks) {
        stack.rows.end()
        if (!stack.rows.count) drop(key, stack)
      }
    },
    setPalette(p) {
      const set = (into: THREE.Vector3, [r, g, b]: Ink) => into.set(r, g, b)
      ;[p.top, p.floor, p.cutTop, p.pickTop, p.pickEdge].forEach((ink, i) => set(tones.uTop.value[i]!, ink))
      ;[p.x, p.cutX, p.cutX, p.pickX, p.pickX].forEach((ink, i) => set(tones.uAcross.value[i]!, ink))
      ;[p.z, p.cutZ, p.cutZ, p.pickZ, p.pickZ].forEach((ink, i) => set(tones.uAlong.value[i]!, ink))
      set(tones.uInk.value[0]!, p.hatch)
      set(tones.uInk.value[1]!, p.pickHatch)
      tones.uStrength.value = [p.hatchStrength, p.pickHatchStrength]
    },
    dispose() {
      for (const [key, stack] of stacks) drop(key, stack)
      for (const geometry of shapes.values()) geometry.dispose()
    },
  }
}
