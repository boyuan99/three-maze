// Reads EXR files in tests with three's loader, the one the experiment uses.
import { DataUtils } from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'

/** The picture of a file: RGBA half floats, rows from the bottom; `at` counts rows from the top. */
export function decode(file: Uint8Array) {
  const image = new EXRLoader().parse(file.slice().buffer) as unknown as { width: number, height: number, data: Uint16Array }
  const at = (x: number, y: number) => [0, 1, 2].map(c => DataUtils.fromHalfFloat(image.data[4 * ((image.height - 1 - y) * image.width + x) + c]!))
  return { ...image, at }
}
