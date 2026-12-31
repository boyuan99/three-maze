// The menu of what a transition can wait for, made from what the task and its worlds have. The plate, the
// list and the data sheets open the same one.
import type { ExperimentFile, Id } from '../../../experiment/types.ts'
import { ALWAYS, parseEvent, timersOf } from '../../task/parts.ts'
import { EVENT_ICONS } from '../../task/words.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'

/** Chosen in the menu, it is no event yet: the state gets a timer of its own to wait for (./actions.ts). */
export const AFTER_A_TIME = 'after a time'

/** The zones or the spawn points of some worlds by their names, each with the worlds that have it, in the order they come up. */
export function namesIn(
  file: ExperimentFile, kind: 'zones' | 'spawns', worlds: readonly Id[] = Object.keys(file.worlds)
): Array<{ id: Id, worlds: Id[] }> {
  const names = new Map<Id, Id[]>()
  for (const world of worlds) {
    for (const id of Object.keys(file.worlds[world]?.[kind] ?? {})) names.set(id, [...names.get(id) ?? [], world])
  }
  return [...names].map(([id, list]) => ({ id, worlds: list }))
}

/** The spawn points that every world has, `start` for one: a button can be pressed in each of them. */
export const spawnsEverywhere = (file: ExperimentFile): Id[] =>
  namesIn(file, 'spawns').filter(({ worlds }) => worlds.length === Object.keys(file.worlds).length).map(({ id }) => id)

/** Where something is, if not in every world: for the quiet words behind its name. */
export const whereOf = (worlds: readonly Id[], all: number): string | undefined =>
  worlds.length === all ? undefined : `in ${worlds.join(', ')}`

const FEW = 5

/** `worlds`: those the state can be in, null for all, as for none: nothing leads to it yet; `current`: what the transition waits for now. */
export function eventItems(
  file: ExperimentFile, choose: (event: string) => void,
  { worlds, current }: { worlds?: readonly Id[] | null, current?: string } = {}
): MenuItem[] {
  const all = worlds?.length ? worlds : Object.keys(file.worlds)
  const zones = namesIn(file, 'zones', all)
  const item = (event: string, label: string, hint?: string): MenuItem => ({
    label, hint, icon: EVENT_ICONS[parseEvent(event).kind], on: current === undefined ? undefined : current === event,
    run: () => choose(event),
  })
  const ofZones = (edge: 'enter' | 'exit', verb: string) =>
    zones.map(({ id, worlds: having }) => item(`${edge}:${id}`, `${verb} ${id}`, whereOf(having, all.length)))
  const enter = ofZones('enter', 'Enters'), leave = ofZones('exit', 'Leaves')
  return [
    { title: 'When the animal' },
    ...zones.length ? [] : [{ label: 'There is no zone yet', disabled: true }],
    ...enter.length > FEW ? [{ label: 'Enters a zone', icon: EVENT_ICONS.enter, items: enter }] : enter,
    ...leave.length ? [{ label: 'Leaves a zone', icon: EVENT_ICONS.exit, items: leave }] : [],
    { title: 'When a timer runs out' },
    ...file.task ? timersOf(file.task).map(({ id }) => item(`timer:${id}`, id)) : [],
    { label: 'After a time', icon: 'hourglass', hint: 'a new timer', run: () => choose(AFTER_A_TIME) },
    'rule',
    ...Object.keys(file.worlds).length > 1 ? [item('world:switched', 'The world has changed', 'once a fade is over')] : [],
    item(ALWAYS, 'At once', 'if a condition holds'),
  ]
}
