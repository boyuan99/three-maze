// How a state of a session comes about (the files beside this one): the session is played to its moment, with the page open all along.
import type { Hands, State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import type { SessionOptions } from '../standIn/session.ts'
import type { OptionsV1 } from '../standIn/sessionV1.ts'
import { OWN } from '../standIn/world.ts'

/** When the sessions of the states begin, and what time it is without one */
export const BEGINS = new Date(2026, 11, 24, 21, 30, 12, 600).getTime(), REST = new Date(2026, 11, 24, 21, 29, 40).getTime()

export type Script = NonNullable<SessionOptions['script']>
export type Step = Script[number]
/** The session of most states has run so long, s */
export const LONG = 1458
export const note = (t: number, text: string): Step => [t, 'note', { text }], set = (t: number, name: string, value: number): Step => [t, 'set', { name, value }]
export const REWARD = 'WATER_DURATION_MS', END = 'TRIAL_END_Y'
/** What an operator has done to a session of 24 minutes, s after its start */
const DONE: Script = [
  set(41, END, 50), note(236, 'Sluggish start, trials shortened to 50 cm'), set(388, END, 70), [552, 'reward'], [697, 'teleport', { to: 'start' }], note(698.5, 'Grooms at the start, put back'),
  [821, 'run', { name: 'start_probes' }], [981, 'freeze', { on: true }], [981.2, 'display', { blank: true }], note(984, 'Spout cleaned and moved 1 mm closer'), [1028.9, 'display', { blank: false }], [1029, 'freeze', { on: false }], [1032, 'reward'], [1291, 'mark'],
]

/** Everything is open by then, s after the start */
const STARTED = 2.6

export interface Playing extends Partial<SessionOptions> {
  id?: string
  done?: Script
  more?: Script
  /** What a person does on the page on the way, s after the start */
  on?: ReadonlyArray<readonly [t: number, act: (hands: Hands) => unknown]>
}
/** A session that has been running for so many seconds now, with the page open all along. A rehearsal has no animal */
export async function run(hands: Hands, seconds: number, { id = 'hallway04', done = DONE, more = [], seed = 314, on = [], ...options }: Playing = {}): Promise<void> {
  const { world, settle } = hands
  clock.advanceTo(BEGINS)
  // At rest the page asks what a start would open, and knows it when somebody presses Run
  await settle()
  await settle()
  world.begin(id, { script: [...done, ...more], seed, animal: options.rehearsal ? null : 'M0417', ...options })
  // The page is there from the press on. While it starts it asks what its window was given, and loads the maze: in real time, before that of
  // the day goes on
  for (const t of [0.01, STARTED]) {
    world.backend.playTo(BEGINS + 1000 * Math.min(seconds, t))
    do await settle()
    while (document.querySelector('.control [aria-busy="true"]'))
  }
  for (const [t, act] of on) {
    world.backend.playTo(BEGINS + 1000 * t)
    await settle()
    act(hands)
    await settle()
  }
  world.backend.playTo(BEGINS + 1000 * seconds)
  await settle()
}
export interface PlayingV1 extends Partial<Omit<OptionsV1, 'name'>> {
  /** The name of the experiment's file without its ending, one of the `designs` of the state */
  name?: string
  animal?: string | null
  on?: Playing['on']
}
/** The same for a session of v1 */
export async function runV1(hands: Hands, seconds: number, { name = 't-maze-alternation', animal = 'M0417', on = [], ...options }: PlayingV1 = {}): Promise<void> {
  const { world, settle, isLoading } = hands, { runtime } = world.v1
  clock.advanceTo(BEGINS)
  await settle()
  await settle()
  hands.control.view.chosen = { kind: 'experiment', id: `design:${name}.experiment.json` }
  await world.beginDesign(name, { animal, ...options })
  const settled = async () => {
    do await settle()
    while (document.querySelector('.control [aria-busy="true"]'))
  }
  for (const [t, act] of on) {
    await runtime.playTo(BEGINS + 1000 * t, settled, isLoading)
    await settle()
    act(hands)
    await settle()
  }
  await runtime.playTo(BEGINS + 1000 * seconds, settled, isLoading)
  await settle()
}
/** Somebody sets the clock of the PC back: from now on all that the backend tells has an earlier time */
export function setBack({ world: { backend: { session } } }: Hands, seconds: number): void {
  const from = clock.now(), by = 1000 * seconds, { advanceTo, statusAt } = session!, told = (t: number) => t > from ? t - by : t
  Object.assign(session!, {
    advanceTo(now: number) {
      const { events, rows } = advanceTo(now + by)
      return { events: events.map(one => ({ ...one, t: told(one.t) })), rows: rows.map(([t, ...row]) => [told(t), ...row]) }
    },
    statusAt(now: number) {
      const { lastTrialAt, lastRewardAt, ...status } = statusAt(now + by)
      return { ...status, ...lastTrialAt && { lastTrialAt: told(lastTrialAt) }, ...lastRewardAt && { lastRewardAt: told(lastRewardAt) } }
    },
  } satisfies Partial<typeof session>)
  clock.change(from - by)
}
export const running = (seconds: number, playing: Playing = {}, then?: State['then']): Pick<State, 'then'> => ({ then: async (hands) => { await run(hands, seconds, playing); await then?.(hands) } })
export const runningV1 = (seconds: number, playing: PlayingV1 = {}, then?: State['then']): Pick<State, 'designs' | 'then'> => ({
  designs: [playing.name ?? 't-maze-alternation'], then: async (hands) => { await runV1(hands, seconds, playing); await then?.(hands) }
})
/** One that the operator has ended after so long, `later` s ago */
export const ended = (seconds: number, { later = 41, ...playing }: Playing & { later?: number } = {}, then?: State['then']): Pick<State, 'then'> => running(seconds, { endsAt: seconds, ...playing }, async (hands) => {
  clock.advanceTo(BEGINS + 1000 * (seconds + later))
  await hands.settle()
  await then?.(hands)
})
/** The states of the window of the results, and what a person does there: nothing, or another one of its lists */
export const RESULTS = 'The window of the results'
export const results = (state: Pick<State, 'then' | 'designs' | 'world'>, tab?: 'trials' | 'events'): Pick<State, 'then' | 'designs' | 'world' | 'results'> => ({ ...state, results: async ({ press }) => { if (tab) await press(`tab ${tab}`) } })
/** What a person has chosen, opened or written on the page */
export const at = (hands: Hands) => hands.control.view
export const choose = (kind: 'experiment' | 'maze' | 'example', id: string): Pick<State, 'then'> => ({ then: ({ control: { view } }) => { view.chosen = { kind, id: kind === 'experiment' ? `${OWN}${id}_experiment.py` : id } } })
/** The states of the window of Look, and what a person does there who wants to stand where the animal begins */
export const LOOK = 'The window of Look'
export const fromStart = (): void => { document.querySelector<HTMLElement>('.look .word:not(.is-on)')!.click() }
