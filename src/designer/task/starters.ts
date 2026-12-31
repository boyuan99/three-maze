// Tasks to begin with, for a world that has none: a few that most experiments with a maze start from,
// built from the zones that are there (src/designer/generators/tasks.ts writes the same kind). Each
// says in one sentence what it does, with the names of the zones it uses.
import type { Action, Id, Task, World } from '../../experiment/types.ts'
import { capital, enumerated } from '../../experiment/words.ts'
import { alternateByTrial, rewardAt, rewardOncePerArm } from '../generators/tasks.ts'
import { addAction, addTransition } from './edit.ts'
import type { Draft } from './edit.ts'
import { allFlows } from './parts.ts'
import type { Flow, TransitionAt } from './parts.ts'
import { waitingStates } from './situation.ts'

export interface Starter {
  id: string
  title: string
  help: string
  /** What is missing for it, or null. */
  needs: string | null
  task: Task | null
}

const REWARD = 70, INTERVAL = 2

/** Whether the animal stands in a zone when a session starts, seen from above. */
function holdsStart(world: World, id: Id): boolean {
  const zone = world.zones![id]!, start = world.spawns.start
  if (!start) return false
  const angle = (zone.yaw ?? 0) * Math.PI / 180
  const [dx, dz] = [start.position[0] - zone.position[0], start.position[2] - zone.position[2]]
  return Math.abs(dx * Math.cos(angle) - dz * Math.sin(angle)) <= zone.size[0] / 2
    && Math.abs(dx * Math.sin(angle) + dz * Math.cos(angle)) <= zone.size[2] / 2
}

/** The zones the animal can run to, those called a goal or an end before the others. */
export function targetsOf(world: World): Id[] {
  const zones = Object.keys(world.zones ?? {}).filter(id => !holdsStart(world, id))
  const named = zones.filter(id => /goal|reward|end|target/i.test(id))
  return named.length ? named : zones
}

/** The zone farthest to the left and the one farthest to the right of an animal at the start. */
export function sidesOf(world: World, zones: readonly Id[]): { left: Id, right: Id } | null {
  if (zones.length < 2) return null
  const heading = (world.spawns.start?.heading ?? 0) * Math.PI / 180
  const from = world.spawns.start?.position ?? [0, 0, 0]
  // Heading 0 looks down -Z with +X to the right (ADR-0001 R1)
  const across = (id: Id) => {
    const at = world.zones![id]!.position
    return (at[0] - from[0]) * Math.cos(heading) - (at[2] - from[2]) * Math.sin(heading)
  }
  const sorted = [...zones].sort((a, b) => across(a) - across(b))
  return { left: sorted[0]!, right: sorted.at(-1)! }
}

function choiceTask({ left, right }: { left: Id, right: Id }, seed: number): Task {
  const end = (outcome: Id): Action => ({ trial: { end: outcome } })
  return {
    variables: { choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true } },
    guards: { correct: { var: 'choice', eq: { factor: 'side' } } },
    trials: {
      seed, seedPerSession: true, factors: { side: { balancedShuffle: ['left', 'right'] } }, blocks: [{ id: 'main', trials: 100 }],
    },
    stateMachine: {
      initial: 'choose',
      states: {
        choose: {
          entry: [{ trial: 'start' }],
          on: {
            [`enter:${left}`]: [{ do: [{ set: { choice: 'left' } }], goto: 'judge' }],
            [`enter:${right}`]: [{ do: [{ set: { choice: 'right' } }], goto: 'judge' }],
          },
        },
        judge: {
          always: [
            { if: 'correct', do: [{ reward: { durationMs: REWARD } }, end('correct')], goto: 'betweenTrials' },
            { do: [end('error')], goto: 'betweenTrials' },
          ]
        },
        betweenTrials: {
          entry: [
            { display: 'blank' }, { freeze: true }, { teleport: 'start' }, { timer: { start: 'interval', duration: INTERVAL } },
          ],
          on: { 'timer:interval': [{ do: [{ display: 'on' }, { freeze: false }], goto: 'choose' }] },
        },
      },
    },
    record: { perTrial: ['choice', 'side'] },
  }
}

/** The starting points for a world; `seed` for the one that draws. */
export function startersFor(world: World, seed: number): Starter[] {
  const targets = targetsOf(world)
  const sides = sidesOf(world, targets)
  const many = targets.length > 2
  const names = targets.length > 4 ? `one of ${targets.length} zones` : enumerated(targets, 'or')
  return [
    {
      id: 'reward', title: 'A reward at the end', needs: targets.length ? null : 'a zone to run to',
      help: targets.length
        ? `A reward at ${names}, then ${INTERVAL} s of black and back to the start. 100 trials.`
        : 'A reward where the animal should run to, then a short black interval and back to the start.',
      task: targets.length ? rewardAt(targets, { rewardMs: REWARD, interval: INTERVAL, trials: 100 }) : null,
    },
    {
      id: 'alternation', title: 'Alternation', needs: sides ? null : 'two zones to choose between',
      help: `The side the animal did not choose last is rewarded${
        sides ? `, ${sides.left} or ${sides.right}. First 10 trials with both sides rewarded, then 100` : ''}.`,
      task: sides ? alternateByTrial({ ...sides, rewardMs: REWARD, shaping: 10, trials: 100, interval: INTERVAL }) : null,
    },
    {
      id: 'choice', title: 'One side is right', needs: sides ? null : 'two zones to choose between',
      help: sides
        ? `For every trial ${sides.left} or ${sides.right} is drawn, both equally often; only a choice of that side is rewarded.`
        : 'For every trial one of two sides is drawn; only a choice of that side is rewarded.',
      task: sides ? choiceTask(sides, seed) : null,
    },
    ...many ? [{
      id: 'visit', title: 'Visit every place once', needs: null,
      help: `Each of ${targets.length} zones gives one reward in a trial; going back to one gives nothing.`,
      task: rewardOncePerArm(Object.fromEntries(targets.map(id => [id, capital(id)])), {
        rewardMs: REWARD, interval: INTERVAL, trials: 20,
      }),
    }] : [],
    {
      id: 'free', title: 'Free running', needs: null,
      help: 'No trials: the animal runs as it likes, and the session ends after 20 min.',
      // A timer rather than a limit of the session: it shows in the drawing, where one looks for what happens
      task: {
        stateMachine: {
          initial: 'run',
          states: {
            run: {
              entry: [{ timer: { start: 'session', duration: 1200 } }], on: { 'timer:session': [{ do: [{ endSession: {} }] }] },
            }
          },
        }
      },
    },
  ]
}

/**
 * Lets the animal get a reward in a zone. Where the task already rewards another zone, this one does
 * the same as that (the trial ends there, too); where it already waits for this one, a reward is
 * added; else the animal gets one each time it comes in, in the first state in which it runs. An
 * experiment without a task gets one.
 */
export function rewardIn(draft: Draft, zone: Id): TransitionAt | null {
  const { task } = draft.file
  const reward: Action = { reward: { durationMs: REWARD } }
  const event = `enter:${zone}`
  if (!task) {
    draft.file.task = rewardAt([zone], { rewardMs: REWARD, interval: INTERVAL, trials: 100 })
    return { state: 'run', event, index: 0 }
  }
  const flows = allFlows(task)
  const rewards = (flow: Flow) => (flow.transition.do ?? []).some(action => 'reward' in action)
  const waiting = flows.filter(flow => flow.at.event === event)
  if (waiting.length) {
    for (const { at } of waiting.filter(flow => !rewards(flow))) addAction(draft, at, reward, 0)
    return waiting[0]!.at
  }
  const model = flows.find(flow => flow.at.event.startsWith('enter:') && rewards(flow))
  if (model) return addTransition(draft, model.at.state, event, structuredClone(model.transition))
  const [state] = runningStates(draft)
  return state === undefined ? null : addTransition(draft, state, event, { do: [reward] })
}

/** The states in which the animal can run and the task waits, those first that already wait for a zone. */
export function runningStates({ file }: Draft): Id[] {
  const running = waitingStates(file).filter(({ now }) => !now.frozen).map(({ id }) => id)
  const waitsForZone = (id: Id) =>
    Object.keys(file.task!.stateMachine.states[id]!.on ?? {}).some(event => /^(enter|exit):/.test(event))
  return [...running.filter(waitsForZone), ...running.filter(id => !waitsForZone(id))]
}
