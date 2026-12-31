// The worker of a rehearsal's walker (./walkerSide.ts). The page of the stimulus starts it, and only in a rehearsal:
//
//   new Worker(new URL('../../rehearsal/walkerWorker.ts', import.meta.url), { type: 'module' })
import type { ToWalker, WalkerInit } from './port.ts'
import { createWalkerSide } from './walkerSide.ts'

const scope = globalThis as unknown as { onmessage: ((event: MessageEvent<WalkerInit>) => void) | null }

scope.onmessage = ({ data: { port, ...options } }) => {
  const take = createWalkerSide(options, message => port.postMessage(message))
  port.onmessage = ({ data }: MessageEvent<ToWalker>) => take(data)
}
