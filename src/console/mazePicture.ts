// A maze of v0.3 for the live view and a look round (mazeView.ts), loaded and drawn as the stimulus window does it, with
// all quirks of v0.3 (mazeScene.ts).
import { Box3 } from 'three'
import { createV0Renderer, placeV0Camera } from '../compat/v0/index.ts'
import type { V0SceneConfig } from '../compat/v0/index.ts'
import { loadMaze, missingWords } from './mazeScene.ts'
import type { MazeScene } from './mazeScene.ts'
import type { Picture, RendererClass } from './mazeView.ts'

/** `aspect`: the width of the stimulus window by its height */
export function createMazePicture(config: V0SceneConfig, aspect: number, WebGLRenderer?: RendererClass): Picture {
  let maze!: MazeScene
  let renderer: ReturnType<typeof createV0Renderer> | null = null

  return {
    async load() { maze = await loadMaze(config, aspect) },
    start(canvas, width, height) {
      renderer = createV0Renderer({ canvas, width, height, updateStyle: false, WebGLRenderer })
      // Nothing but the eye moves in a maze of v0.3, so its shadows are drawn once
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = true
      return renderer.compileAsync(maze.scene, maze.camera)
    },
    expect() {},
    turnTo() {},
    isThere: true,
    get missing() { return missingWords(maze) },
    darken() {},
    show({ heading, ...body }) {
      placeV0Camera(maze.rig, body, heading)
      renderer!.render(maze.scene, maze.camera)
    },
    isChanging: false,
    eyeAt({ heading, ...body }, tilt, shape) {
      const { rig, camera } = maze
      placeV0Camera(rig, body, heading)
      rig.pitch.rotation.x = tilt
      camera.aspect = shape
      camera.updateProjectionMatrix()
      return camera
    },
    draw(camera) { renderer!.render(maze.scene, camera) },
    boxes: () => maze.meshes.map(({ mesh }) => new Box3().setFromObject(mesh)),
    setSize(width, height) { renderer!.setSize(width, height, false) },
    renew() { renderer!.shadowMap.needsUpdate = true },
    free() {
      renderer?.dispose()
      renderer?.forceContextLoss() // and with the context all that the graphics card holds
    }
  }
}
