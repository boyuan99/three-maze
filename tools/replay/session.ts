// Runs the session of a folder again (docs/data-format-v1.md, section 12): its samples, its experiment and what an
// operator did, through the code of the motion worker; and holds every pose, event and trial that comes of it
// against the record, bit for bit. What it finds is said in words.
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import type { EventData } from '../../src/protocol/linkTypes.ts'
import { startAgain } from './again.ts'
import type { Again, Said } from './again.ts'
import { checkFolder } from './check.ts'
import { isWhole, readFolder, Refusal } from './folder.ts'
import type { SessionFolder, SessionRecord } from './folder.ts'
import { askedIn, eventIn } from './operator.ts'
import { compileAgain, describeHosts, otherElectron } from './programs.ts'
import type { Programs } from './programs.ts'
import { createTrials, isLater } from './recorder.ts'
import { isSamePose, readSteps, readTrials, trialsWithTheirWater } from './rows.ts'
import type { Pose, Step, Steps } from './rows.ts'
import { apart, isEqual, many, shown } from './words.ts'

/** The samples that go to the motion worker at a time */
const CHUNK = 500

/** The first difference of its kind in words, the sample it belongs to, and how many there are */
interface Finding { seq: number, text: string, count: number }

interface Comparison {
  /** What was read of the samples */
  steps: Steps
  found: Partial<Record<'pose' | 'row' | 'event' | 'operator' | 'trial', Finding>>
  /** How many poses, events and trials there are, in the record or in the replay */
  all: { pose: number, event: number, trial: number }
  /** The farthest that the agent is from where it was, cm */
  farthest: number
  /**
   * The last sample that events.jsonl says anything of, if more lines may have followed. What an operator did
   * after it is not known
   */
  logEndsAt: number | null
  /**
   * What one file of a session that was cut off has, and another one does not have any more: samples without a
   * pose, poses without a sample, and so on
   */
  tails: { sample: number, pose: number, event: number, trial: number }
}

/** The runtime was killed, or is still at it: its files end where they were written to last */
const isCutOff = ({ status }: SessionRecord): boolean => status === 'running' || status === 'crashed'

const poseOf = ({ world, pose }: Extract<Said, { type: 'pose' }>): Pose => ({
  seq: pose.seq, epoch: pose.epoch, t_dev_us: pose.t_dev_us, x_cm: pose.x, feet_y_cm: pose.feet_y, z_cm: pose.z,
  yaw_rad: pose.yaw, contact: Number(pose.contact), airborne: Number(pose.airborne), world,
})

async function runAndCompare({ dir, record, events: log }: SessionFolder, { experiment, eyeHeight }: Programs): Promise<Comparison> {
  // The walker of a rehearsal speaks for itself, and is not there when its samples are run again
  const recorded = log.filter(({ said: { src, kind } }) => (src === 'motion' && kind !== 'walker') || src === 'task')
  const asked = askedIn(log, recorded)
  let again: Again
  try {
    again = startAgain(experiment, eyeHeight, record.devices[record.rig.bindings.motion]?.seq_source ?? 'device', asked)
  } catch (error) {
    throw new Refusal(`The session cannot begin with this version of three-maze: ${(error as Error).message}`)
  }

  const steps = readSteps(dir, recorded), trials = createTrials(), rows = readTrials(dir)
  const found: Comparison['found'] = {}, tails = { sample: 0, pose: 0, event: 0, trial: 0 }
  let poses = 0, events = 0, farthest = 0, lastPose: number | null = null
  /**
   * The runtime heard no more of a worker that had gone, or was not waited for any longer. Its pose of a sample
   * comes before the events of it, so the last of these can be missing
   */
  const wasCutOff = (record.alarms ?? []).some(({ data }) => ['last_poses_missing', 'scene_gone', 'scene_cut_off'].includes(data.code ?? ''))
  const unsaid: EventData[] = []
  const find = (kind: keyof typeof found, seq: number, text: () => string) => {
    const known = found[kind]
    if (known) known.count++
    else found[kind] = { seq, text: text(), count: 1 }
  }
  /** The last lines of a file can be lost: the runtime was killed, or the disk was full */
  const endsEarly = (file: string) => !isWhole(record, file)
  /** Nothing could come of a sample that is not there any more */
  const isBehind = (seq: number) => endsEarly('samples.tsv') && isLater(seq, steps.last)

  function comparePose({ seq, then }: Step, now: Pose | null): void {
    if (typeof then === 'string') {
      if (!now) return
      if (then === 'end' && endsEarly('pose.tsv')) tails.sample++
      else find('row', seq, () => `pose.tsv has no row for sample ${seq}, although the session went on.`)
      return
    }
    poses++
    lastPose = seq
    if (now && isSamePose(then.pose, now)) return
    find('pose', seq, () => `pose.tsv, line ${then.line}, sample ${seq}: `
      + `${now ? apart(then.pose, now) : `no pose comes now: ${again.fault ?? 'the worker leaves this sample out'}`}.`)
    if (now?.world === then.pose.world) {
      const [x, y, z] = (['x_cm', 'feet_y_cm', 'z_cm'] as const).map(name => now[name] - then.pose[name])
      farthest = Math.max(farthest, Math.hypot(x!, y!, z!))
    }
  }

  function compareEvent(now: EventData): void {
    trials.event(now)
    const line = recorded[events++]
    if (!line) {
      if (endsEarly('events.jsonl')) tails.event++
      else unsaid.push(now)
      return
    }
    const then = eventIn(line)
    if (isEqual(then, now)) return
    const isOther = then.kind !== now.kind || then.seq !== now.seq
    find('event', isLater(then.seq, now.seq) ? now.seq : then.seq, () => `events.jsonl, line ${line.line}: `
      + (isOther ? `${then.kind} at sample ${then.seq} then, ${now.kind} at sample ${now.seq} now.`
        : `${then.kind} at sample ${then.seq} has ${apart(then, now)}.`))
  }

  async function run(batch: readonly Step[]): Promise<void> {
    let at = 0
    for (const said of await again.give(batch.map(({ sample }) => sample))) {
      if (said.type === 'event') compareEvent(said.event)
      else if (said.type === 'refused') {
        const { action, seq, line } = asked[said.asked]!
        find('operator', seq, () => `events.jsonl, line ${line}: what an operator had done at sample ${seq}, `
          + `${shown(action)}, is refused now: ${said.reason}`)
      } else {
        while (batch[at]!.seq !== said.pose.seq) comparePose(batch[at++]!, null)
        comparePose(batch[at++]!, poseOf(said))
      }
    }
    while (at < batch.length) comparePose(batch[at++]!, null)
  }

  let batch: Step[] = []
  for (const step of steps) {
    batch.push(step)
    if (batch.length < CHUNK) continue
    await run(batch)
    batch = []
  }
  await run(batch)

  const lacksLastWords = wasCutOff && unsaid.length > 0 && unsaid.every(({ seq }) => seq === lastPose)
  if (lacksLastWords) tails.event += unsaid.length
  else for (const { kind, seq } of unsaid) find('event', seq, () => `events.jsonl ends before ${kind} at sample ${seq}.`)
  for (const { line, pose: { seq } } of steps.strays) {
    if (isBehind(seq)) tails.pose++
    else find('row', seq, () => `pose.tsv, line ${line}: samples.tsv has no row for sample ${seq}.`)
  }
  for (const { line, said: { kind, seq } } of recorded.slice(events)) {
    if (isBehind(seq)) tails.event++
    else find('event', seq, () => `events.jsonl, line ${line}: ${kind} at sample ${seq} does not come now.`)
  }
  const watered = trialsWithTheirWater(dir, rows), isWaterKnown = isCutOff(record) || !endsEarly('commands.jsonl')
  for (const [trial, now] of trials.rows) {
    const then = rows.get(trial)
    if (!then) {
      if (endsEarly('trials.tsv') || (lacksLastWords && now.start_seq === lastPose)) tails.trial++
      else find('trial', now.start_seq, () => `trials.tsv has no row for trial ${trial}.`)
      continue
    }
    if (then.row.end_seq !== null && isBehind(then.row.end_seq)) continue // it had not ended by the last sample
    if (lacksLastWords && then.row.end_seq === null && now.end_seq === lastPose) { // nor had anybody heard that it had
      tails.trial++
      continue
    }
    // Whether an operator's water counts as a part in the trial, the runtime alone can say: it knows what came of it
    const isWatered = watered.has(trial) || !isWaterKnown
    const differs = apart(then.row, { ...now, operator: now.operator || (then.row.operator && isWatered) })
    if (differs) find('trial', now.start_seq, () => `trials.tsv, line ${then.line}: trial ${trial} has ${differs}.`)
  }
  for (const [trial, { line, row }] of rows) {
    if (trials.rows.has(trial) || isBehind(row.start_seq)) continue
    find('trial', row.start_seq, () => `trials.tsv, line ${line}: trial ${trial} does not come now.`)
  }
  return {
    steps, found, tails, farthest,
    logEndsAt: endsEarly('events.jsonl') ? log.reduce<number | null>((last, { said: { seq } }) => seq ?? last, null) : null,
    all: { pose: poses, event: Math.max(events, recorded.length), trial: Math.max(trials.rows.size, rows.size) },
  }
}

// ---- in words ----

export interface Report {
  /** The run gives every pose, event and trial of the record, and the folder is as the session left it */
  isSame: boolean
  /** What there is to say, a line for each thing; the first names the session */
  lines: string[]
}

const HOW_IT_ENDED: Record<SessionRecord['status'], (reason: string | null) => string> = {
  complete: () => 'complete', aborted: reason => `aborted (${reason?.replace(/\.$/, '')})`,
  crashed: () => 'cut off when its runtime was killed',
  running: () => 'still open, or cut off when its runtime was killed',
}

/** Runs one session again. Throws a Refusal if the folder does not have what that takes. */
export async function replay(dir: string): Promise<Report> {
  const folder = readFolder(dir), { record } = folder
  await RAPIER.init()
  const programs = compileAgain(folder)
  const { steps, found, all, farthest, tails, logEndsAt } = await runAndCompare(folder, programs)
  const troubles = [...checkFolder(folder), ...programs.contradictions]

  const name = path.basename(dir), { samples, lost, gaps, unmoved } = steps
  const lines = [`${name}${name === record.session ? '' : `, session ${record.session}`}: ${programs.experiment.id}, `
    + `${HOW_IT_ENDED[record.status](record.abort_reason)}. ${many(samples, 'sample')}`
    + `${lost ? `, and ${lost} lost in ${many(gaps, 'gap')}` : ''}.`]
  const findings = Object.entries(found), isRunSame = findings.length === 0
  if (isRunSame) {
    lines.push(`The same, bit for bit: ${many(all.pose, 'pose')}, ${many(all.event - tails.event, 'event')} `
      + `and ${many(all.trial - tails.trial, 'trial')}.`)
  } else {
    // A trial has only its beginning; what makes it another one comes later, with a pose or an event
    const [one, ...others] = findings.some(([kind]) => kind !== 'trial') ? findings.filter(([kind]) => kind !== 'trial') : findings
    const first = others.reduce((least, [, { seq }]) => (isLater(least, seq) ? seq : least), one![1].seq)
    lines.push(`NOT THE SAME: the first difference is at sample ${first}.`, ...findings.map(([kind, { text, count }]) => {
      if (kind === 'row' || kind === 'operator') return count === 1 ? text : `${text} There are ${count} of these.`
      const how = kind === 'pose' && farthest > 0 ? `, by up to ${Number(farthest.toPrecision(2))} cm` : ''
      return `${text} ${count} of ${many(all[kind as keyof typeof all], kind)} ${count === 1 ? 'differs' : 'differ'}${how}.`
    }))
    if (logEndsAt !== null && isLater(first, logEndsAt)) {
      lines.push(`That is behind the end of events.jsonl, at sample ${logEndsAt}: what an operator did after it is not known, and can be the reason.`)
    }
    const electron = otherElectron(record)
    if (electron && !troubles.length) {
      lines.push(`The session ran in Electron ${electron}, whose sine can have another last digit than that of this program.`
        + ' npm.cmd run replay -- --electron <folder> uses the Electron that is installed here.')
    }
  }
  if (troubles.length) lines.push(`${isRunSame ? 'But the' : 'The'} folder is not as the session left it:`, ...troubles)
  if (unmoved) lines.push(`${many(unmoved, 'sample has', 'samples have')} no pose in the record, and ${unmoved === 1 ? 'was' : 'were'} not run again.`)
  const left = Object.entries(tails).flatMap(([what, n]) => (n ? [many(n, what)] : []))
  if (left.length) lines.push(`Its files do not all end at the same moment. What only one of them has was not compared: ${left.join(', ')}.`)
  const cutShort = Object.entries(record.recording?.files ?? {}).filter(([file]) => !isWhole(record, file))
  if (cutShort.length) {
    lines.push(`Not all lines could be written: ${cutShort.map(([file, { rows, dropped }]) =>
      `${file} lacks ${dropped ? `${dropped} of ${rows}` : 'perhaps the last ones'}`).join(', ')}. `
      + 'Without a hash of such a file, a change in what a replay does not use cannot be noticed.')
  }
  if (isCutOff(record)) lines.push('Its runtime wrote no hashes of the files, so a change in what a replay does not use cannot be noticed.')
  lines.push(programs.said, describeHosts(record))
  return { isSame: isRunSame && !troubles.length, lines }
}
