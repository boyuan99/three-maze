// The check of zones that a world does not have (src/designer/task/waits.ts): the task knows a zone by its name alone.
import { describe, expect, it } from 'vitest'
import { lintWaits } from '../../../../src/designer/task/waits.ts'
import type { ExperimentFile, State, World } from '../../../../src/experiment/types.ts'

const world = (...zones: string[]): World => ({
  fall: 'none',
  spawns: { start: { position: [0, 0, 0] } }, objects: [],
  zones: Object.fromEntries(zones.map(id => [id, { position: [0, 5, 0], size: [10, 10, 10] }])),
})
/** A choice between two zones, and a pause after which the next trial may be in another world. */
function experiment(worlds: Record<string, World>, choose: Partial<State> = {}): ExperimentFile {
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'maze', worlds,
    task: {
      stateMachine: {
        initial: 'choose',
        states: {
          choose: { on: { 'enter:left': [{ goto: 'pause' }], 'enter:right': [{ goto: 'pause' }] }, ...choose },
          pause: {
            entry: [{ timer: { start: 'wait', duration: 1 } }],
            on: { 'timer:wait': [{ do: [{ switchWorld: { world: 'other' } }], goto: 'choose' }] },
          },
        },
      },
    },
  }
}
const maze = world('left', 'right')

describe('zones that a world does not have', () => {
  it('are told where the task waits for nothing else', () => {
    expect(lintWaits(experiment({ maze, other: world('far', 'near') }))).toEqual([{
      severity: 'warning', code: 'TM421', pointer: '/task/stateMachine/states/choose', related: ['/worlds/other'],
      message: 'In world "other" the task gets stuck in "choose": it waits there for "left" or "right", and no zone of that '
        + 'world has such a name. Give its zones the names that the task uses.',
    }])
  })

  it('are no trouble if one of them is there, or a timer goes on', () => {
    expect(lintWaits(experiment({ maze, other: world('left') }))).toEqual([])
    const on = { 'enter:left': [{ goto: 'pause' }], 'timer:late': [{ goto: 'pause' }] }
    expect(lintWaits(experiment({ maze, other: world('far') }, { on }))).toEqual([])
  })

  it('are no trouble in a world to which nothing leads, or in one that is alone', () => {
    expect(lintWaits(experiment({ maze, other: maze, third: world('far') }))).toEqual([])
    expect(lintWaits(experiment({ maze: world('far') }))).toEqual([])
  })

  it('are no trouble where the session ends', () => {
    expect(lintWaits(experiment({ maze, other: maze, end: world('far') }, { entry: [{ endSession: {} }] }))).toEqual([])
    const file = experiment({ maze, other: world('far') }, { entry: [{ endSession: {} }] })
    expect(lintWaits(file)).toEqual([])
  })
})
