// The worker of sky.ts. It is sent the address of an image, and sends back what three.js has read in it, or { error }.
import type { DataTexture } from 'three'
import { createAssetLoaders } from '../render/loaders.ts'

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<string>) => void) | null
  postMessage(message: object, transfer?: Transferable[]): void
}

scope.onmessage = async ({ data: url }) => {
  try {
    const { image: { data, width, height }, type, format, colorSpace } = await createAssetLoaders().skybox(url) as DataTexture
    scope.postMessage({ data, width, height, type, format, colorSpace }, [data!.buffer as ArrayBuffer])
  } catch (error) {
    scope.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
