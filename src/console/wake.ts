// A timer that comes in time also while nobody sees the window. Chromium wakes the timers of a page that has been hidden or minimised for
// five minutes once a minute only, and an alarm that hangs on one of them could come a minute late. The timers of a worker go on as before.
//
//   const end = wakeIn(1000, look)     // calls look() once, in a second; end() takes it back
//
// The timer of the page runs beside that of the worker, and whichever comes first counts. So without a worker, as in the tests or where it
// cannot be loaded, it is setTimeout().

const waiting = new Map<number, () => void>()
let worker: Worker | null | undefined, last = 0
function startWorker(): Worker | null {
  try {
    const started = new Worker(new URL('./wakeWorker.ts', import.meta.url), { type: 'module' })
    started.onmessage = ({ data: id }: MessageEvent<number>) => waiting.get(id)?.()
    return started
  } catch { return null }
}

export function wakeIn(ms: number, call: () => void): () => void {
  if (worker === undefined) worker = startWorker()
  const id = ++last
  const own = setTimeout(() => waiting.get(id)?.(), ms)
  const end = () => {
    clearTimeout(own)
    waiting.delete(id)
  }
  waiting.set(id, () => {
    end()
    call()
  })
  worker?.postMessage({ id, ms })
  return end
}
