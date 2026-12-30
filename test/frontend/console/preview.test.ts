// The preview of a maze for the lists (src/console/preview.ts), on a stand-in for the renderer. That it is the stimulus
// window's picture is checked in Electron (test/render).
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { previewDesign, previewMaze } from '../../../src/console/preview.ts'
import { fakeRendererClass } from '../render/fakeRenderer.ts'
import { NodeImage } from '../v0Reference/harness.ts'
import { designOf, papered, serveImages } from './designs.ts'

beforeEach(() => { vi.stubGlobal('document', { createElementNS: () => new NodeImage() }) })
afterEach(() => { vi.unstubAllGlobals() })

/** A floor with an image of Hallway02 */
const room = (image: string): V0SceneConfig => ({
  _basePath: '/mazes/Hallway02/',
  objects: [{ geometry: { type: 'box', width: 20, height: 1, depth: 20 }, position: { y: -0.5 }, material: { map: `assets/${image}.jpg` }, physics: { enabled: true } }]
})

/** The renderer of the previews, with a context that is lost or not, and what is freed while it draws one */
function renderer(isContextLost = false) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass(), drawn: Array<{ eye: number[], aspect: number, freed: () => number, scene: THREE.Object3D, shadows: boolean }> = []
  const domElement = { width: 0, height: 0, toDataURL: (type: string) => `data:${type};base64,AAAA` }
  const made = Object.assign(new FakeWebGLRenderer({ canvas: domElement as never }), { domElement, getContext: () => ({ isContextLost: () => isContextLost }) })
  instances[0]!.onRender = (scene, camera) => {
    let freed = 0
    scene.traverse((object) => { if (object instanceof THREE.Mesh) object.material.addEventListener('dispose', () => freed++) })
    const eye = camera.getWorldPosition(new THREE.Vector3()).toArray(), shadows = instances[0]!.shadowMap.enabled
    drawn.push({ eye, aspect: (camera as THREE.PerspectiveCamera).aspect, freed: () => freed, scene, shadows })
  }
  return { made: made as unknown as THREE.WebGLRenderer, drawn, domElement }
}

it("is the animal's first picture, and leaves nothing of the maze on the graphics card", async () => {
  const { made, drawn, domElement } = renderer()
  expect(await previewMaze(room('Chess_Pattern'), made, 640, 360)).toEqual({ png: 'data:image/png;base64,AAAA', keep: true })
  // The ball that is its body sinks a little into the floor
  expect(drawn).toMatchObject([{ eye: [0, expect.closeTo(3.2 + 0.48493, 4), 0], aspect: 16 / 9 }])
  expect([domElement.width, domElement.height, drawn[0]!.freed()]).toEqual([640, 360, 1])
})

it('is not to be kept if an image is missing, nor taken for one if the graphics card has dropped it', async () => {
  expect(await previewMaze(room('gone'), renderer().made, 640, 360)).toMatchObject({ keep: false })
  const lost = renderer(true)
  await expect(previewMaze(room('Chess_Pattern'), lost.made, 640, 360)).rejects.toThrow('The graphics card has dropped the picture')
  expect(lost.drawn[0]!.freed()).toBe(1)
})

describe('of an experiment file', () => {
  const design = designOf({ day: papered('day.png'), dusk: papered('dusk.png', { spawns: { start: { position: [2, 1, -20], heading: 90 } } }) }, undefined, { renderer: { shadows: true } })

  it("is the animal's first picture in one of its worlds, with what that needs and no more", async () => {
    const asked = serveImages(), { made, drawn, domElement } = renderer()
    made.shadowMap.enabled = false
    expect(await previewDesign(design, made, 640, 360)).toEqual({ png: 'data:image/png;base64,AAAA', keep: true })
    expect(drawn).toMatchObject([{ eye: [0, 3.7, 0], aspect: 16 / 9, scene: { name: 'day' }, shadows: true }])
    expect([asked, domElement.width, drawn[0]!.freed() > 0]).toEqual([['/experiments/linear-track/day.png'], 640, true])
    // The next maze is drawn with the renderer as it was
    expect(made.shadowMap.enabled).toBe(false)
    await previewDesign(design, made, 640, 360, { world: 'dusk', eyeHeight: 5 })
    expect(drawn[1]).toMatchObject({ eye: [2, 6, -20], scene: { name: 'dusk' } })
  })

  it('is not to be kept if an image is missing, and says why there is none of a file with an error', async () => {
    serveImages(['day.png'])
    expect(await previewDesign(design, renderer().made, 640, 360)).toMatchObject({ keep: false })
    await expect(previewDesign({ content: '{}', basePath: '' }, renderer().made, 640, 360)).rejects.toThrow(/^the experiment has /)
  })

  it('has edges that are not smoothed if the file says so, which takes a renderer of its own', async () => {
    serveImages()
    const { made, drawn } = renderer(), { FakeWebGLRenderer, instances } = fakeRendererClass()
    const canvas = { width: 0, height: 0, toDataURL: () => 'data:own' } as unknown as HTMLCanvasElement
    vi.stubGlobal('document', { createElement: () => canvas })
    class Own extends FakeWebGLRenderer { override domElement = canvas }
    const rough = { ...design, content: { ...design.content as object, renderer: { antialias: false } } }
    expect(await previewDesign(rough, made, 640, 360, { WebGLRenderer: Own })).toEqual({ png: 'data:own', keep: true })
    expect([drawn.length, instances.length, instances[0]!.parameters.antialias, instances[0]!.contextLost, instances[0]!.callsOf('dispose').length]).toEqual([0, 1, false, true, 1])
  })
})
