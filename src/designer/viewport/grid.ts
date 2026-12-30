// The grid under the scene: graph paper with lines at 1 and 5 times powers of ten, in cm. How strong a
// line is follows from how far it is from the next one on the plate: closer than 12 px it is not drawn
// at all, then faintly, and at the width of a thumb in full. So the pitch changes with the zoom without
// a jump, and there are always a fine one and a coarse one.
//
// The paper ends softly: around the scene, and before the edges of the plate where the interface lies
// over it. In a flat view from a side it stands upright behind the scene, to read heights from.
import * as THREE from 'three'
import type { Vec3 } from '../../experiment/types.ts'
import type { PlateUniforms } from './lines.ts'
import { brightness } from './paper.ts'
import { parseInk } from './theme.ts'
import type { Palette } from './theme.ts'

/** Pitches from 0.01 cm to 50 m. */
const LEVELS = Array.from({ length: 12 }, (_, i) => (i % 2 ? 5 : 1) * 10 ** (Math.floor(i / 2) - 2))
/** Levels in the shader at a time: from the closest visible one on. */
const SHOWN = 5

const VERTEX = /* glsl */`
uniform vec3 uOrigin, uRight, uUp; uniform float uReach;
varying vec2 vAt; varying vec2 vOff;
void main () {
  vOff = position.xy * uReach;
  vec3 world = uOrigin + uRight * vOff.x + uUp * vOff.y;
  vAt = vec2(dot(world, uRight), dot(world, uUp));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`

const FRAGMENT = /* glsl */`
uniform vec4 uFine, uCoarse;
uniform float uPitch[SHOWN], uRatio, uReach, uFull;
uniform vec2 uPlate, uInset;
varying vec2 vAt; varying vec2 vOff;
void main () {
  float a = 0.0;
  vec2 perPixel = fwidth(vAt) * uRatio;                 // cm per CSS pixel along each axis
  for (int i = 0; i < SHOWN; i++) {
    vec2 q = vAt / uPitch[i];
    vec2 d = abs(fract(q - 0.5) - 0.5) * uPitch[i] / perPixel; // CSS pixels to the next line
    vec2 apart = uPitch[i] / perPixel;                  // CSS pixels between lines
    vec2 strength = uFine.a * smoothstep(12.0, 22.0, apart)
      + (uCoarse.a - uFine.a) * smoothstep(34.0, 72.0, apart);
    vec2 cover = clamp(1.0 - d, 0.0, 1.0) * strength;
    a = max(a, max(cover.x, cover.y));
  }
  a *= 1.0 - smoothstep(uFull, uReach, length(vOff));
  vec2 at = gl_FragCoord.xy / uRatio, size = uPlate / uRatio;
  a *= smoothstep(uInset.x, uInset.x + 130.0, at.x) * smoothstep(0.0, 130.0, size.x - at.x)
     * smoothstep(uInset.y, uInset.y + 110.0, at.y) * smoothstep(16.0, 130.0, size.y - at.y);
  if (a < 0.003) discard;
  gl_FragColor = vec4(uCoarse.rgb, a);
}`

export interface Grid {
  readonly mesh: THREE.Mesh
  /** `ground`: the colour behind it, if that is not the plate: on a dark one the lines are light. */
  setInks(palette: Palette, ground: string | null): void
  /**
   * Lays the paper through `origin`, spanned by two directions of the world, around the scene, whose
   * size it goes by; `pixel`: cm per CSS pixel where one looks. Gives the pitch of its strong lines, cm.
   */
  lay(origin: Readonly<Vec3>, right: Readonly<Vec3>, up: Readonly<Vec3>, size: number, pixel: number): number
  dispose(): void
}

export function createGrid(plate: PlateUniforms): Grid {
  const uniforms = {
    ...plate, uFine: { value: new THREE.Vector4() }, uCoarse: { value: new THREE.Vector4() },
    uPitch: { value: LEVELS.slice(4, 4 + SHOWN) }, uReach: { value: 200 }, uFull: { value: 60 },
    uInset: { value: new THREE.Vector2(56, 34) },
    uOrigin: { value: new THREE.Vector3() }, uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 0, 1) },
  }
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: { SHOWN }, uniforms, depthWrite: false,
    side: THREE.DoubleSide,
    // Blended, but among the solid things and before them: the paper lies under everything, also under
    // the sides of a slab that hang below it. The canvas has an alpha channel (three always asks for
    // one), which has to stay at 1 or the page would shine through
    transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    // A floor at the height of the paper covers it
    polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.renderOrder = -10
  return {
    mesh,
    setInks({ grid: [r, g, b, coarse], gridFine: [, , , fine] }, ground) {
      // Colours of a file are stronger than paper: so are the lines over them
      const tone = ground === null ? null : brightness(parseInk(ground)) < 0.5 ? 1 : 0
      const inks = tone === null ? [r, g, b, fine, coarse] as const : [tone, tone, tone, 0.07, 0.2] as const
      uniforms.uFine.value.set(inks[0], inks[1], inks[2], inks[3])
      uniforms.uCoarse.value.set(inks[0], inks[1], inks[2], inks[4])
    },
    lay(origin, right, up, size, pixel) {
      uniforms.uOrigin.value.set(...origin)
      uniforms.uRight.value.set(...right)
      uniforms.uUp.value.set(...up)
      uniforms.uFull.value = 0.55 * size + 10
      uniforms.uReach.value = 1.35 * size + 40
      const first = LEVELS.findIndex(pitch => pitch / pixel >= 12)
      const from = Math.max(0, Math.min(LEVELS.length - SHOWN, first < 0 ? LEVELS.length : first))
      uniforms.uPitch.value = LEVELS.slice(from, from + SHOWN)
      return LEVELS.find(pitch => pitch / pixel >= 48) ?? LEVELS.at(-1)!
    },
    dispose() {
      mesh.geometry.dispose()
      material.dispose()
    },
  }
}
