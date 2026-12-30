// What a person has chosen, opened, written or seen in the control window, for all of its pages: it stays when one goes from page
// to page. What the program knows (the session, the experiments, the screens) is not here but in the stores.
//
// It is one reactive object, which every component gets with useControl().view and sets directly. Each part names who draws it.
// The order of the list and the choice of the modules are kept for this computer.
import { reactive, watch } from 'vue'
import { freshModules } from '../console/modules.ts'
import type { ModuleId } from '../console/modules.ts'
import type { Outcome } from './steps.ts'

export type PageId = 'experiments' | 'serial'
/** The lists of the lower part, whose titles are the switch between them */
export type ListId = 'console' | 'outcomes' | 'trials' | 'events' | 'experiments' | 'sessions' | 'problems'

export interface View {
  // ---- the window ----
  page: PageId
  /** This window has the keyboard; else it is the stimulus that has it, or another program */
  hasKeyboard: boolean
  /** A maze that is looked at over the whole page, by its id in the library, or a world of an experiment of v1, by the id of that */
  look: ({ maze: string } | { entry: string, world: string }) & { from: 'outside' | 'start' } | null
  /** Which list the lower part shows. One that there is not now falls back to the first */
  lower: ListId

  // ---- the session, on both pages ----
  /** Whether to end it is asked, and from where: 'window' was the X, and then the window closes, too */
  asking: '' | 'button' | 'window'
  /** It is being ended since then; the figures stand meanwhile */
  closing: { since: number, closesWindow: boolean } | null
  /** Warnings that somebody has seen, and how bad they were then: worse, they are large again */
  known: Record<string, number>
  /** What came of the last steps, by their data-key, the newest last. Each goes by itself (steps.ts) */
  outcomes: Record<string, Outcome>
  /** What stands in the field of the note; null after it was kept */
  note: string | null
  /** How much a press on the water gives, in v1; null for as much as the experiment does */
  amount: { ms: number } | { ul: number } | null
  /** Somebody has shut off the water by hand, when; and the valve may be open, also after the end of its session, or since a flush of its line. Both
   *  are read here and set by useControl().answer() */
  waterShutAt: number | null
  valveOpen: boolean | 'flush'
  /** A start was cancelled then; and how often one has failed for the same reason */
  cancelledAt: number | null
  tries: { error: string, at: number, count: number } | null

  // ---- the page of the experiments at rest ----
  /** What is chosen in the list, which comes next while a session runs. It is set by useControl().choose() */
  chosen: { kind: 'experiment' | 'maze' | 'example', id: string }
  query: string
  sort: { by: 'name' | 'maze' | 'about' | 'rehearsed' | 'last' | 'animal' | 'trials', down: boolean }
  /** The groups at the end of the list that are open */
  open: string[]
  picture: 'view' | 'above'
  /** The world of an experiment of v1 that the picture shows; null for that in which it starts */
  world: { entry: string, name: string } | null
  /** Settings with which an entry starts otherwise than its file says, by its id */
  startWith: Record<string, Record<string, number>>
  /** A file that could not be imported, or an experiment of the scene designer that could not be added, and why */
  trouble: { file: string, why: string, isDesign?: boolean } | null

  // ---- the session on the page of the experiments ----
  /** A trial that is picked, how many had ended then, for it is let go when the next one ends, and one that is pointed at */
  picked: number | null
  pickedAt: number
  pointed: number | null
  eventsAs: 'short' | 'all'
  trialsAs: 'times' | 'paths' | 'outcomes'
  /** In v1: how the trials have ended, by block or by world, where the experiment has both */
  outcomesBy: 'block' | 'world'
  /** Which of the events and Health is seen, where they share a place */
  third: 'events' | 'health'
  /** The modules that are shown */
  modules: ModuleId[]
  /** A setting that is being typed; one that was left without Enter */
  typing: { name: string, text: string, reason?: string } | null
  left: { name: string, text: string, reason?: string } | null
}

const STORE = 'three-maze-control'
/** Kept from one start to the next. The water is among them: a page that is loaded again must not forget it */
const KEPT = ['sort', 'modules', 'waterShutAt', 'valveOpen'] as const
const SORTS: ReadonlyArray<View['sort']['by']> = ['name', 'maze', 'about', 'rehearsed', 'last', 'animal', 'trials']

const fresh = (): View => ({
  page: 'experiments', hasKeyboard: true, look: null, lower: 'experiments',
  asking: '', closing: null, known: {}, outcomes: {}, note: null, amount: null, waterShutAt: null, valveOpen: false, cancelledAt: null, tries: null,
  chosen: { kind: 'experiment', id: '' }, query: '', sort: { by: 'last', down: true }, open: [], picture: 'view', world: null, startWith: {}, trouble: null,
  picked: null, pickedAt: 0, pointed: null, eventsAs: 'short', trialsAs: 'times', outcomesBy: 'block', third: 'events', modules: freshModules(), typing: null, left: null,
})

/** Whatever stands there: another version may have written it */
function readKept(): Partial<View> {
  try {
    const { sort, modules, waterShutAt, valveOpen } = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Record<keyof View, unknown>>, { by, down } = (sort ?? {}) as Partial<View['sort']>
    return { ...by && SORTS.includes(by) && { sort: { by, down: down === true } }, modules: freshModules(modules), waterShutAt: typeof waterShutAt === 'number' ? waterShutAt : null, valveOpen: valveOpen === 'flush' ? valveOpen : valveOpen === true }
  } catch {
    return {} // nothing is kept here, or it cannot be read
  }
}

/** With what was kept the last time; ends with the scope that makes it */
export function createView(): View {
  const view = reactive<View>({ ...fresh(), ...readKept() })
  watch(() => JSON.stringify(Object.fromEntries(KEPT.map(key => [key, view[key]]))), (text) => {
    try {
      localStorage.setItem(STORE, text)
    } catch { /* not kept */ }
  }, { flush: 'sync' })
  return view
}
/** For a session that begins: nothing of the one before is left on the page */
export function clearForStart(view: View): void {
  Object.assign(view, {
    page: 'experiments', lower: 'console', look: null, asking: '', closing: null, known: {}, outcomes: {}, note: null, amount: null, cancelledAt: null, query: '',
    picked: null, pointed: null, third: 'events', typing: null, left: null,
  } satisfies Partial<View>)
}
