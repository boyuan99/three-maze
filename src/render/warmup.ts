// Warm-up before ready (ADR-0003 1b; plan item REN-8): nothing may be compiled or uploaded to the GPU
// after the render host reports ready, because a first-use shader compile freezes rendering for
// hundreds of milliseconds (ADR-0003 Evidence 3). For each scene (every world of a session, and the
// colour that a transition between two lays over them, ./cover.ts):
//
// 1. initTexture for every texture the scene uses (material slots, background, environment): the
//    uploads happen now (node_modules/three/src/renderers/WebGLRenderer.js:2794).
// 2. await compileAsync(scene, camera): the program of every material, hidden meshes included,
//    because compile() collects materials with scene.traverse; lights only from visible objects
//    (traverseVisible), so lights must not be toggled during a session (WebGLRenderer.js:936-1000,
//    :1032). It runs under a timeout, so a GPU that never finishes gives an error instead of a hang.
// 3. One frame into a 1 x 1 scissored viewport of the real canvas, with every cue visible and frustum
//    culling off: geometry buffers are uploaded, the background's cube map is built, and any program
//    a draw still needs is compiled. Not into a 1 x 1 render target, which in r169 compiles other
//    program variants than the canvas uses (docs-site design/scene-switching.md:255-289).
//
// Then every scene with a sky is drawn once more, right after one with another sky. three has one material for
// all skies and makes its program for the lights and the fog of the scene, although it uses neither; but it
// looks for the program only when the sky is another one than in the frame before
// (node_modules/three/src/renderers/webgl/WebGLBackground.js). So of two worlds that share a sky, but not their
// lights, the second has none yet, and a change to it from a world with another sky would compile it.
//
// The counts read afterwards (renderer.info.programs.length, memory.textures and geometries) are the
// ready report's; the host then compares programs and textures every frame (./RenderHost.ts).
import * as THREE from 'three'
import { sceneTextures } from './content.ts'
import type { RendererCounts as FrameLogCounts } from './frameLog.ts'
import { withTimeout } from './loaders.ts'

/**
 * How long compiling one scene's programs may take. It bounds a compile that never finishes, so that
 * the scene window shows an error instead of a black hang. The whole warm-up of a shipped maze took
 * 39 to 208 ms on the development PC's GPU and 18 to 337 ms with SwiftShader (test/render smoke,
 * warmupMs, 2026-10-26).
 */
export const DEFAULT_COMPILE_TIMEOUT_MS = 60_000

export interface WarmupTarget {
  scene: THREE.Scene
  camera: THREE.Camera
  /** Objects a session may show or hide: drawn visible in the warm-up frame */
  cues?: readonly THREE.Object3D[]
}

/** The programs and textures the frame log compares after ready (./frameLog.ts), and the geometries */
export interface RendererCounts extends FrameLogCounts {
  /** renderer.info.memory.geometries */
  geometries: number
}

export interface WarmupResult extends RendererCounts {
  /** Scenes warmed up */
  scenes: number
  /** Textures given to initTexture */
  texturesInitialised: number
  /** From the first initTexture to the end of the last warm-up frame, ms */
  ms: number
}

export interface WarmupOptions {
  /** Per scene, ms (default DEFAULT_COMPILE_TIMEOUT_MS) */
  compileTimeoutMs?: number
  /** Called when a scene is compiled, before it is drawn: throws if the warm-up is no longer wanted */
  check?(): void
}

/** The renderer's counts of programs, textures and geometries on the GPU */
export function rendererCounts(renderer: THREE.WebGLRenderer): RendererCounts {
  return {
    programs: renderer.info.programs?.length ?? 0,
    textures: renderer.info.memory.textures,
    geometries: renderer.info.memory.geometries
  }
}

const skyOf = ({ scene: { background } }: WarmupTarget) =>
  ((background as THREE.Texture | null)?.isTexture ? background : null)

/** Warms up every scene in turn (steps 1-3 above), then their skies, and returns the counts after the last */
export async function warmUpScenes(renderer: THREE.WebGLRenderer, targets: readonly WarmupTarget[], options: WarmupOptions = {}): Promise<WarmupResult> {
  const timeoutMs = options.compileTimeoutMs ?? DEFAULT_COMPILE_TIMEOUT_MS
  const t0 = performance.now()
  let texturesInitialised = 0
  for (const target of targets) {
    for (const texture of sceneTextures(target.scene)) {
      renderer.initTexture(texture)
      texturesInitialised++
    }
    await withTimeout(() => renderer.compileAsync(target.scene, target.camera), timeoutMs, 'shader compile')
    options.check?.()
    warmupFrame(renderer, target)
  }
  for (const target of targets) {
    const other = skyOf(target) && targets.find(one => skyOf(one) && skyOf(one) !== skyOf(target))
    if (!other) continue
    warmupFrame(renderer, other)
    warmupFrame(renderer, target)
  }
  return { ...rendererCounts(renderer), scenes: targets.length, texturesInitialised, ms: performance.now() - t0 }
}

/** One frame into a 1 x 1 scissored viewport of the canvas, every cue visible, no frustum culling */
function warmupFrame(renderer: THREE.WebGLRenderer, target: WarmupTarget): void {
  const hidden = (target.cues ?? []).filter(object => !object.visible)
  const culled: THREE.Object3D[] = []
  target.scene.traverse(object => {
    if (object.frustumCulled) culled.push(object)
  })
  const viewport = renderer.getViewport(new THREE.Vector4())
  const scissor = renderer.getScissor(new THREE.Vector4())
  const scissorTest = renderer.getScissorTest()
  try {
    for (const object of hidden) object.visible = true
    for (const object of culled) object.frustumCulled = false
    renderer.setViewport(0, 0, 1, 1)
    renderer.setScissor(0, 0, 1, 1)
    renderer.setScissorTest(true)
    renderer.render(target.scene, target.camera)
  } finally {
    renderer.setViewport(viewport)
    renderer.setScissor(scissor)
    renderer.setScissorTest(scissorTest)
    for (const object of hidden) object.visible = false
    for (const object of culled) object.frustumCulled = true
  }
}
