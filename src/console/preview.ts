// The preview of a maze for the lists of the control window: the animal's first picture, of a maze of v0.3 or of a world of
// an experiment file (design.ts).
import { PerspectiveCamera } from 'three'
import type { Light, WebGLRenderer } from 'three'
import { placeV0Camera } from '../compat/v0/index.ts'
import type { V0SceneConfig } from '../compat/v0/index.ts'
import {
  createAssetLoaders, createStimulusRenderer, DEFAULT_EYE_HEIGHT, DEFAULT_STIMULUS_SETTINGS, disposeContent, loadSceneContent
} from '../render/index.ts'
import { resolveAssetPath } from '../utils/resolveAssetPath.js'
import { standsAt } from './body.ts'
import { worldOf } from './design.ts'
import type { Design } from './design.ts'
import { disposeMaze, loadMaze } from './mazeScene.ts'
import type { RendererClass } from './mazeView.ts'
import { readSky } from './sky.ts'

/** A PNG data URL. One that lacks an image is not to be kept, for next time the image may be there */
export interface Preview { png: string, keep: boolean }

/** Draws it with a renderer of createV0Renderer() that goes on with others */
export async function previewMaze(maze: V0SceneConfig, renderer: WebGLRenderer, width: number, height: number): Promise<Preview> {
  const build = await loadMaze(maze, width / height)
  try {
    placeV0Camera(build.rig, await standsAt(maze), 0)
    renderer.setSize(width, height, false)
    renderer.render(build.scene, build.camera)
    return { png: pngOf(renderer), keep: !build.missing.length }
  } finally {
    disposeMaze(build)
  }
}

export interface DesignPreviewOptions {
  /** By default the one in which a session starts */
  world?: string
  /** That of the rig file, cm */
  eyeHeight?: number
  WebGLRenderer?: RendererClass
}

/** The same of a world of an experiment file, with the same renderer */
export async function previewDesign(
  design: Design, renderer: WebGLRenderer, width: number, height: number, { world, eyeHeight = DEFAULT_EYE_HEIGHT, WebGLRenderer }: DesignPreviewOptions = {}
): Promise<Preview> {
  const ir = worldOf(design, world), { shadows, antialias } = ir.renderer
  const content = await loadSceneContent(ir, { ...createAssetLoaders(), skybox: readSky }, image => resolveAssetPath(image, design.basePath))
  const { scene, projection: { fov, near, far }, start } = content
  // Whether edges are smoothed is settled when a renderer is made, and that of the previews smooths them
  const own = antialias ? null : createStimulusRenderer({
    canvas: document.createElement('canvas'), width, height, pixelRatio: 1, settings: { ...DEFAULT_STIMULUS_SETTINGS, antialias }, WebGLRenderer
  })
  const drawing = own ?? renderer, before = drawing.shadowMap.enabled
  try {
    const camera = new PerspectiveCamera(fov, width / height, near, far)
    camera.position.set(start.x, start.feetY + eyeHeight, start.z)
    camera.rotation.y = start.yaw
    drawing.shadowMap.enabled = shadows
    drawing.setSize(width, height, false)
    drawing.render(scene, camera)
    return { png: pngOf(drawing), keep: content.assets.every(({ loaded }) => loaded) }
  } finally {
    drawing.shadowMap.enabled = before
    scene.traverse(object => { (object as Light).shadow?.dispose() })
    disposeContent(content)
    own?.dispose()
    own?.forceContextLoss()
  }
}

function pngOf(renderer: WebGLRenderer): string {
  if (renderer.getContext().isContextLost()) throw new Error('The graphics card has dropped the picture') // it would be blank
  return renderer.domElement.toDataURL('image/png')
}
