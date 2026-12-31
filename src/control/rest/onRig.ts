// What a start of an experiment of v1 would open and give, by the rig file that is chosen for all of them: the words of three cells beside the
// picture (cells.ts has those of v0.3), and what speaks against a start for the line above. Plain functions; nothing is opened for them. The file
// was read by the checker of the rig runtime (electron/rig.cjs), and the experiment says how much water it asks for (src/console/rewards.ts).
//
// What the animal would not get is told here, and not by the first reward that it has earned.
import type { SessionRecord } from '../../console/records.ts'
import { pulseFor } from '../../console/rewards.ts'
import type { Pulse, Size, Sizes } from '../../console/rewards.ts'
import type { Look } from '../../console/voice.ts'
import { fileOf, listed, plural, thousands } from '../../console/words.ts'
import type { Port } from '../../console/words.ts'
import type { OwnOfPc, Rig, RigWater } from '../../electron.d.ts'
import { CHOOSE_FOLDER, lastFileIn, NOT_YET, portCell, room, tapWords } from './cells.ts'
import type { Before, CellWords } from './cells.ts'
import { canWrite } from './descriptions.ts'

/** What is known before a start */
export interface OnRig extends Pick<Before, 'ports' | 'monitor' | 'tries' | 'valveOpen' | 'waterShutAt' | 'now'> {
  /** null if none is chosen, undefined until somebody has looked */
  rig: Rig | null | undefined
  /** null if nobody can read the experiment */
  rewards: Sizes | null
  /** The newest first */
  records: readonly SessionRecord[]
}

const whatOf = (rig: Rig, role: string) => rig.devices.find(one => one.role === role)?.what ?? null
const isPretended = (rig: Rig, role: string): boolean => whatOf(rig, role) === 'simulated'
/** 'COM5' of 'port COM5, profile v1' */
const portIn = (what: string | null): string | null => /^port ([^,]+)/.exec(what ?? '')?.[1] ?? null
const isThere = (port: string, ports: readonly Port[]): boolean => ports.some(({ name }) => name === port)
/** 'Dev1/ao0' of 'device Dev1, channel ao0' */
const outputIn = (what: string | null): string | null => /^device ([^,]+), channel (.+)$/.exec(what ?? '')?.slice(1).join('/') ?? null
/** What holds of that which can be chosen for this PC, by its names alone; null for what this rig has not */
export const namesOn = (rig: Rig | null | undefined): Record<OwnOfPc, string | null> =>
  ({ dataFolder: rig?.dataRoot ?? null, ballPort: rig ? portIn(whatOf(rig, 'motion')) : null, waterOutput: rig ? outputIn(whatOf(rig, 'reward')) : null })
/** The port of the ball, if another device has it as well, and what that is: with it no session begins. Else, and of one device that is both, null */
function sharedPort({ devices }: Rig): { port: string, other: string } | null {
  const ball = devices.find(({ role }) => role === 'motion'), port = portIn(ball?.what ?? null)
  // Windows calls COM6 by \\.\com6, too
  const plain = (its: string | null) => its?.replace(/^\\\\\.\\/, '').toUpperCase(), other = port !== null && devices.find(({ name, what }) => name !== ball!.name && plain(portIn(what)) === plain(port))
  return other ? { port: port!, other: other.role === 'lick' ? 'lick sensor' : 'valve' } : null
}

// ---- what speaks against a start ----

/** Without a rig file, or with one that has a mistake, no session begins, and nothing is known of ball, valve and folder */
export function troubleOf(rig: Rig | null): Look['trouble'] {
  if (!rig) return { tone: 'warned', text: 'No rig file is chosen', why: 'It says where the ball, the valve and the data are.' }
  const { length: many } = rig.problems, shared = sharedPort(rig)
  if (many && shared) return { tone: 'bad', text: 'Two devices on one port', why: `The ball and the ${shared.other} are both on ${shared.port}, and only one of them can open it.`, isOfPort: true }
  return many ? { tone: 'bad', text: 'The rig file is wrong', why: `${plural(many, 'mistake')} in ${fileOf(rig.path)}` } : null
}
const isFull = ({ folder, roomNeeded }: Rig): boolean => typeof roomNeeded === 'number' && typeof folder?.freeBytes === 'number' && folder.freeBytes < roomNeeded

export function lookAt(rig: Rig | null, ports: readonly Port[] | null, rewards: Sizes | null = null): Look {
  const trouble = troubleOf(rig)
  if (!rig || trouble) return { port: null, ports, canWrite: null, trouble }
  const { dataRoot = null, folder = { isThere: null, canWrite: null, freeBytes: null } } = rig, all = rig.devices.flatMap(({ what }) => portIn(what) ?? [])
  return {
    // Of several that which is not there. A start opens them all
    port: all.find(port => ports && !isThere(port, ports)) ?? all[0] ?? null, ports, canWrite: folder.isThere && folder.canWrite === null ? null : canWrite({ path: dataRoot, ...folder }), isPretended: isPretended(rig, 'motion') && !all.length, isFull: isFull(rig),
    isDry: !!rig.water && !isPretended(rig, 'reward') && !!rewards?.sizes.length && rewards.sizes.every(size => pulseFor(size, rig.water!).why)
  }
}
/** A session would begin, but not as one thinks: something of it is only simulated, or the animal would not get all of its water */
export function isOdd(rig: Rig | null | undefined, rewards: Sizes | null): boolean {
  if (!rig || rig.problems.length) return false
  return !rig.water || rig.devices.some(({ role }) => isPretended(rig, role)) || !!rewards?.sizes.some(size => pulseFor(size, rig.water!).why)
}

// ---- the cells ----

export function ballOn({ rig, ...before }: OnRig): CellWords {
  if (rig === undefined) return NOT_YET
  if (!rig) return { value: null, tone: 'warned', more: 'The rig file says which one it is.' }
  const shared = sharedPort(rig)
  if (rig.problems.length && shared) return { value: shared.port, tone: 'bad', more: `The ${shared.other} has this port, too. Choose another one here.` }
  if (rig.problems.length) return { value: null, tone: 'bad', more: `${fileOf(rig.path)} cannot be used.`, act: { run: 'problems', label: 'Read why' } }
  if (isPretended(rig, 'motion')) return { value: 'Simulated', tone: 'warned', more: 'No ball is read: whatever turns it does not move the animal.' }
  const what = whatOf(rig, 'motion'), port = portIn(what)
  if (port === null) return { value: what, more: 'Whether it answers shows at the start.' }
  const cell = portCell(port, before)
  // The name of the rig stands beside it, and leaves no room for words
  return cell.value === port ? cell : { ...cell, value: port, more: `It is not there. ${cell.more}` }
}

/** '70 ms', '1.5 s' */
export const long = (ms: number): string => ms < 1000 ? `${ms} ms` : `${Math.round(ms) / 1000} s`
/** As far as somebody can measure it: '4.7 \u00b5l', '13 \u00b5l' */
const volume = (ul: number): string => `${Number(ul.toPrecision(2))} \u00b5l`
const inWords = (size: Size): string => 'ms' in size ? long(size.ms) : `${size.ul} \u00b5l`
/** '70 ms', '40 to 80 ms', '40 ms and 4 \u00b5l' */
export function sizesInWords({ sizes }: Sizes): string {
  const units = [sizes.filter(one => 'ms' in one), sizes.filter(one => 'ul' in one)].filter(those => those.length)
  return listed(units.map((those) => {
    const [least, most] = [inWords(those[0]!), inWords(those.at(-1)!)], unit = least.split(' ')[1]
    return those.length === 1 ? least : most.endsWith(` ${unit}`) ? `${least.split(' ')[0]} to ${most}` : `${least} to ${most}`
  }))
}
/** Why a pulse is refused, for a person who can change the experiment or the rig file */
function whyRefused({ why }: Pulse, { limits, points }: RigWater): string {
  return {
    calibration: 'Nobody has measured how much water this valve gives, and the experiment asks for it in \u00b5l',
    beyond: `This valve is measured from ${points?.[0]?.[1]} to ${points?.at(-1)?.[1]} \u00b5l only`,
    long: `This rig allows ${long(limits.maxPulseMs)} at once`,
    total: `This rig allows ${long(limits.maxTotalMsPerSession)} in a session`,
    short: 'No valve opens for so short a time', '': ''
  }[why]
}

/** What one reward is by the experiment, and what the rig makes of it */
export function waterOn({ rig, rewards, ports, ...before }: OnRig): CellWords {
  const value = rewards?.sizes.length ? sizesInWords(rewards) : null, first = tapWords(before)
  if (first) return { value, ...first }
  if (!rewards) return NOT_YET
  if (!rig || rig.problems.length) return { value, tone: 'waits', more: `${value ? 'a reward by the experiment; ' : ''}the rig file says which valve there is` }
  const { water } = rig
  if (!water) return { value: 'No valve', tone: 'warned', more: 'This rig has none: rewards are recorded, and the animal gets nothing.' }
  if (isPretended(rig, 'reward')) return { value: value ?? 'none', tone: 'warned', more: 'The valve is only simulated: rewards are recorded, and the animal gets nothing.' }
  const { limits: { maxPulseMs, minIntervalMs, maxTotalMsPerSession }, points, date } = water, what = whatOf(rig, 'reward'), port = portIn(what)
  const cell = { value: value ?? 'none', aside: port ?? outputIn(what) ?? what ?? '' }
  if (port !== null && ports && !isThere(port, ports)) return { ...cell, tone: 'warned', more: `The valve is on ${port}, which is not there. Is its cable in?` }
  const allows = `The rig allows ${long(maxPulseMs)} at once, ${long(minIntervalMs)} apart, ${long(maxTotalMsPerSession)} a session`.replace(/(\d) (m?s)\b/g, '$1\u00a0$2')
  if (!value) return { ...cell, more: `The task gives none by itself. ${allows}.` }

  const pulses = rewards.sizes.map(size => ({ size, ...pulseFor(size, water) })), refused = pulses.filter(({ why }) => why)
  if (refused.length) {
    const those = refused.length === pulses.length ? 'gets nothing' : `does not get those of ${listed(refused.map(({ size }) => inWords(size)))}`
    return { ...cell, tone: 'warned', more: `${whyRefused(refused[0]!, water)}: the animal ${those}.` }
  }
  // In the other unit, too, if somebody has measured the valve
  const [{ size, ms, ul }] = pulses as [typeof pulses[number]], other = pulses.length > 1 || !points ? '' : 'ul' in size ? long(ms!) : ul === null ? '' : volume(ul)
  const count = thousands(Math.floor(maxTotalMsPerSession / Math.max(...pulses.map(one => one.ms!))))
  return {
    ...cell,
    more: [
      `a reward${other && `, ${other}${date ? ` as of ${date}` : ''}`}${rewards.isOpen ? '; the task works out more' : ''}.`,
      `${allows}${rewards.isOpen ? '' : `: ${pulses.length > 1 ? `${count} of the largest` : `${count} of them`}`}.`
    ].join(' ')
  }
}

/** For how long at most the line of the valve can be flushed now, ms; null if nobody can: the rig file does not allow it, there is no real valve, or
 *  its water is shut off by hand */
export function longestFlush({ rig, ports, valveOpen, waterShutAt }: OnRig): number | null {
  if (!rig?.water || rig.problems.length || valveOpen || waterShutAt !== null || isPretended(rig, 'reward')) return null
  const port = portIn(whatOf(rig, 'reward'))
  return port !== null && ports && !isThere(port, ports) ? null : rig.water.flushMs
}

/** '1.3 GB', where two of them are compared */
const closer = (bytes: number): string => bytes < 1e9 ? room(bytes) : `${(bytes / 1e9).toFixed(1)} GB`
export function dataOn({ rig, records }: OnRig): CellWords {
  if (!rig || rig.problems.length) return NOT_YET
  const { dataRoot: value = null, folder, roomNeeded } = rig, last = lastFileIn(records, value), { isThere = null, freeBytes = null } = folder ?? {}
  if (folder?.canWrite === false) return { value, tone: 'warned', more: 'It cannot be written to. Is its disk there, and not full?', act: CHOOSE_FOLDER }
  if (isFull(rig)) return { value, tone: 'warned', more: `Only ${closer(freeBytes!)} are free on its disk, and a session begins with ${closer(roomNeeded!)} or more.`, act: CHOOSE_FOLDER }
  const aside = freeBytes === null ? '' : `${room(freeBytes)} free`
  if (last) return { value, aside, more: 'the last session is in ', file: fileOf(last) }
  return { value, aside, more: isThere === null ? 'its disk has not answered yet' : isThere ? 'no session is in it yet' : 'it is not there yet: the start makes it' }
}
