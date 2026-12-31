// A small T-maze for the designer's core tests: walls, a tilted panel, a turned group in a group,
// zones, spawns, lights, shared materials and a task that names zones, spawns and states.
import type { ExperimentFile } from '../../../../src/experiment/types.ts'

export const fixture = (): ExperimentFile => ({
  format: 'three-maze-experiment',
  version: '1.0',
  meta: { title: 'Fixture' },
  units: { length: 'cm' },
  worlds: {
    maze: {
      fall: 'none',
      textures: { stripes: { image: 'assets/stripes.png', period: [4, 4] } },
      materials: { grey: { color: '#808080' }, cue: { texture: 'stripes' } },
      lights: [{ type: 'ambient', intensity: 0.5 }, { type: 'point', position: [0, 20, -10] }],
      objects: [
        { type: 'box', id: 'floor', size: [40, 1, 100], position: [0, -0.5, 0], material: 'grey' },
        { type: 'wall', id: 'leftWall', from: [-5.5, 0], to: [-5.5, -100], height: 10, material: 'cue' },
        { type: 'wall', id: 'rightWall', from: [5.5, 0], to: [5.5, -100], height: 10, base: 2, thickness: 2 },
        {
          type: 'group', id: 'arm', position: [10, 0, -20], yaw: 90, children: [
            { type: 'box', id: 'armFloor', size: [10, 1, 20], position: [0, -0.5, -5] },
            { type: 'wall', id: 'armWall', from: [0, 0], to: [0, -10], height: 10 },
            { type: 'group', id: 'cues', position: [1, 2, 3], yaw: 30, children: [
              { type: 'plane', id: 'panel', size: [8, 6], position: [0, 5, 0], rotation: [20, 10, 5], material: 'cue' },
              { type: 'cylinder', id: 'pillar', radius: 2, height: 12, position: [4, 6, 1] },
            ] },
          ],
        },
        { type: 'sphere', id: 'ball', radius: 3, position: [0, 3, -50], collider: 'none' },
      ],
      spawns: { start: { position: [0, 0, -5] }, second: { position: [3, 0, -30], heading: 90 } },
      zones: { goalLeft: { position: [-10, 5, -90], size: [10, 10, 12] }, goalRight: { position: [10, 5, -90], size: [10, 10, 12], yaw: 30 } },
    },
  },
  initialWorld: 'maze',
  task: {
    stateMachine: {
      initial: 'run',
      states: {
        run: {
          entry: [{ trial: 'start' }],
          on: { 'enter:goalLeft': [{ do: [{ reward: { durationMs: 70 } }], goto: 'iti' }], 'exit:goalLeft': [{ goto: 'iti' }] },
        },
        iti: { entry: [{ teleport: 'second' }, { timer: { start: 'iti', duration: 2 } }], on: { 'timer:iti': [{ goto: 'run' }] } },
      },
    },
  },
})
