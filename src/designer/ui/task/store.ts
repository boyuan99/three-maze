// What the parts of the Task workspace share: the list, the plate and the data sheet are siblings on the
// page, and all three speak of the same picked thing and the same drawing. There is one store for the
// designer on the page; it lives on while another workspace is open, so that the states stand where one
// left them.
//
// States can be selected like everything else (Ref 'state:run', in the document's selection, so undo
// brings them back). A transition, a timer, a variable have no reference of that kind: the store keeps
// which one is picked. Only one of the two holds at a time.
import { computed, effectScope, markRaw, shallowRef, watch } from 'vue'
import type { ExperimentFile, Id, Task } from '../../../experiment/types.ts'
import { enumerated } from '../../../experiment/words.ts'
import { idsOf, ref as refTo } from '../../core/refs.ts'
import { drawTask } from '../../task/drawing.ts'
import type { Crossing, TaskDrawing } from '../../task/drawing.ts'
import { namesOf } from '../../task/edit.ts'
import { ALWAYS, allFlows, flowAt, isButtonAt, isTransitionAt, placeKey, sourceOf, switchOf, usesOf } from '../../task/parts.ts'
import type { Flow, ListAt, PartKind, Tasked, TransitionAt } from '../../task/parts.ts'
import { conditionPhrase, readRules, unseenText } from '../../task/rules.ts'
import type { FoundRule } from '../../task/rules.ts'
import { situationsOf, worldsNamed, worldsOf } from '../../task/situation.ts'
import { arrivalWords, conditionWords, flowSentence, flowTitle, listed, say, textOf, whenWords } from '../../task/words.ts'
import type { Phrase } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import type { DesignerUi } from '../context.ts'
import { pageStorage } from '../storage.ts'
import { expectedLength } from './length.ts'
import { measure } from './measure.ts'
import { keepRehearsed } from './rehearser.ts'

/** What the data sheet shows. */
export type Pick =
  | { kind: 'state', id: Id }
  | { kind: 'transition', at: TransitionAt }
  | { kind: 'event', event: string }
  | { kind: 'timer' | 'variable' | 'button' | 'guard' | 'block' | 'factor' | 'parameter', id: Id }
  | { kind: 'trials' }

/** One text for a picked thing: 'timer:iti', 'transition:run/enter:goal/0'. */
export function pickKey(pick: Pick | null): string {
  if (!pick) return ''
  if (pick.kind === 'transition') return `transition:${placeKey(pick.at)}`
  if (pick.kind === 'event') return `event:${pick.event}`
  return pick.kind === 'trials' ? 'trials' : `${pick.kind}:${pick.id}`
}

/** The thing on whose data sheet a list of actions stands. */
export const pickAt = (at: ListAt): Pick => isButtonAt(at) ? { kind: 'button', id: at.button }
  : isTransitionAt(at) ? { kind: 'transition', at } : { kind: 'state', id: at.state }

/** What a place where actions are written is called: 'run to judge', 'iti, on entry', 'probes, when pressed'. */
export const placeTitle = (task: Task, at: ListAt): string => isButtonAt(at) ? `${at.button}, when pressed`
  : isTransitionAt(at) ? flowTitle(flowAt(task, at)!) : `${at.state}, on ${at.list}`

/** Whether what was picked is still there. */
export function pickExists(file: ExperimentFile, pick: Pick): boolean {
  if (!file.task) return false
  switch (pick.kind) {
    case 'trials': return true
    case 'transition': return flowAt(file.task, pick.at) !== null
    case 'event': return allFlows(file.task).some(flow => flow.at.event === pick.event)
    default: return namesOf(file, pick.kind).includes(pick.id)
  }
}

/** What uses a thing: transitions, by placeKey(), and actions of states, by actionKey(). */
interface Marked {
  flows: ReadonlySet<string>
  actions: ReadonlySet<string>
}
const NOTHING: Marked = { flows: new Set(), actions: new Set() }
/** One text for an action: 'iti/entry 2'. */
export const actionKey = (at: ListAt, index: number): string => `${placeKey(at)} ${index}`

/** Where states stand in the drawing, px. */
type Places = ReadonlyMap<Id, [number, number]>

const KEPT = 'three-maze-designer-task-1'
/**
 * cm/s. Head-fixed mice average 12 in an open field (Chen et al. 2018, doi:10.7554/eLife.34789), 28 on a track
 * (Sheffield, Adoff & Dombeck 2017, doi:10.1016/j.neuron.2017.09.029) and 61 in the stem of a T-maze (Pinto et
 * al. 2018, doi:10.3389/fnbeh.2018.00036); this is a calm one.
 */
const USUAL_SPEED = 20
function readKept(): { view: 'graph' | 'table', trialsHeight: number | null, speed: number } {
  let kept: Record<string, unknown> = {}
  try {
    kept = JSON.parse(pageStorage().getItem(KEPT) ?? '{}') as Record<string, unknown>
  } catch {
    // what cannot be read counts for nothing
  }
  return {
    view: kept.view === 'table' ? 'table' : 'graph',
    trialsHeight: typeof kept.trialsHeight === 'number' ? kept.trialsHeight : null,
    speed: typeof kept.speed === 'number' && kept.speed > 0 ? kept.speed : USUAL_SPEED,
  }
}

export type TaskStore = ReturnType<typeof createStore>
const stores = new WeakMap<DesignerUi, TaskStore>()

/** The store of the designer on the page. */
export function useTask(): TaskStore {
  const ui = useDesigner()
  let store = stores.get(ui)
  if (!store) stores.set(ui, store = markRaw(effectScope(true).run(() => createStore(ui))!))
  return store
}

function createStore(ui: DesignerUi) {
  const { model } = ui
  const task = computed(() => ui.file.value.task)
  /** The task with its worlds, for everything that asks what a value can be; only while there is a task. */
  const file = computed(() => ui.file.value as Tasked)

  // ---- what is picked ----

  /** The selected states. */
  const states = computed((): readonly Id[] => idsOf(ui.selection.value, 'state'))
  const chosen = shallowRef<Pick | null>(null)
  /** The one picked thing; null for none and for several states. */
  const pick = computed((): Pick | null => {
    if (states.value.length) return states.value.length === 1 ? { kind: 'state', id: states.value[0]! } : null
    return chosen.value && pickExists(ui.file.value, chosen.value) ? chosen.value : null
  })
  // States selected from anywhere take the place of what was picked here
  watch(states, (now) => { if (now.length) chosen.value = null }, { flush: 'sync' })

  function choose(next: Pick | null, mode: 'set' | 'toggle' = 'set'): void {
    if (next?.kind === 'state') {
      model.doc.select([refTo('state', next.id)], mode)
      return
    }
    model.doc.select(model.doc.selection.filter(r => !r.startsWith('state:')))
    chosen.value = next
  }

  /** Pointed at in the list or on the sheet; the drawing shows it too. */
  const hover = shallowRef<Pick | null>(null)
  /** What uses the thing pointed at or, without one, the picked one. */
  const marked = computed((): Marked => {
    const now = hover.value && pickExists(ui.file.value, hover.value) ? hover.value : pick.value
    if (!now || !task.value) return NOTHING
    switch (now.kind) {
      case 'transition': return { ...NOTHING, flows: new Set([placeKey(now.at)]) }
      case 'event': {
        const flows = allFlows(task.value).filter(flow => flow.at.event === now.event)
        return { ...NOTHING, flows: new Set(flows.map(flow => placeKey(flow.at))) }
      }
      // A state shows by itself
      case 'state': case 'trials': case 'block': return NOTHING
      default: return markedBy(task.value, now.kind, now.id)
    }
  })

  // ---- what is remembered between sessions ----

  const kept = readKept()
  const view = shallowRef(kept.view)
  /** The height of the trials under the graph, px; null: as high as they need. */
  const trialsHeight = shallowRef(kept.trialsHeight)
  /** How fast the model animal runs, cm/s. */
  const speed = shallowRef(kept.speed)
  watch([view, trialsHeight, speed], () => {
    try {
      pageStorage().setItem(KEPT, JSON.stringify({ view: view.value, trialsHeight: trialsHeight.value, speed: speed.value }))
    } catch {
      // a full storage forgets how the page was set up, nothing else
    }
  })

  // ---- its worlds, and how it goes ----

  const situations = computed(() => situationsOf(ui.file.value))
  /** The worlds a state can be in; null for an experiment with one world. */
  const worldsOfState = (state: Id): readonly Id[] | null =>
    Object.keys(ui.file.value.worlds).length > 1 ? worldsOf(ui.file.value, situations.value, state) : null
  /** Every way in which the task changes the world. */
  const rules = computed(() => readRules(ui.file.value))
  const { rehearsal, cannotRun, rehearse, forget: forgetRehearsal } = keepRehearsed(ui, speed)
  /** How long a session takes, as the rehearsal has found out; null if there is nothing to say of it. */
  const expected = computed(() => task.value && rehearsal.value ? expectedLength(task.value, rehearsal.value, speed.value) : null)
  /** What nobody sees of a change of worlds, as a sentence, by the transition that makes it (placeKey). */
  const unseen = computed(() => new Map(rules.value.flatMap(({ rule, places }): Array<[string, string]> => {
    const text = rule && rehearsal.value && unseenText(rule, rehearsal.value.worlds)
    return text ? places.map(at => [placeKey(at), text]) : []
  })))
  /** A transition as a sentence, and what is not seen of it if it leads into another world. */
  function sentence(flow: Flow): string {
    const text = textOf(flowSentence(file.value, flow, { worlds: worldsOfState(flow.at.state) }))
    const more = unseen.value.get(placeKey(flow.at))
    return more ? `${text}. ${more}` : text
  }

  // ---- the drawing ----

  const drawing = shallowRef<TaskDrawing | null>(null)
  /** The drawing as it was before the drag that is going on: what a state pushes aside comes back when it has passed. */
  let settled: TaskDrawing | null = null
  /** It was laid out before the size of the page was known, or with the letters of another font: that is done again. */
  let isGuess = false
  let attached = 0
  /** The room there is for the drawing on the plate, px: a new drawing is laid out for it. */
  const page = shallowRef<{ x: number, y: number } | null>(null)
  /** Where the states are that somebody is dragging. */
  const inHand = shallowRef<Places | null>(null)
  const places = computed(() => ({ ...ui.sidecar.value.states, ...Object.fromEntries(inHand.value ?? []) }))
  const crossings = computed(() => {
    const table = new Map<string, Crossing>()
    for (const found of rules.value) {
      for (const at of found.places) {
        const flow = task.value && isTransitionAt(at) ? flowAt(task.value, at) : null
        if (flow) table.set(placeKey(at), crossingOf(ui.file.value, flow, found))
      }
    }
    return table
  })
  function draw(): void {
    if (!attached) return
    if (!task.value) {
      drawing.value = settled = null
      return
    }
    const before = isGuess && page.value ? null : settled
    drawing.value = markRaw(drawTask(file.value, {
      measure: measure.value, page: page.value ?? undefined, places: places.value, before, worlds: worldsOfState,
      picture: id => situations.value.has(id), crossing: key => crossings.value.get(key) ?? null,
    }))
    if (!before) isGuess = page.value === null
    if (!inHand.value) settled = drawing.value
  }
  watch([task, places, situations, crossings], draw)
  watch(measure, () => {
    isGuess = true
    draw()
  })
  watch(page, () => { if (isGuess) draw() })

  const placing = createPlacing(ui)
  /** Gives up the places that states were put at by hand. */
  const putBack = (ids: readonly Id[]) =>
    placing.put(new Map(ids.filter(id => ui.sidecar.value.states[id]).map(id => [id, null])))
  /** Lays everything out anew; the places set by hand are given up. */
  function tidyUp(): void {
    settled = null
    const byHand = Object.keys(ui.sidecar.value.states)
    if (byHand.length) putBack(byHand)
    else draw()
  }

  // Another experiment has nothing to do with the one before
  model.subscribe(({ topic }) => {
    if (topic !== 'opened') return
    chosen.value = null
    drawing.value = settled = null
    forgetRehearsal()
    placing.forget()
  })

  return {
    task, file, states, pick, choose, hover, marked, view, trialsHeight, speed, situations, worldsOf: worldsOfState, rules,
    rehearsal, cannotRun, rehearse, expected, unseen, sentence, drawing, page, putBack, tidyUp,
    undoPlacing: placing.undo, redoPlacing: placing.redo,
    selectAll: () => model.doc.select(namesOf(ui.file.value, 'state').map(id => refTo('state', id))),
    /** The rule to change, for the dialog that opens next; null for a new one. */
    changing: shallowRef<FoundRule | null>(null),
    /** A state or a transition to bring into view, for the graph that is there. */
    reveal: shallowRef<Pick | null>(null),
    /** The plate is on the page: only then is the drawing kept up to date, and with it the rehearsal. Gives what ends it. */
    attach(): () => void {
      attached++
      draw()
      const end = rehearse()
      return () => {
        attached--
        end()
      }
    },
    /** Moves states while they are dragged. */
    drag(to: Places): void { inHand.value = to },
    /** Lets go of them, at these places (null: they go back). */
    drop(to: Places | null): void {
      inHand.value = null
      if (to) placing.put(to)
    },
  }
}

/** Places set by hand, with an undo of their own: they are not part of the experiment, so its history has nothing of them. */
function createPlacing({ model, sidecar }: DesignerUi) {
  type Change = ReadonlyMap<Id, [number, number] | null>
  /** `revision`: of the experiment. Once that has changed, undo is about the change of the experiment. */
  const done: Array<{ revision: number, before: Change, after: Change }> = [], undone: typeof done = []
  const place = (change: Change) => { for (const [id, at] of change) model.placeState(id, at) }
  function step(from: typeof done, to: typeof done, side: 'before' | 'after'): boolean {
    const last = from.at(-1)
    if (last?.revision !== model.doc.revision) return false
    to.push(from.pop()!)
    place(last[side])
    return true
  }
  return {
    /** null: the program finds a place for it. */
    put(after: Change): void {
      const before = new Map([...after.keys()].map(id => [id, sidecar.value.states[id] ?? null]))
      done.push({ revision: model.doc.revision, before, after })
      undone.length = 0
      place(after)
    },
    /** Takes the last placing back, or does it again, if that was the last thing done; says whether it was. */
    undo: () => step(done, undone, 'before'),
    redo: () => step(undone, done, 'after'),
    forget() { done.length = undone.length = 0 },
  }
}

/** Between which worlds a transition that changes the world leads, and when. */
function crossingOf(file: ExperimentFile, flow: Flow, { rule }: FoundRule): Crossing {
  const to = (flow.transition.do ?? []).map(switchOf).find(one => one !== null)!
  const targets = worldsNamed(file, to.world)
  return {
    from: rule?.kind === 'rule' ? rule.from : null, how: arrivalWords(to),
    to: sourceOf(to.world) === null ? String(to.world) : targets.length > 2 ? `one of ${targets.length} worlds`
      : enumerated(targets, 'or'),
    when: rule?.kind === 'rule' ? conditionPhrase(rule.when)
      : rule ? say(rule.kind === 'chance' ? 'drawn for every trial' : 'by the block of the trial')
      : takenWhen(flow),
  }
}

/** When a transition is taken: its event and its condition. */
function takenWhen(flow: Flow): Phrase {
  const condition = conditionWords(flow)
  return !condition ? whenWords(flow.at.event) : flow.at.event === ALWAYS ? condition : listed([whenWords(flow.at.event), condition])
}

/** Where a thing is used; what a condition with a name uses, whoever asks for that condition uses. */
function markedBy(task: Task, kind: PartKind, id: Id, seen: readonly Id[] = []): Marked {
  const flows = new Set<string>(), actions = new Set<string>()
  for (const { where } of usesOf(task, kind, id)) {
    if (where.in === 'guard') {
      if (seen.includes(where.id)) continue
      const further = markedBy(task, 'guard', where.id, [...seen, where.id])
      for (const key of further.flows) flows.add(key)
    } else if (isTransitionAt(where.at)) flows.add(placeKey(where.at))
    else if (where.in === 'action') actions.add(actionKey(where.at, where.index))
  }
  return { flows, actions }
}
