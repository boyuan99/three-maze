// Tasks to try the designer's task logic on: small ones a person would write, and made-up ones of any
// size for the drawing.
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import { scopeOf } from '../../../../src/designer/core/tree.ts'
import type { Scope } from '../../../../src/designer/core/tree.ts'
import type { ExperimentFile, SceneNode, State, Task, World } from '../../../../src/experiment/types.ts'

/** The T-maze's alternation task: three states, two variables, a guard, two blocks. */
export const alternation = (): ExperimentFile => structuredClone(generateExperiment('tMaze'))
export const radial = (): ExperimentFile => structuredClone(generateExperiment('radialArm'))

/** The task of the design mock: a waiting time drawn per trial, a timeout, an exit action. */
export function timed(): ExperimentFile {
  const file = alternation()
  const task: Task = {
    variables: {
      choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true },
      lastChoice: { enum: ['none', 'left', 'right'], initial: 'none' },
    },
    guards: {
      isCorrect: {
        any: [{ param: 'rule', eq: 'any' }, { var: 'lastChoice', eq: 'none' }, { var: 'lastChoice', ne: { var: 'choice' } }]
      }
    },
    trials: {
      seed: 20261006, factors: { delay: { uniform: [2, 4] } },
      blocks: [
        { id: 'shaping', trials: 10, params: { rule: 'any' } }, { id: 'alternation', trials: 110, params: { rule: 'alternate' } },
      ],
    },
    stateMachine: {
      initial: 'iti',
      states: {
        iti: {
          entry: [
            { trial: 'start' }, { display: 'blank' }, { freeze: true }, { teleport: 'start' },
            { timer: { start: 'iti', duration: { factor: 'delay' } } },
          ],
          on: { 'timer:iti': [{ do: [{ display: 'on' }, { freeze: false }], goto: 'run' }] },
        },
        run: {
          entry: [{ timer: { start: 'timeout', duration: 60 } }],
          exit: [{ timer: { cancel: 'timeout' } }],
          on: {
            'enter:goalLeft': [{ do: [{ set: { choice: 'left' } }], goto: 'evaluate' }],
            'enter:goalRight': [{ do: [{ set: { choice: 'right' } }], goto: 'evaluate' }],
            'timer:timeout': [{ do: [{ trial: { end: 'timeout' } }], goto: 'iti' }],
          },
        },
        evaluate: {
          always: [
            { if: 'isCorrect', do: [{ reward: { durationMs: 70 } }, { trial: { end: 'correct' } }], goto: 'consume' },
            { do: [{ trial: { end: 'error' } }], goto: 'consume' },
          ],
        },
        consume: {
          entry: [{ freeze: true }, { timer: { start: 'consume', duration: 2 } }],
          on: { 'timer:consume': [{ do: [{ set: { lastChoice: { var: 'choice' } } }], goto: 'iti' }] },
        },
      },
    },
    record: { perTrial: ['choice', 'delay'] },
  }
  return { ...file, task }
}

/**
 * A corridor of 100 cm with a door across its middle, in one world where that is shut and one where it is open. It opens
 * when the animal comes near and shuts behind it: the world changes around the animal. At the end is a reward, and the
 * animal goes back to the start.
 */
export function doorway(): ExperimentFile {
  const wall = (id: string, from: [number, number], to: [number, number]): SceneNode => ({ type: 'wall', id, from, to, height: 10, thickness: 1 })
  const zone = (z: number) => ({ position: [0, 5, z] as [number, number, number], size: [20, 10, 10] as [number, number, number] })
  const corridor = (more: SceneNode[], zones: World['zones']): World => ({
    fall: 'none', spawns: { start: { position: [0, 0, 40] } }, zones,
    objects: [
      { type: 'box', id: 'floor', size: [20, 1, 100], position: [0, -0.5, 0] }, wall('left', [-10, 50], [-10, -50]),
      wall('right', [10, 50], [10, -50]), wall('back', [-10, 50], [10, 50]), wall('front', [-10, -50], [10, -50]), ...more,
    ],
  })
  const around = (world: string) => ({ switchWorld: { world, keep: 'pose' as const } })
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'shut',
    worlds: {
      shut: corridor([wall('door', [-10, 0], [10, 0])], { near: zone(10), reward: zone(-45) }), open: corridor([], { through: zone(-10) }),
    },
    task: {
      stateMachine: {
        initial: 'run',
        states: {
          run: {
            entry: [{ trial: 'start' }],
            on: {
              'enter:near': [{ do: [around('open')] }], 'enter:through': [{ do: [around('shut')] }],
              'enter:reward': [{ do: [{ reward: { durationMs: 70 } }, { trial: { end: 'through' } }, { switchWorld: 'shut' }], goto: 'run' }],
            },
          },
        },
      },
      end: { maxTrials: 5 },
    },
  }
}

/** Numbers that look random and are the same every time. */
export function dice(seed: number): (n: number) => number {
  let state = seed
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return state % n
  }
}

/** A task with `n` states in a ring and `more` transitions across it, for the drawing. */
export function wild(n: number, more: number, seed: number): Task {
  const roll = dice(seed)
  const states: Record<string, State> = {}
  for (let i = 0; i < n; i++) {
    states[`state${i}`] = {
      entry: Array.from({ length: roll(5) }, () => ({ freeze: true })), on: { 'enter:next': [{ goto: `state${(i + 1) % n}` }] },
    }
  }
  for (let i = 0; i < more; i++) {
    const state = states[`state${roll(n)}`]!
    const event = `enter:zone${roll(4)}`
    state.on![event] = [
      ...state.on![event] ?? [],
      {
        if: { var: 'x', eq: i }, do: [{ reward: { durationMs: 70 } }, { trial: { end: 'aLongOutcomeName' } }],
        goto: `state${roll(n)}`,
      },
    ]
  }
  return { variables: { x: { initial: 0 } }, stateMachine: { initial: 'state0', states } }
}

/** A draft as the document hands it out, of a file that may be changed. */
export const draftOf = (file: ExperimentFile): Scope => scopeOf(file)
