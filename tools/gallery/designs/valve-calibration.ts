// So many pulses of the valve into a cup, to be weighed: how much water a pulse gives, for the calibration in the
// rig file (docs/rig-file-v1.md, "Rewards in microlitres"). It is for the person at the rig; no animal is there.
//
// Every pulse is a trial of its own. So trials.tsv has a row for each, with how long the valve was to be open, how
// long it was, and what came of it, and the control window counts them. What the task asks for the rig can still
// refuse, by the limits in its file: only pulses that the record counts as done have put water into the cup.
//
// The session waits a little after the last pulse, because its end closes the valve, and a pulse for which the valve
// was not free yet may come up to a second late.
//
// The screen is black from the first sample on. The cup and the drop are there for the picture in the list, and
// the start looks away from them, over a black floor: what is seen from there is what the screen shows.
import type { Task } from '../../../src/experiment/types.ts'
import { floorBox, rect, spawnAt } from '../../../src/designer/generators/scene.ts'
import { REWARD } from '../../../src/designer/task/settings.ts'
import { ACCENT, createLooks, defineDesign, endTrial, go, GREY, startTimer, startTrial, when } from '../helpers.ts'
import { ball, column } from '../worlds.ts'

const BLACK = '#000000'

const task: Task = {
  variables: {
    pulseMs: { initial: 70, setting: { ...REWARD, label: 'Length of a pulse' } },
    pulses: { initial: 100, setting: { label: 'Number of pulses', min: 1, max: 500 } },
    intervalS: { initial: 0.5, setting: { label: 'From one pulse to the next', unit: 's', min: 0.2, max: 5 } },
    asked: { initial: 0 },
  },
  stateMachine: {
    initial: 'holdTheCup',
    states: {
      holdTheCup: {
        entry: [{ display: 'blank' }, { freeze: true }, startTimer('cup', 3)],
        on: { 'timer:cup': [go('pulse')] },
      },
      pulse: {
        entry: [
          startTrial, { reward: { durationMs: { var: 'pulseMs' } } }, { set: { asked: { add: 1 } } },
          startTimer('next', { var: 'intervalS' }),
        ],
        on: {
          'timer:next': [
            when({ var: 'asked', lt: { var: 'pulses' } }, 'pulse', endTrial('pulse')),
            go('lastDrop', endTrial('pulse')),
          ],
        },
      },
      lastDrop: {
        entry: [startTimer('close', 2)],
        on: { 'timer:close': [{ do: [{ endSession: {} }] }] },
      },
    },
  },
}

export default defineDesign({
  id: 'valve-calibration',
  title: 'Valve calibration',
  lead: 'No animal: 100 pulses of the valve, one every half second, into a cup that you hold under the spout.',
  about: 'The first pulse comes after 3 s, and the session ends by itself. Weigh the water in mg and divide by the '
    + 'number of pulses that the record counts as done: that is how many \u00b5l one pulse gives. Write [ms, \u00b5l] '
    + 'into calibration.valve.points of the rig file. The ball has to be connected, because its samples are the clock. '
    + 'The rig refuses a pulse that is longer than its maxPulseMs, and what goes beyond its maxTotalMsPerSession in all. '
    + 'After every pulse the valve stays closed for its minIntervalMs: a pulse that comes too soon waits, for 1 s at '
    + 'most, and is refused after that.',
  family: 'For the rig',
  words: ['calibrate', 'water', 'reward size', 'microlitres', 'microliters', 'solenoid', 'weigh', 'spout', 'volume'],
  picture: { from: [0.6, 0.55, 1], to: [0, 0, 0] },
  build() {
    const looks = createLooks()
    looks.material('floor', { kind: 'plain', color: BLACK })
    looks.material('cup', { kind: 'plain', color: GREY.chalk })
    looks.material('water', { kind: 'plain', color: ACCENT.reward })
    return {
      worlds: {
        black: {
          fall: 'none',
          environment: { background: BLACK },
          textures: looks.textures, materials: looks.materials,
          objects: [
            floorBox('floor', rect(-15, -15, 15, 15), 'floor'),
            column('cup', [0, 6], 4, 7, 'cup'),
            ball('drop', [0, 6], 1, 'water', { on: 11 }),
          ],
          spawns: { start: spawnAt(0, -6) },
        },
      },
      task,
      images: looks.images,
      version: '1.1',
    }
  },
})
