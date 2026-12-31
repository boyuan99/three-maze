// What an operator can do to the running session, from every page of the window, by a button or by its key: each step once for each
// press, and what came of it. The store (src/stores/session.js) sends them, and says why one cannot be done now.
//
//   const { steps, view } = useControl()
//   <Step label="Give water" :why="session.whyNot.reward" :outcome="view.outcomes.water" data-key="water" @press="steps.water()" />
//
// None is done while the end is asked for or under way. That one press does a step once is the matter of src/console/keys.ts, for the keys
// and for the buttons (parts/Step.vue). For some seconds `view.outcomes` has what came of a step under the data-key of its button; the
// reason why one was not done stands at the button as well.
import { nextTick } from 'vue'
import { shortly } from '../console/failures.ts'
import { BY_HAND } from '../console/outcomes.ts'
import { NO_SIZE } from '../console/runtimeNews.ts'
import { amount, timeOf } from '../console/words.ts'
import type { Scalar } from '../experiment/types.ts'
import type { useSessionStore } from '../stores/session.js'
import { tellAt } from './tellAt.ts'
import type { View } from './view.ts'

export interface Outcome {
  tone: 'good' | 'warned' | 'bad'
  text: string
  /** What it was, for the page on which no step stands: 'Water: 70 ms given' */
  name: string
  /** The reason of a step that was not done, or of which nobody knows */
  why?: string
}

/** How long the page says what came of a step, and why one was not done */
const NEWS_MS = 2000, WHY_MS = 4000

type Store = ReturnType<typeof useSessionStore>

/** `canStep`: whether a session runs of which something is heard, and nobody is asked whether to end it */
export function createSteps(store: Store, view: View, canStep: () => boolean) {
  const going = new Map<string, ReturnType<typeof setTimeout>>()

  function tell(key: string, outcome: Outcome): void {
    delete view.outcomes[key] // the newest comes last
    view.outcomes[key] = outcome
    clearTimeout(going.get(key))
    going.set(key, setTimeout(() => { delete view.outcomes[key] }, outcome.tone === 'bad' ? WHY_MS : NEWS_MS))
    const { why } = outcome
    if (!why) return
    void nextTick(() => {
      const button = document.querySelector(`[data-key="${CSS.escape(key)}"]`)
      if (button) tellAt(button, why, { side: 'top', lastsMs: WHY_MS })
    })
  }

  /** Does one, and says what came of it; `words` of its result, '' for nothing, or of one that was done and not as it should. Whether it was done */
  async function step(key: string, action: string, args: object | undefined, name: string, words: (result: any) => string | Omit<Outcome, 'name'>): Promise<boolean> {
    if (!canStep()) return false
    const { outcome, words: why, result } = await store.step(action, args)
    if (outcome === 'done') {
      const text = words(result)
      if (text) tell(key, { ...typeof text === 'string' ? { tone: 'good', text } : text, name })
    } else if (outcome === 'unknown') {
      tell(key, { tone: 'bad', text: 'no answer', name, why: action === 'reward' ? `${why.split('. ')[0]}. Nobody knows whether the valve opened: look before you give more` : why })
    } else {
      tell(key, { tone: 'warned', text: shortly(why), name, why })
    }
    return outcome === 'done'
  }

  /** A pause that was asked for and not answered yet: P, and S at once, is meant */
  let pausing: Promise<boolean> | null = null
  const isRehearsal = () => !!store.status?.rehearsal
  const kept = () => `kept, ${timeOf(Date.now())}`

  async function black(): Promise<boolean> {
    const blank = !store.status?.blank
    // It is made black in a pause only, and shown again at any time
    if (blank && !store.status?.frozen && !await pausing) return false
    return step('black', 'display', { blank }, 'The stimulus', () => '')
  }

  /** Why there is to be no water now, besides what the store says, or ''. A rehearsal only counts it */
  function noWater(): string {
    if (isRehearsal()) return ''
    if (view.waterShutAt !== null) return 'Somebody has shut off the water by hand'
    if (store.status?.valve.mayBeOpen) return 'The valve may be open'
    return whyTooMuch(view.amount ?? store.status?.reward)
  }
  /** Why the rig of a session of v1 would refuse so much, or '': it says itself what it still allows */
  function whyTooMuch(size: { ms?: number, ul?: number } | undefined): string {
    const { waterLimits: limits } = store.status ?? {}
    if (!limits || !size) return ''
    if (size.ms !== undefined && size.ms > limits.longestMs) return `This rig gives ${limits.longestMs} ms at most at a time (safety.reward.maxPulseMs in the rig file)`
    if (size.ul !== undefined && limits.ul && size.ul > limits.ul[1]) return `This rig gives ${amount({ ul: limits.ul[1] })} at most at a time`
    return limits.leftMs < (size.ms ?? 1) ? `The water of this session is used up: the valve was open for ${Math.round((limits.mostMs - limits.leftMs) / 100) / 10} s of ${limits.mostMs / 1000} s (safety.reward.maxTotalMsPerSession in the rig file)` : ''
  }

  return {
    /** ... and what the store says: '' if water can be given */
    whyNoWater(): string {
      const { reward = '' } = store.whyNot
      // Only the size of a reward was missing, and somebody has chosen one
      return noWater() || (view.amount && reward === NO_SIZE ? '' : reward)
    },
    /** Of the operator, so it is counted apart from the rewards. In a rehearsal it is counted only */
    water(): Promise<boolean> | void {
      const why = noWater()
      if (why && canStep()) return tell('water', { tone: 'warned', text: shortly(why), name: 'Water', why })
      return step('water', 'reward', view.amount ?? undefined, 'Water', ({ ms, ul, isAsked, isCut, why: reason }) =>
        isRehearsal() || store.status?.simulated?.includes('reward') ? 'counted' : isCut ? { tone: 'warned', text: `only ${amount({ ms, ul })}`, why: reason || 'The valve was closed before its time' } : isAsked ? `${amount({ ms, ul })} asked for` : `${amount({ ms, ul })} given`)
    },
    back: () => step('back', 'teleport', { to: 'start' }, 'The animal is', () => 'at the start'),
    /** Holds the animal, or lets it go on: then a black stimulus is shown first, and the pause stays if that fails. It is not to run in the dark */
    async pause(): Promise<boolean> {
      const on = !store.status?.frozen
      if (!on && store.status?.blank && !await step('pause', 'display', { blank: false }, 'The stimulus', () => '')) return false
      const asked = step('pause', 'freeze', { on }, 'Pause', () => '')
      if (on) pausing = asked
      const isDone = await asked
      pausing = null // from here on the status tells whether it is held, in this session and in the next
      return isDone
    },
    black,
    /** One that the experiment offers, by its name */
    action(name: string): Promise<boolean> {
      const label = store.status?.actions.find(one => one.name === name)?.label ?? name
      return step(`action ${name}`, 'run', { name }, label, () => 'done')
    },
    /** Of v1: another world, to its start, at once */
    goTo: (world: string) => step('world', 'run', { action: { switchWorld: world } }, 'World', () => world),
    /** ... and the end of the trial that runs. The table of the trials has it with this name */
    endTrial: () => step('more', 'run', { action: { trial: { end: BY_HAND } }, trial: store.trial?.number }, 'Trial', () => 'ended'),
    mark: () => step('mark', 'mark', {}, 'Set', () => `mark ${store.events.filter(({ kind }) => kind === 'mark').length}`),
    /** Keeps what stands in the field of the note. What was not taken goes back there: whether there is nothing left to keep */
    async keepNote(): Promise<boolean> {
      const text = view.note?.trim() ?? ''
      if (!text) {
        view.note = null
        return true
      }
      view.note = null
      const isKept = await step('note', 'note', { text }, 'Note', kept)
      if (isKept) return true
      view.note ??= text
      const { note } = view.outcomes
      if (note?.tone === 'warned') Object.assign(note, { tone: 'bad', text: 'not kept' })
      return false
    },
    /** For what the window itself writes into the record */
    write: (text: string) => step('note', 'note', { text }, 'Note', kept),
    /** A setting, from the next trial on; in v1 a value of the task, at once if its file does not say otherwise */
    set: (name: string, value: Scalar) => step(`setting ${name}`, 'set', { name, value }, store.status?.settings.find(one => one.name === name)?.label ?? name, () => ''),
    /** What came of the last step that has something to say */
    get last(): Outcome | undefined { return Object.values(view.outcomes).at(-1) },
    end(): void { for (const one of going.values()) clearTimeout(one) },
  }
}
export type Steps = ReturnType<typeof createSteps>
