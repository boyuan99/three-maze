// The stimulus look: exactly what the animal sees, made by the render content (src/render/
// sceneContent.ts) under the stimulus policy (src/render/renderer.ts), so that a pixel here is a pixel of
// the render host for the same camera (test/designer/scenarios/view-stimulus.mjs compares them). Whatever is
// changed, the scene is built anew as the host would build it.
//
// Two things differ, and only where no animal can be. Seen from outside, fog would hide the maze: it
// lifts on the way out, and from far enough there is none. And walls can be left out that stand before a
// corridor (./cutaway.ts); the light and the shadows stay what they are.
import * as THREE from 'three'
import type { CompiledExperiment } from '../../compiler/ir.ts'
import type { Id, Vec3 } from '../../experiment/types.ts'
import { applyStimulusPolicy, DEFAULT_STIMULUS_SETTINGS } from '../../render/renderer.ts'
import { buildScene, EXPERIMENT_PROJECTION } from '../../render/sceneContent.ts'
import type { SceneBuild } from '../../render/sceneContent.ts'
import type { Bounds } from '../core/geometry.ts'
import { sameValue } from './bodies.ts'
import type { Eye } from './camera.ts'
import type { Images } from './images.ts'

export interface Stimulus {
  /** Null before anything has been shown. */
  readonly scene: THREE.Scene | null
  /** `hidden`: not there at all; `cut`: not seen, but still throwing their shadows. */
  update(ir: CompiledExperiment, hidden: ReadonlySet<Id>, cut: ReadonlySet<Id>): void
  /** Draws it on the canvas, colour and depth, in place of everything there. */
  draw(renderer: THREE.WebGLRenderer, camera: THREE.Camera, eye: Eye, bounds: Bounds | null): void
  dispose(): void
}

/**
 * The picture of an experiment that asks for no antialiasing. The view's canvas always has it, so the
 * picture is drawn beside it and then put there, pixel by pixel with its depth, which the overlays
 * need. A target marked as an XR layer's is written as the canvas is: encoded, and blended as such.
 */
interface Plain {
  target: THREE.WebGLRenderTarget
  scene: THREE.Scene
  material: THREE.ShaderMaterial
}

function makePlain(): Plain {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    // The values as they are written: three would store them as linear ones, encoded once more
    colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8', depthTexture: new THREE.DepthTexture(1, 1),
    generateMipmaps: false,
  })
  ;(target as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true
  const material = new THREE.ShaderMaterial({
    vertexShader: 'void main () { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uColor, uDepth;
void main () {
  ivec2 at = ivec2(gl_FragCoord.xy);
  gl_FragColor = vec4(texelFetch(uColor, at, 0).rgb, 1.0);
  gl_FragDepth = texelFetch(uDepth, at, 0).r;
}`,
    uniforms: { uColor: { value: target.texture }, uDepth: { value: target.depthTexture } },
    depthFunc: THREE.AlwaysDepth,
  })
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), scene = new THREE.Scene()
  sheet.frustumCulled = false
  scene.add(sheet)
  return { target, scene, material }
}

/**
 * Up to this far from the scene an animal can be, cm: its eye above an open floor, or a fall beside it. And
 * how far from there the fog has lifted.
 */
const NEAR = 25
const CLEAR = 60

/** Whether a camera is where an animal can be; there the picture is the render host's. */
const isAnimalPlace = (away: number) => away <= NEAR

function distanceTo(bounds: Bounds | null, p: Readonly<Vec3>): number {
  return bounds
    ? Math.hypot(...[0, 1, 2].map(i => Math.max(bounds.min[i]! - p[i]!, 0, p[i]! - bounds.max[i]!)))
    : 0
}

/** The depths the render host draws from such a place; null elsewhere, where the scene decides. */
export const hostDepths = (
  bounds: Bounds | null, position: Readonly<Vec3>,
): { near: number, far: number } | null =>
  isAnimalPlace(distanceTo(bounds, position))
    ? { near: EXPERIMENT_PROJECTION.near, far: EXPERIMENT_PROJECTION.far }
    : null

export function createStimulus(images: Images, maxAnisotropy: number): Stimulus {
  let build: SceneBuild | null = null
  /** What it was made of. */
  let made: { ir: CompiledExperiment, images: ReturnType<Images['stimulus']> } | null = null
  /**
   * What was built before, until there is a picture of its successor. The graphics card forgets a shader with the
   * last material that uses it: made anew, it would take longer than all the rest.
   */
  let former: SceneBuild[] = []
  /** What is taken off the depth of a place before fog is laid over it, cm, and the share that counts of it. */
  const fogLift = { value: 0 }, fogShare = { value: 1 }
  let sky: THREE.Scene['background'] = null
  let plain: Plain | null = null
  const size = new THREE.Vector2()
  /** What a shape that is not seen is made of, by the side it has; the shadow of a shape goes by that. */
  const unseen = new Map<THREE.Side, THREE.Material>()

  /**
   * Fog that lifts; with a lift of 0 and the whole share it is three's own value to the last bit. It must
   * not be cut off at 0 before the fragment shader: a corner behind the camera has a negative depth, which
   * the depths of the pixels in between are worked out from.
   */
  function liftFog(material: THREE.Material): void {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { fogLift, fogShare })
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float fogLift, fogShare;')
        .replace(
          '#include <fog_vertex>', '#ifdef USE_FOG\n vFogDepth = (- mvPosition.z - fogLift) * fogShare;\n#endif',
        )
      const cutOff = THREE.ShaderChunk.fog_fragment.replaceAll('vFogDepth', 'max( vFogDepth, 0.0 )')
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', cutOff)
    }
  }

  function dispose({ meshes, materials, lights }: SceneBuild): void {
    for (const mesh of meshes.values()) mesh.geometry.dispose()
    for (const material of materials.values()) material.dispose()
    for (const light of lights) light.dispose()
  }
  function disposeFormer(): void {
    for (const old of former) dispose(old)
    former = []
  }

  function unseenOf(side: THREE.Side): THREE.Material {
    let material = unseen.get(side)
    if (!material) {
      unseen.set(side, material = new THREE.MeshBasicMaterial({ side, colorWrite: false, depthWrite: false }))
    }
    return material
  }

  return {
    get scene() { return build?.scene ?? null },
    update(ir, hidden, cut) {
      const next = images.stimulus(ir.world), before = made?.images
      const isSameImages = next.sky === before?.sky && next.textures.size === before?.textures.size
        && [...next.textures].every(([id, texture]) => before.textures.get(id) === texture)
      if (!build || !isSameImages || made?.ir.world !== ir.world || !sameValue(made.ir.renderer, ir.renderer)) {
        if (build) former.push(build)
        const renderer = { ...ir.renderer, anisotropy: Math.min(ir.renderer.anisotropy, maxAnisotropy) }
        build = buildScene({ ...ir, world: ir.world, renderer }, next.textures, next.sky)
        made = { ir, images: next }
        sky = build.scene.background
        for (const material of build.materials.values()) liftFog(material)
        applyStimulusPolicy(build.scene, { ...DEFAULT_STIMULUS_SETTINGS, ...renderer }, maxAnisotropy)
      }
      for (const { id, material } of ir.world.primitives) {
        const mesh = build.meshes.get(id)!, own = build.materials.get(material)!
        mesh.visible = !hidden.has(id)
        mesh.material = cut.has(id) ? unseenOf(own.side) : own
      }
    },
    draw(renderer, camera, { position, flat }, bounds) {
      if (!build || !made) return
      const { renderer: settings, world: { environment } } = made.ir
      // A sky fills only a perspective view
      build.scene.background = flat ? new THREE.Color(environment.background) : sky
      // A flat view is always from outside
      const beyond = flat ? CLEAR : Math.max(0, distanceTo(bounds, position) - NEAR)
      fogLift.value = beyond
      fogShare.value = Math.max(0, 1 - beyond / CLEAR) ** 2
      renderer.shadowMap.enabled = settings.shadows
      renderer.autoClear = true
      if (settings.antialias) renderer.render(build.scene, camera)
      else {
        plain ??= makePlain()
        renderer.getDrawingBufferSize(size)
        plain.target.setSize(size.x, size.y)
        renderer.setRenderTarget(plain.target)
        renderer.render(build.scene, camera)
        renderer.setRenderTarget(null)
        renderer.render(plain.scene, camera)
      }
      renderer.autoClear = false
      renderer.shadowMap.enabled = false
      disposeFormer()
    },
    dispose() {
      disposeFormer()
      if (build) dispose(build)
      for (const material of unseen.values()) material.dispose()
      if (!plain) return
      plain.target.depthTexture?.dispose()
      plain.target.dispose()
      plain.material.dispose()
      for (const sheet of plain.scene.children) (sheet as THREE.Mesh).geometry.dispose()
    },
  }
}
