// What the control window can be linked to, both at once and in virtual time: the backend of v0.3 (sessionBackend.ts), which is always
// there, and a rig runtime of v1 (runtimeStandIn.ts). `start()` and `gone()` are the main process, which tells the page of a runtime.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { vi } from 'vitest'
import type { RigFacts } from '../../../src/console/designStart.ts'
import type { RuntimeAccess } from '../../../src/console/runtimeLink.ts'
import { runtimeStandIn, TOKEN } from './runtimeStandIn.ts'
import { sessionBackend } from './sessionBackend.ts'

export const DESIGN = 'context-a-b-a.experiment.json'
export const FOLDER = 'D:\\data\\ses-20261225T090000_rig-sim'
/** The text of an experiment that is shipped */
export const shipped = (name: string): string => readFileSync(path.resolve(import.meta.dirname, `../../../public/experiments/${name}/${name}.experiment.json`), 'utf8')

export function bothStandIns() {
  const { backend, closeStimulusWindow } = sessionBackend(), Backend = globalThis.WebSocket
  const runtime = runtimeStandIn({ url: 'ws://127.0.0.1:51234' }), Runtime = globalThis.WebSocket
  vi.stubGlobal('WebSocket', function (url: string) { return url === runtime.url ? new Runtime(url) : new Backend(url) })

  const takers = new Set<(runtime: RuntimeAccess | null) => void>()
  let access: RuntimeAccess | null = null
  const main = {
    /** The text of the experiment, which the stimulus window was given and which is on the list; null if nobody has it */
    content: shipped('context-a-b-a') as string | null,
    /** What there is to say of the chosen rig file; null if none is chosen */
    rig: async (): Promise<RigFacts | null> => null,
    start(more: Partial<RuntimeAccess> = {}): void {
      access = { url: runtime.url, token: TOKEN, folder: FOLDER, ...more }
      for (const take of takers) take(access)
    },
    gone(): void {
      runtime.breakOff({ stop: true })
      access = null
      for (const take of takers) take(null)
    },
    takers
  }
  Object.assign((window as unknown as { electron: object }).electron, {
    onRuntime(take: (runtime: RuntimeAccess | null) => void) {
      takers.add(take)
      if (access) take(access)
      return () => { takers.delete(take) }
    },
    shownScene: async () => main.content === null ? null : { design: { content: main.content } },
    getRig: () => main.rig(),
    getLibrary: async () => ({ designs: [{ file: 'other.experiment.json', content: '{}' }, { file: DESIGN, content: main.content }] })
  })
  return { backend, runtime, main, closeStimulusWindow }
}
