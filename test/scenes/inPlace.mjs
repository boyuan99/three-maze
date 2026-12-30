// The experiment of the ways `around` and `slowly` of ./smoke.mjs, made of that of the way `worlds`: the same three
// tracks, but the world changes twice on the way, around the ball, which keeps its place and runs on. It is red to the
// first zone, green to the second, which fades to blue, and from the goal the ball goes back to the start of the red one.
// Every time the last of these changes is a plain one, so both kinds are in one session.

/** Trials after which the task ends the session */
export const LAPS = 4

const next = { param: 'next' }
const around = (more = {}) => ({ do: [{ switchWorld: { world: next, keep: 'pose', ...more } }] })
const zone = z => ({ position: [0, 4, z], size: [12, 8, 10] })
const done = [{ reward: { durationMs: 40 } }, { trial: { end: 'rewarded' } }]

/** @param {any} tracks the content of three-tracks.experiment.json; it stays as it is */
export function inPlace (tracks) {
  const file = structuredClone(tracks)
  file.meta = { title: 'Three tracks around the ball', description: 'For the smoke test of the v1 scene (test/scenes/inPlace.mjs).' }
  for (const world of Object.values(file.worlds)) Object.assign(world.zones, { first: zone(-25), second: zone(-50) })
  file.task = {
    variables: { laps: { initial: 1 } },
    stateMachine: {
      initial: 'run',
      states: {
        run: {
          entry: [{ trial: 'start' }],
          on: {
            'enter:first': [around()],
            'enter:second': [around({ transition: { type: 'fade', duration: 0.6, color: '#e0b040', motion: 'continue' } })],
            'enter:goal': [
              { if: { var: 'laps', ge: LAPS }, do: [...done, { endSession: {} }] },
              { do: [...done, { set: { laps: { add: 1 } } }, { switchWorld: { world: next } }], goto: 'run' }
            ]
          }
        }
      }
    }
  }
  return file
}
