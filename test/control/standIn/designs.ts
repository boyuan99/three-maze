// The experiments of v1 on the pretended PC, those that are shipped, and what the main process does with one that runs
// (electron/designs.cjs, electron/v1Session.cjs): it starts a rig runtime (runtime.ts), tells the page of it, opens the window of the
// stimulus, and clears all away when the session is over.
import { needsOwnSeed } from '../../../src/compiler/trials.ts'
import type { GivenScene, LibraryDesign, RuntimeAccess, ShownScene, Subject } from '../../../src/electron.d.ts'
import { createRuntime, RUNTIME_TOKEN, RUNTIME_URL } from './runtime.ts'
import type { Heard, Runtime } from './runtime.ts'
import { prepare } from './sessionV1.ts'
import type { OptionsV1 } from './sessionV1.ts'

const ENDING = '.experiment.json'
/** Told of each session that is to have one of its own */
const SEED = 23100871
/** Which experiments of public/experiments there are, by their names; asked for from the server of this page */
export const loadDesigns = (names: readonly string[]): Promise<LibraryDesign[]> => Promise.all(names.map(async (name): Promise<LibraryDesign> => {
  const basePath = `experiments/${name}/`, content = await fetch(`/${basePath}${name}${ENDING}`).then(answer => answer.text()), { ir } = await prepare(content)
  return {
    file: `${name}${ENDING}`, path: `C:\\three-maze\\public\\experiments\\${name}\\${name}${ENDING}`, isShipped: true, name: ir!.title ?? name, about: /^[^.!?]+[.!?]?/.exec(ir!.description ?? '')?.[0] ?? '',
    worlds: Object.keys(JSON.parse(content).worlds), initialWorld: ir!.initialWorld, hash: `hash of ${name}`, look: `look of ${name}`, content, basePath, problem: '',
  }
}))

interface Window { shown: ShownScene | null, size: { width: number, height: number } }

/** `designs`: those that there are; `window`: whose stimulus is shown; `onShown`: it opens or closes, for a session or a rehearsal; `onRuns`: a session runs with this animal */
export function createDesigns(designs: () => readonly LibraryDesign[], window: Window, onShown: (is: boolean, isRehearsal: boolean) => void, onRuns: (whose: { subject: Subject | null }) => void) {
  const takers = new Set<(runtime: RuntimeAccess | null) => void>()
  let ready: Promise<void> = Promise.resolve(), told: RuntimeAccess | null = null, started: ((answer: { isOpen: boolean, why: string }) => void) | null = null, id = '', subject: Subject | null = null, design: LibraryDesign | null = null, rehearsal = false
  const tell = (next: RuntimeAccess | null): void => {
    told = next
    for (const take of takers) take(told)
  }
  const show = (shown: ShownScene | null): void => {
    window.shown = shown
    onShown(shown !== null, rehearsal)
  }
  function hear(what: Heard): void {
    const { session } = runtime
    if (what === 'listens') tell({ url: RUNTIME_URL, token: RUNTIME_TOKEN, sessionId: session!.session, experiment: design!.file.slice(0, -ENDING.length), folder: `${session!.faults.noPlace ? 'C:\\three-maze\\data' : 'E:\\data'}\\${rehearsal ? 'rehearsals\\' : ''}${session!.session}`, animal: subject?.id ?? null })
    else if (what === 'opens') {
      const { path, name, worlds, hash, content, basePath } = design!, drawn = needsOwnSeed(JSON.parse(content!).task?.trials) && { seed: SEED }
      show({ id, experimentFile: design!.file, rehearsal, config: null, basePath: null, design: { path, name, worlds, hash, content, basePath, eyeHeight: 3.7, ...drawn }, size: window.size })
    } else if (what === 'runs') {
      onRuns({ subject })
      started?.({ isOpen: true, why: '' })
      started = null
    } else {
      const why = session!.states.at(-1)!.reason ?? 'the session was ended before it began'
      started?.({ isOpen: false, why: `${why[0]!.toUpperCase()}${why.slice(1)}.` })
      started = null
      // The window goes a moment later, and the runtime with it
      setTimeout(() => {
        if (window.shown) show(null)
        if (what === 'over') runtime.stop()
        if (told) tell(null)
      }, 260)
    }
  }
  const runtime: Runtime = createRuntime(hear)
  return {
    runtime,
    /** What the next session has besides, such as its faults */
    next: {} as Partial<OptionsV1>,
    isOn: () => told !== null || started !== null,
    isOf: (file: string) => design?.file === file && (told !== null || started !== null),
    onRuntime(take: (runtime: RuntimeAccess | null) => void) {
      takers.add(take)
      if (told) take(told)
      return () => { takers.delete(take) }
    },
    /** Resolves once the session runs, or with what has kept it from running */
    async start(own: string, { design: path, subject: its = null, rehearsal: isRehearsal = false, settings }: GivenScene, askedAt: number): Promise<{ isOpen: boolean, why: string }> {
      design = designs().find(one => one.path === path) ?? null
      if (!design) return { isOpen: false, why: `There is no file ${path}.` }
      ;[id, subject, rehearsal] = [own, its, isRehearsal]
      const answer = new Promise<{ isOpen: boolean, why: string }>((resolve) => { started = resolve }), options = this.next
      this.next = {}
      ready = runtime.begin({ name: design.file.slice(0, -ENDING.length), content: design.content!, askedAt, rehearsal, ...settings && { settings }, ...options })
      await ready
      return answer
    },
    /** Once its session can be played: the worlds are built in real time */
    isReady: () => ready,
    /** For the launcher's own reasons: 'the stimulus window was closed'. One that does not run yet is not complete */
    end: (why: string, how: 'complete' | 'aborted' = runtime.session?.states.some(({ state }) => state === 'running') ? 'complete' : 'aborted') => runtime.end(why, how),
  }
}
export type Designs = ReturnType<typeof createDesigns>
