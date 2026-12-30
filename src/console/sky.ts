// The image of a sky for a picture in the control window. It takes up to a second to decode a large one, and the page in
// which it is to be seen belongs to the operator of a session, who may have to hold the animal just then. So another
// thread does it (skyReader.ts).
//
//   const texture = await readSky('/experiments/day-to-night/assets/dusk.exr')      // a new one each time
import type { DataTexture } from 'three'
import type { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'
import { exrTexture } from '../render/index.ts'

export function readSky(url: string): Promise<DataTexture> {
  const worker = new Worker(new URL('./skyReader.ts', import.meta.url), { type: 'module' })
  return new Promise<DataTexture>((resolve, reject) => {
    // Set up as by the loader that has read it there
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(exrTexture({ parse: () => data } as unknown as EXRLoader, data.data.buffer))
    worker.onerror = () => reject(new Error(`sky ${url} could not be loaded`))
    worker.postMessage(url)
  }).finally(() => worker.terminate())
}
