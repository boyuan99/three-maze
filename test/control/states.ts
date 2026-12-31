// Every state of the control window behind an address: page.html#state=running, with &theme=dark, and &still for time that stands. states.html
// lists them, and pictures.mjs takes their pictures. Who draws a page has its states in a file of its own.
import type { State } from './state.ts'
import { REST_STATES } from './states/rest.ts'
import { REST_V1_STATES } from './states/restV1.ts'
import { SERIAL_STATES } from './states/serial.ts'
import { SESSION_STATES } from './states/session.ts'
import { V1_STATES } from './states/v1.ts'
import { VALVE_STATES } from './states/valve.ts'

export { REST } from './states/play.ts'
const all = [REST_STATES, REST_V1_STATES, SESSION_STATES, V1_STATES, SERIAL_STATES, VALVE_STATES].flatMap(Object.entries<State>)
export const STATES: Record<string, State> = Object.fromEntries(all)
// The later one would stand in the place of the other, and nobody would miss that
const twice = all.map(([name]) => name).filter((name, i, names) => names.indexOf(name) !== i)
if (twice.length) throw new Error(`Several states are called ${twice.join(', ')}`)
