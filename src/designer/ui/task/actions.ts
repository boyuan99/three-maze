// What a person can do with the parts of a task, from the plate, the list and the data sheets alike:
// each of these is one undo step, says what else it changed, and leaves the right thing picked.
import type { Factor, Id, Scalar, Variable } from '../../../experiment/types.ts'
import type { ActionKind } from '../../task/catalogue.ts'
import { idFrom } from '../../app/names.ts'
import type { After } from '../../core/document.ts'
import { ref as refTo } from '../../core/refs.ts'
import { freeId } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'
import * as change from '../../task/edit.ts'
import type { Gone, Named } from '../../task/edit.ts'
import { goneText } from '../../task/gone.ts'
import { likelyCompare, likelyValue, writeNamed } from '../../task/guards.ts'
import type { Tasked, TransitionAt } from '../../task/parts.ts'
import { likelyCount } from '../../task/rules.ts'
import type { FoundRule } from '../../task/rules.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import { AFTER_A_TIME, eventItems, spawnsEverywhere } from './menus.ts'
import { useTask } from './store.ts'
import type { Pick } from './store.ts'

/** A seed that is short enough to be written down in a notebook. */
export const drawSeed = (): number => 1 + crypto.getRandomValues(new Uint32Array(1))[0]! % 99_999_999

/** How what is picked is removed, but for states and transitions. */
const REMOVE = {
  timer: { label: 'Remove a timer', write: change.removeTimer },
  variable: { label: 'Remove a variable', write: change.removeVariable },
  button: { label: 'Remove a button', write: change.removeButton },
  guard: { label: 'Remove a condition', write: change.removeGuard },
  factor: { label: 'Remove a factor', write: change.removeFactor },
  parameter: { label: 'Remove a parameter', write: change.removeParameter },
  block: { label: 'Remove a block', write: change.removeBlock },
}

export type TaskActions = ReturnType<typeof useTaskActions>
export function useTaskActions() {
  const ui = useDesigner()
  const store = useTask()
  const edit = useEdit()

  /** Applies a change and picks what it returns. */
  function apply(label: string, write: (draft: Scope) => Pick): void {
    const made: { pick?: Pick } = {}
    edit.apply(label, (draft): After => {
      const pick = made.pick = write(draft)
      return {
        select: pick.kind === 'state' ? [refTo('state', pick.id)] : ui.model.doc.selection.filter(r => !r.startsWith('state:')),
      }
    })
    if (made.pick && made.pick.kind !== 'state') store.choose(made.pick)
  }
  function tell(kind: Named, ids: readonly Id[], gone: Gone): void {
    const text = goneText(kind, ids, gone)
    if (text) ui.notify(text, { undo: true })
  }

  /** Gives a state a timer of its own, which starts when the state is entered. */
  function addTimer(draft: Scope, state: Id): Id {
    const id = freeId('wait', change.namesOf(draft.file, 'timer'))
    change.addAction(draft, { state, list: 'entry' }, { timer: { start: id, duration: 2 } })
    return id
  }
  /** The event a person chose, made real. */
  const eventFor = (draft: Scope, state: Id, event: string): string =>
    event === AFTER_A_TIME ? `timer:${addTimer(draft, state)}` : event

  /** A new state stands where a person put it, or in its row: not where an old one of its name once was. */
  function place(id: Id, at?: readonly [number, number]): void {
    if (at || ui.sidecar.value.states[id]) ui.model.placeState(id, at ? [Math.round(at[0]), Math.round(at[1])] : null)
  }

  const actions = {
    apply,
    /** What a transition of a state can wait for, as a menu; `current`: what it waits for now. */
    eventMenu: (state: Id, choose: (event: string) => void, current?: string): MenuItem[] =>
      eventItems(ui.file.value, choose, { worlds: store.worldsOf(state), current }),

    /** Adds a state; `at`: its place in the drawing. */
    addState(at?: readonly [number, number]): Id {
      let id = ''
      apply('Add a state', (draft) => {
        id = change.addState(draft, {}, 'state', store.states.value.at(-1))
        return { kind: 'state', id }
      })
      place(id, at)
      return id
    },
    /** Draws a transition; `to` null adds a state for it to lead to, undefined leaves it inside the state. */
    connect(from: Id, event: string, to: Id | null | undefined, at?: readonly [number, number]): void {
      let made = ''
      apply(to === null ? 'Add a state and a transition' : 'Add a transition', (draft) => {
        if (to === null) made = change.addState(draft, {}, 'state', from)
        const goto = to === null ? made : to
        return {
          kind: 'transition',
          at: change.addTransition(draft, from, eventFor(draft, from, event), goto === undefined ? {} : { goto }),
        }
      })
      if (made) place(made, at)
    },
    /** Adds a transition that waits for an event in a state; the state stays picked, on whose sheet it stands now. */
    addTransition(from: Id, event: string): TransitionAt {
      let at: TransitionAt = { state: from, event, index: 0 }
      edit.apply('Add a transition', (draft) => { at = change.addTransition(draft, from, eventFor(draft, from, event)) })
      return at
    },
    /** Leads a transition to a state of a name, which is made if there is none. */
    leadTo(at: TransitionAt, name: Id): void {
      const there = change.namesOf(ui.file.value, 'state').find(id => id.toLowerCase() === name.toLowerCase())
      let made = ''
      edit.apply(there ? 'Change where it goes' : 'Add a state and go there', (draft) => {
        if (!there) made = change.addState(draft, {}, name, at.state)
        change.setTarget(draft, at, there ?? made)
      })
      if (made) place(made)
    },
    removeStates(ids: readonly Id[]): void {
      if (ids.length >= change.namesOf(ui.file.value, 'state').length) {
        ui.notify('A task needs at least one state')
        return
      }
      let gone: Gone | null = null
      edit.apply(ids.length === 1 ? 'Remove a state' : 'Remove states', (draft): After => {
        gone = change.removeStates(draft, ids)
        return { select: [] }
      })
      if (gone) tell('state', ids, gone)
    },
    duplicateStates(ids: readonly Id[]): void {
      const made: Id[] = []
      edit.apply(ids.length === 1 ? 'Duplicate a state' : 'Duplicate states', (draft): After => {
        for (const id of ids) made.push(change.duplicateState(draft, id))
        return { select: made.map(id => refTo('state', id)) }
      })
      // A copy of what stands where a person put it stands beside it
      ids.forEach((id, i) => {
        const at = ui.sidecar.value.states[id]
        place(made[i]!, at && [at[0] + 32, at[1] + 32])
      })
    },
    removeTransition(at: TransitionAt): void {
      edit.apply('Remove a transition', draft => change.removeTransition(draft, at))
      store.choose(null)
    },
    duplicateTransition: (at: TransitionAt) =>
      apply('Duplicate a transition', draft => ({ kind: 'transition', at: change.duplicateTransition(draft, at) })),
    changeEvent: (at: TransitionAt, event: string) => apply('Change the event', draft => ({
      kind: 'transition', at: change.changeEvent(draft, at, eventFor(draft, at.state, event)),
    })),
    changeEventOfAll: (state: Id, from: string, to: string) =>
      edit.apply('Change the event', draft => change.changeEventOfAll(draft, state, from, eventFor(draft, state, to))),
    changeFrom: (at: TransitionAt, from: Id) =>
      apply('Let it start from another state', draft => ({ kind: 'transition', at: change.changeFrom(draft, at, from) })),
    setTarget: (at: TransitionAt, to: Id | undefined) =>
      edit.apply('Change where it goes', draft => change.setTarget(draft, at, to)),
    setInitial: (id: Id) => edit.apply('Start sessions here', draft => change.setInitial(draft, id)),

    /** Gives something the name that was typed: 'between trials' is taken as betweenTrials, as everywhere. */
    rename(kind: Named, from: Id, typed: string): void {
      const to = idFrom(typed)
      if (from === to) return
      const pick = store.pick.value
      edit.apply(`Rename ${from}`, draft => change.rename(draft, kind, from, to), { whole: kind === 'parameter' })
      if (kind === 'state') {
        // The place goes with the name; the old name keeps it too, for undo
        place(to, ui.sidecar.value.states[from])
        return
      }
      if (pick && 'id' in pick && pick.kind === kind && pick.id === from) store.choose({ ...pick, id: to })
      if (kind === 'timer' && pick?.kind === 'event' && pick.event === `timer:${from}`) {
        store.choose({ kind: 'event', event: `timer:${to}` })
      }
    },
    /** Lets a person type the name, where it stands in the list. */
    startRenaming(kind: Named, id: Id): void {
      ui.bench.panels.tree = true
      ui.bench.renaming = `${kind}:${id}`
    },
    nameCheck: (kind: Named, id: Id) => (text: string): string | null =>
      change.nameProblem(ui.file.value, kind, id, idFrom(text)),

    startTimer: (state: Id) => apply('Start a timer', draft => ({ kind: 'timer', id: addTimer(draft, state) })),
    addVariable: (variable: Variable, wanted: Id) =>
      apply('Add a variable', draft => ({ kind: 'variable', id: change.addVariable(draft, variable, wanted) })),
    /** Adds a button that does something of a kind, and is called so until it gets a better name. */
    addButton: (kind: ActionKind) => apply('Add a button', draft => ({
      kind: 'button', id: change.addButton(draft, { label: kind.title, do: [kind.make(draft, spawnsEverywhere(draft.file))] }, kind.id),
    })),
    /** A variable that counts how many of the last trials ended well. */
    addCount: () => apply('Add a variable', draft => ({
      kind: 'variable', id: change.addVariable(draft, likelyCount(draft.file.task!), 'goodLately'),
    })),
    addCondition: () => apply('Add a condition', (draft) => {
      // There has to be something to compare: with nothing there, a first variable
      if (!likelyCompare(draft.file as Tasked)) change.addVariable(draft, { initial: 0 }, 'count')
      return { kind: 'guard', id: change.addGuard(draft, writeNamed(likelyCompare(draft.file as Tasked)!)!) }
    }),
    addFactor: (factor: Factor, wanted: Id) =>
      apply('Add a factor', draft => ({ kind: 'factor', id: change.addFactor(draft, factor, drawSeed(), wanted) })),
    addParameter: (value: Scalar, wanted: Id) =>
      apply('Add a parameter', draft => ({ kind: 'parameter', id: change.addParameter(draft, value, wanted) })),
    /** Gives a parameter a value in a block that has none: the first that it has elsewhere. */
    giveValue: (block: Id, id: Id) => edit.apply(`Give ${id} a value`, draft =>
      change.setParameter(draft, block, id, likelyValue(store.file.value, { kind: 'param', id }) as Scalar)),
    addBlock: () => apply('Add a block', draft => ({ kind: 'block', id: change.addBlock(draft) })),
    drawAnotherSeed: () => edit.apply('Draw another seed', draft => change.setSeed(draft, drawSeed())),
    /** Whether the trials come in another order in every session. */
    setSeedPerSession: (on: boolean) => edit.apply(on ? 'Another order in every session' : 'The same order in every session', draft =>
      change.setSeedPerSession(draft, on)),
    /** Whether a value is written into the trials table at the end of every trial. */
    setRecorded: (id: Id, on: boolean) =>
      edit.apply(on ? `Record ${id}` : `Do not record ${id}`, draft => change.setRecorded(draft, id, on)),

    /** Opens the dialog for a rule that changes the world: for one there is, or for a new one that is about a world or a zone. */
    editRule(rule: FoundRule | null, about: { from?: Id, zone?: Id } = {}): void {
      store.changing.value = rule
      ui.bench.dialog = { name: 'switch', ...about }
    },

    /** Removes whatever is picked; an event goes with the transitions that wait for it. */
    remove(pick: Pick): void {
      if (pick.kind === 'state') actions.removeStates([pick.id])
      else if (pick.kind === 'transition') actions.removeTransition(pick.at)
      else if ('id' in pick) {
        const { kind, id } = pick, { label, write } = REMOVE[kind]
        let gone: Gone | null = null
        edit.apply(label, (draft) => { gone = write(draft, id) }, { whole: kind === 'parameter' })
        store.choose(null)
        if (gone) tell(kind, [id], gone)
      }
    },
    duplicate(pick: Pick): void {
      const { variables, guards, trials } = store.task.value!
      switch (pick.kind) {
        case 'state': return actions.duplicateStates([pick.id])
        case 'transition': return actions.duplicateTransition(pick.at)
        case 'variable': return actions.addVariable(variables![pick.id]!, pick.id)
        case 'button':
          return apply('Duplicate a button', draft => ({ kind: 'button', id: change.duplicateButton(draft, pick.id) }))
        case 'factor': return actions.addFactor(trials!.factors![pick.id]!, pick.id)
        case 'guard':
          return apply('Duplicate a condition', draft => ({
            kind: 'guard', id: change.addGuard(draft, guards![pick.id]!, pick.id),
          }))
        case 'block': return apply('Duplicate a block', draft => ({ kind: 'block', id: change.duplicateBlock(draft, pick.id) }))
      }
    },
  }
  return actions
}
