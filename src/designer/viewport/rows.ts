// Rows of numbers that a shader reads as attributes: one row for every instance of an instanced geometry, or for
// every vertex of another. All of them are written anew when something has changed. The buffer on the GPU is
// larger than it has to be, and becomes twice as large when that is not enough.
import * as THREE from 'three'

export interface Rows {
  readonly count: number
  /** Starts over; the rows are what is added until end(). */
  begin(): void
  add(row: readonly number[]): void
  end(): void
}

/** `layout`: what a row holds, attribute after attribute, each with how many numbers it has. */
export function createRows(
  geometry: THREE.BufferGeometry | THREE.InstancedBufferGeometry,
  layout: ReadonlyArray<readonly [name: string, size: number]>,
): Rows {
  const stride = layout.reduce((sum, [, size]) => sum + size, 0), isInstanced = 'instanceCount' in geometry
  let data = new Float32Array(16 * stride)
  let count = 0
  let buffer: THREE.InterleavedBuffer
  function attach(): void {
    const Buffer = isInstanced ? THREE.InstancedInterleavedBuffer : THREE.InterleavedBuffer
    buffer = new Buffer(data, stride).setUsage(THREE.DynamicDrawUsage)
    let at = 0
    for (const [name, size] of layout) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, at))
      at += size
    }
  }
  function draw(): void {
    if (isInstanced) geometry.instanceCount = count
    else geometry.setDrawRange(0, count)
  }
  attach()
  draw()
  return {
    get count() { return count },
    begin() { count = 0 },
    add(row) {
      const at = count++ * stride
      if (at === data.length) {
        const larger = new Float32Array(2 * at)
        larger.set(data)
        data = larger
      }
      for (let i = 0; i < stride; i++) data[at + i] = row[i]!
    },
    end() {
      if (buffer.array !== data) {
        // The old one on the GPU goes with the attributes it belonged to
        geometry.dispose()
        attach()
      }
      buffer.clearUpdateRanges()
      if (count) buffer.addUpdateRange(0, count * stride)
      buffer.needsUpdate = true
      draw()
    },
  }
}
