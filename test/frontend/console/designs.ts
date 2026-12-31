// Experiment files for the tests of what the control window shows of them (src/console/design.ts): those that come with
// the app, and small ones made up of corridors.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { RGBAFormat } from 'three'
import type { DataTexture } from 'three'
import { vi } from 'vitest'
import type { Design } from '../../../src/console/design.ts'
import type { ExperimentFile, SceneNode, Task, World } from '../../../src/experiment/types.ts'
import { createAssetLoaders } from '../../../src/render/index.ts'
import { encodeHalfExr } from '../../../tools/assets/exr-to-half.mjs'
import { REPO_ROOT } from '../v0Reference/harness.ts'

const EXPERIMENTS = path.join(REPO_ROOT, 'public', 'experiments')
/** Those of public/experiments, by name */
export const shippedDesigns: readonly string[] = readdirSync(EXPERIMENTS, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => name)
export const shipped = (name: string): Design =>
  ({ content: readFileSync(path.join(EXPERIMENTS, name, `${name}.experiment.json`), 'utf8'), basePath: `experiments/${name}/` })
export const fileOf = ({ content }: Design): ExperimentFile => typeof content === 'string' ? JSON.parse(content) : content as ExperimentFile

const wall = (id: string, from: [number, number], to: [number, number], height = 8): SceneNode => ({ type: 'wall', id, from, to, height, material: 'wall' })
/** A corridor of 12 x 100 cm between walls, ahead of the start at 0, 0, with a zone at its end */
export const corridor = (more: Partial<World> = {}): World => ({
  fall: 'none',
  materials: { wall: { color: '#808080' }, ...more.materials },
  spawns: { start: { position: [0, 0, 0] } },
  zones: { goal: { position: [0, 4, -80], size: [12, 8, 10] } },
  ...more,
  objects: [
    { type: 'box', id: 'floor', size: [14, 1, 102], position: [0, -0.5, -45] },
    wall('left', [-6.5, 6], [-6.5, -96]), wall('right', [6.5, 6], [6.5, -96]), wall('near', [-7, 5.5], [7, 5.5]), wall('far', [-7, -95.5], [7, -95.5]),
    ...more.objects ?? []
  ]
})

/** One whose walls have an image */
export const papered = (image: string, more: Partial<World> = {}): World =>
  corridor({ textures: { paper: { image, period: [10, 10] } }, materials: { wall: { color: '#ff8000', texture: 'paper' } }, ...more })

/** The first world is that in which a session starts */
export const designOf = (worlds: Record<string, World>, task?: Task, more: Partial<ExperimentFile> = {}): Design => ({
  content: {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, worlds, initialWorld: Object.keys(worlds)[0]!, ...task && { task }, ...more
  } satisfies ExperimentFile,
  basePath: 'experiments/linear-track/'
})

const SKY = encodeHalfExr({ width: 4, height: 2, data: new Uint16Array(4 * 4 * 2).fill(0x3c00), format: RGBAFormat })
/**
 * What the browser does for the images of an experiment, as the loaders ask for it (src/render/loaders.ts): every sky has
 * 4 x 2 pixels and every other image 64 x 32, but for those in `gone`. Gives the addresses that were asked for
 */
export function serveImages(gone: readonly string[] = []): string[] {
  const asked: string[] = []
  vi.stubGlobal('ImageData', function (data: Uint8ClampedArray, width: number) { return { data, width, height: data.length / 4 / width } })
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (gone.some(name => url.endsWith(name))) return { status: 404, statusText: 'Not Found' }
    return { status: 200, statusText: '', arrayBuffer: async () => new Uint8Array(url.endsWith('.exr') ? SKY : [1, 2, 3]).buffer }
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 64, height: 32, close() {} }))
  // Node's own takes its time in another thread, which virtual time does not wait for
  vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(32) } })
  // Of a worker (src/console/skyReader.ts) what it does, in this thread. Whether it does it there is seen in Electron
  vi.stubGlobal('Worker', class {
    onmessage: (event: { data: object }) => void = () => {}
    postMessage(url: string) {
      createAssetLoaders().skybox(url).then((sky) => {
        const { image: { data, width, height }, type, format, colorSpace } = sky as DataTexture
        this.onmessage({ data: { data, width, height, type, format, colorSpace } })
      }, (error: Error) => this.onmessage({ data: { error: error.message } }))
    }
    terminate() {}
  })
  return asked
}
