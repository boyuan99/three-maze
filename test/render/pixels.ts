// The pixels of the pictures that are compared in Electron (liveViewPage.ts, designViewPage.ts).
import * as THREE from 'three'

/** Of the pixels, %: those that differ at all, and those that are not black; and the most that one differs, of 255 */
export interface Comparison { differing: number, most: number, lit: number }

export const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function pixelsOf({ width, height }: HTMLCanvasElement, gl: WebGLRenderingContext | WebGL2RenderingContext): Uint8Array {
  const pixels = new Uint8Array(4 * width * height)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  return pixels
}

export function compare(a: Uint8Array, b: Uint8Array): Comparison {
  if (a.length !== b.length) throw new Error(`a picture of ${a.length / 4} pixels is compared with one of ${b.length / 4}`)
  let differing = 0, most = 0, lit = 0
  for (let i = 0; i < a.length; i += 4) {
    const off = Math.max(...[0, 1, 2].map(c => Math.abs(a[i + c]! - b[i + c]!)))
    if (off) differing++
    if (off > most) most = off
    if (a[i]! + a[i + 1]! + a[i + 2]! > 24) lit++
  }
  const share = (count: number) => 400 * count / a.length
  return { differing: share(differing), most, lit: share(lit) }
}

/** A renderer whose pixels are read after each picture, also after one that is only a colour */
export function readRenderer(onPicture: (pixels: Uint8Array, renderer: THREE.WebGLRenderer) => void) {
  return class extends THREE.WebGLRenderer {
    constructor(parameters: THREE.WebGLRendererParameters) {
      super(parameters)
      let isDrawing = false
      // three.js also draws the light of the sky with it, into textures
      const read = () => { if (!isDrawing && !this.getRenderTarget()) onPicture(pixelsOf(this.domElement, this.getContext()), this) }
      const { render, clear } = this
      this.render = (scene, camera) => {
        const wasDrawing = isDrawing
        isDrawing = true
        render.call(this, scene, camera)
        isDrawing = wasDrawing
        read()
      }
      this.clear = (...what) => {
        clear.call(this, ...what)
        read()
      }
    }
  }
}
