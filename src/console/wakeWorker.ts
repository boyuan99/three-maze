// The worker of wake.ts: gives each number back after its time.
interface WorkerScope {
  onmessage: ((event: MessageEvent<{ id: number, ms: number }>) => void) | null
  postMessage(id: number): void
}
const scope = globalThis as unknown as WorkerScope
scope.onmessage = ({ data: { id, ms } }) => { setTimeout(() => scope.postMessage(id), ms) }
