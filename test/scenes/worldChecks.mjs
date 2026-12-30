// What the records of a session with several worlds must say of them (docs/data-format-v1.md, section 11),
// each table held against the others, and the pictures of the stimulus against the frame log. Pure: the
// tables and logs come from the session folder (readSession() in ./smoke.mjs), a table's cells as text, and
// every check gives a line for what does not fit; none means that all of it does.
//
// - Where the agent was. Every arrival (teleport_applied) begins an epoch and names its world; a
//   world_switch right before it says that this is another one, and what is seen of the change. The poses,
//   the frames, the other events and the trials must all agree with that.
// - Where the agent stayed while the world changed around it (a world_switch without a spawn): from the sample
//   of the switch on, the poses that a frame lies between are of the new epoch, and a fade shows the old world
//   with them until half time. And the picture goes on: no frame stands at that sample once the next is there.
// - When a change was seen. The first frame of the new world is due with the first pose there, or at half
//   time of a fade. The host has that pose a few milliseconds after the runtime got its sample, so the
//   receipt of the sample is compared with the time of the frame, on the wall clock, which both know. What
//   counts is the frames in between: a computer that stands still for a moment draws none.
// - What was seen. A picture has the rAF timestamp of its frame, so frames.tsv says what must be on it: a
//   world, the colour of a transition, or so much of the one over the other.
// - What an operator did, who held the agent for a moment and put it back to the start of its world, with
//   the screen black in between. Nothing else moves then, so its pictures are alike as long as it stands at
//   one place.

/** Frames that may show the old world after the new one was due; the smooth mode's delay alone takes one */
export const FEW_FRAMES = 3
/** A pose is at the render host so long after the runtime has got its sample, ms, unless the computer is busy */
const ON_ITS_WAY_MS = 15

/** One line for all rows that are wrong in the same way, about the first of them */
function wrong (rows, isWrong, describe) {
  const found = rows.filter(isWrong)
  return found.length ? [`${describe(found[0])}${found.length > 1 ? ` (${found.length} such)` : ''}`] : []
}

/** The events of the motion worker, in the order it sent them */
const told = events => events.filter(({ src }) => src === 'motion' || src === 'task')

/** Whether a zone was left because the agent was put elsewhere: the event is of the world before */
const isLeft = ({ data = {} }) =>
  (data.cause ?? 'move') !== 'move' && (data.edge === 'exit' || /^exit:/.test(data.event))

/** Whether the events, poses, frames and trials agree in which world the agent was, and when */
export function checkWorlds ({ poses, events, trials, frames }, initialWorld) {
  const said = told(events), failures = []
  /** The world of every epoch, and the last sample before it */
  const epochs = [{ world: initialWorld, after: -1 }]
  said.forEach(({ kind, seq, epoch, world, data }, i) => {
    const { world: here } = epochs.at(-1), next = said[i + 1]
    if (kind === 'world_switch') {
      const { from, to, spawn } = data
      const isRight = from === here && next?.kind === 'teleport_applied' && next.seq === seq && next.world === to
        && next.data.spawn === spawn
      if (!isRight) failures.push(`the switch from ${from} to ${to} at sample ${seq} does not lead from ${here} to there`)
    } else if (kind === 'teleport_applied') {
      if (epoch !== epochs.length) failures.push(`epoch ${epoch} begins at sample ${seq}, after epoch ${epochs.length - 1}`)
      if (world !== here && said[i - 1]?.kind !== 'world_switch') {
        failures.push(`the agent comes to ${world} at sample ${seq} without a switch`)
      }
      epochs.push({ world, after: seq })
    }
  })
  const epochAt = seq => epochs.findLastIndex(({ after }) => seq > after)
  /** The switches that kept the agent's place, by the epoch that began with them */
  const kept = new Map(said.filter(({ kind, data }) => kind === 'world_switch' && data.spawn === undefined)
    .map(({ seq, epoch, t_dev_us: us, data: { from, transition } }) =>
      [epoch + 1, { seq: String(seq), from, half: transition.type === 'fade' ? us + transition.duration_us / 2 : us }]))

  failures.push(...wrong(said.filter(({ kind }) => kind !== 'trial_end'),
    event => event.world !== epochs[event.epoch - (isLeft(event) ? 1 : 0)]?.world,
    ({ kind, seq, epoch, world }) => `${kind} at sample ${seq} names ${world} in epoch ${epoch}`))
  failures.push(...wrong(poses, ({ seq, epoch, world }) => {
    const right = epochAt(Number(seq))
    return Number(epoch) !== right || world !== epochs[right].world
  }, ({ seq, epoch, world }) => `the pose of sample ${seq} is in ${world}, epoch ${epoch}, where the agent was not then`))

  const poseOf = new Map(poses.map(pose => [pose.seq, pose]))
  const isElsewhere = (seq, { world, epoch, t_dev_us: at }) => {
    if (seq === '') return false
    const pose = poseOf.get(seq), change = kept.get(Number(epoch)), isUnder = change && Number(at) < change.half
    // Of the way from one world into the other the first pose is still of the old epoch
    const isThere = pose?.epoch === epoch || (seq === change?.seq && pose !== undefined)
    return !isThere || world !== (isUnder ? change.from : epochs[Number(epoch)]?.world)
  }
  failures.push(...wrong(frames, row => isElsewhere(row.seq, row) || isElsewhere(row.seq_next, row),
    ({ frame, seq, world }) => `frame ${frame} shows ${world} with a pose of ${poseOf.get(seq)?.world} (sample ${seq})`))

  // A trial is in the world where it started, or to which the agent was sent at that very sample
  const starts = said.filter(({ kind }) => kind === 'trial_start')
  if (trials.length !== starts.length) failures.push(`${starts.length} trials started, and trials.tsv has ${trials.length}`)
  failures.push(...wrong(trials, ({ start_seq: start, world }) => world !== epochs[epochAt(Number(start) + 1)].world,
    ({ trial, world }) => `trials.tsv has trial ${trial} in ${world}, where the agent was not then`))
  failures.push(...wrong(said.filter(({ kind }) => kind === 'trial_end'),
    ({ world, data }) => trials.find(({ trial }) => Number(trial) === data.trial)?.world !== world,
    ({ world, data }) => `trial ${data.trial} ends in ${world}, and trials.tsv says otherwise`))
  return failures
}

/**
 * Whether the animal had every reward that its task asked for, as commands.jsonl, the trials and the valve, which
 * keeps a log of its own, say of each other. `isStopped`: somebody ended the session, which may have cut off the last
 * one; one that its task ends gives that first
 */
export function checkRewards ({ events, commands, trials, valve, record }, isStopped = false) {
  const asked = events.filter(({ kind }) => kind === 'reward')
  const requests = commands.filter(({ kind }) => kind === 'request')
  const outcomes = commands.filter(({ kind }) => kind === 'outcome')
  const failures = []
  const line = (trial, seq, us) => `${trial} at ${seq} for ${us}`
  const wanted = asked.map(({ seq, data }) => line(data.trial, seq, 1000 * data.duration_ms))
  if (!asked.length || requests.map(({ trial, seq, width_us: us }) => line(trial, seq, us)).join() !== wanted.join()) {
    failures.push(`the task asked for ${asked.length} rewards, and commands.jsonl has ${requests.length} requests`)
  }
  const became = new Map(outcomes.map(one => [one.cmd_id, one]))
  // That a busy computer held up one of the two programs is no fault of either. A trial in which that took too long
  // does not count, and gets no more water (protocol/v1/SPEC.md, B2)
  const isVoid = trial => trials.some(({ trial: its, void: why }) => Number(its) === trial && why === 'worker_silent')
  const lost = requests.filter(({ cmd_id: id, width_us: us, trial }, i) => {
    const { outcome, width_us: open } = became.get(id) ?? {}, isLast = i === requests.length - 1
    return !(outcome === 'done' && open === us) && !((isVoid(trial) || (isStopped && isLast)) && ['truncated', 'refused'].includes(outcome))
  })
  if (lost.length || outcomes.length !== requests.length) {
    const { outcome = 'nothing', data } = became.get(lost[0]?.cmd_id) ?? {}
    failures.push(`${lost.length} of ${requests.length} rewards were not given, the first: ${outcome} (${data?.reason})`)
  }
  const widths = rows => rows.map(({ cmd_id: id, width_us: us }) => `${id} for ${us} us`).join(', ')
  const opened = widths(valve.filter(({ event }) => event === 'pulse_off'))
  const said = widths(outcomes.filter(({ width_us: us }) => us !== undefined))
  if (opened !== said) failures.push(`the valve was open: ${opened}; and commands.jsonl has: ${said}`)
  const sum = (rows, name) => rows.reduce((all, row) => all + Number(row[name] ?? 0), 0)
  const [requested, done, us] = ['rewards_requested', 'rewards_done', 'reward_delivered_us'].map(name => sum(trials, name))
  const given = outcomes.filter(({ outcome }) => outcome === 'done').length
  if (requested !== asked.length || done !== given || us !== sum(outcomes, 'width_us')) {
    failures.push(`trials.tsv counts ${done} of ${requested} rewards with ${us} us, and commands.jsonl ${given} of `
      + `${asked.length} with ${sum(outcomes, 'width_us')} us`)
  }
  const isOfVoid = ({ data }) => requests.some(({ cmd_id: id, trial }) => id === data?.cmd_id && isVoid(trial))
  const alarms = record.alarms.filter(alarm => alarm.data?.code !== 'worker_late' && !isOfVoid(alarm))
  if (alarms.length) failures.push(`alarms: ${alarms.map(({ reason }) => reason).join('; ')}`)
  return failures
}

/** How far the wall clock is ahead of the session clock, ms: the mean over the times that the runtime read both */
function wallAhead ({ states }) {
  const ahead = states.map(({ perf_ns: ns, wall_utc: utc }) => {
    const [, seconds, micros] = /^(.*)\.(\d{6})/.exec(utc)
    return Date.parse(`${seconds}Z`) + Number(micros) / 1000 - ns / 1e6
  })
  return ahead.reduce((sum, ms) => sum + ms, 0) / ahead.length
}

/** When a frame was drawn, ms on the wall clock */
const drawnAt = ({ time_origin_us: origin, raf_us: raf }) => (Number(origin) + Number(raf)) / 1000

/**
 * How long before the runtime got the last sample the frame log ends, ms: what was seen after it is not
 * recorded (link protocol, R4)
 */
export const unseenAtTheEnd = ({ samples, frames, record }) =>
  Number(samples.at(-1).t_host_ns) / 1e6 + wallAhead(record) - drawnAt(frames.at(-1))

/**
 * Every change of worlds, in order: from which world to which, by what, at which sample (`seq`) and device
 * time (`us`), how long that lasts, and `overSeq`, the sample at which it is over. And how the new world came:
 * `late`, the frames that showed the old one after the new one was due, and `ms`, from the receipt of the
 * sample with which it was due until the first frame of it. Both are null if the agent had left again, or
 * the session had ended, before the new world was due.
 *
 * @returns {Array<{ type: string, from: string, to: string, kept: boolean, color: string | null, seq: number, us: number,
 *   lasts: number, overSeq: number, late: number | null, ms: number | null }>}
 */
export function changesOf ({ samples, poses, events, frames, record }) {
  const ahead = wallAhead(record)
  const received = new Map(samples.map(({ seq, t_host_ns: ns }) => [seq, Number(ns) / 1e6 + ahead]))
  const drawn = frames.map(frame => ({ epoch: Number(frame.epoch), world: frame.world, ms: drawnAt(frame) }))
  const switches = events.filter(({ kind }) => kind === 'world_switch')
  return switches.map(({ seq, epoch, t_dev_us: us, data: { from, to, spawn, transition } }, i) => {
    const { type, color = null, duration_us: lasts = 0 } = transition
    const firstPose = later => poses.find(pose => Number(pose.seq) > seq && Number(pose.t_dev_us) >= us + later)
    const change = {
      type, from, to, kept: spawn === undefined, color, seq, us, lasts, overSeq: Number(firstPose(lasts)?.seq ?? Infinity),
      late: null, ms: null
    }
    const due = firstPose(type === 'fade' ? lasts / 2 : 0)
    if (!due || Number(due.seq) > (switches[i + 1]?.seq ?? Infinity)) return change
    const dueMs = received.get(due.seq), after = drawn.filter(({ ms }) => ms >= dueMs)
    if (!after.length) return change
    const first = after.findIndex(frame => frame.epoch > epoch && frame.world === to)
    return first < 0 ? { ...change, late: after.length } : { ...change, late: first, ms: after[first].ms - dueMs }
  })
}

/** Whether every new world was seen within a few frames of being due */
export const checkChanges = changes => wrong(changes, ({ late }) => late > FEW_FRAMES, ({ type, from, to, seq, late }) =>
  `${late} frames showed ${from} after ${to} was due (${type} at sample ${seq})`)

/**
 * How many frames stood at the sample of a switch that kept the agent's place, though the pose of the next one was
 * there: the picture of a running animal stands still in them
 */
export function framesHeld ({ samples, frames, record }, changes) {
  const ahead = wallAhead(record)
  const next = new Map(samples.map(({ t_host_ns: ns }, i) => [samples[i - 1]?.seq, Number(ns) / 1e6 + ahead]))
  const seqs = new Set(changes.filter(({ kept }) => kept).map(({ seq }) => String(seq)))
  return frames.filter(frame => seqs.has(frame.seq) && frame.seq_next === '' && drawnAt(frame) > next.get(frame.seq) + ON_ITS_WAY_MS)
}

/** Whether the picture went on wherever the world changed around the agent; a busy computer may hold up a frame or two */
export function checkGoesOn (session, changes) {
  const held = framesHeld(session, changes)
  return held.length > FEW_FRAMES ? [`the picture stood still in ${held.length} frames in which the world changed around the agent`] : []
}

/** What a frame of frames.tsv has over its world: which kind of transition, how far on it is, its colour and share */
function veilOver ({ seq, t_dev_us: at }, changes) {
  const change = changes.findLast(({ seq: made }) => made <= Number(seq))
  const isOver = !change || change.type === 'cut' || Number(seq) >= change.overSeq
  if (isOver) return { type: null, part: 1, color: '#000000', share: 0 }
  const { type, color, us, lasts } = change, part = (Number(at) - us) / lasts
  return { type, part, color, share: type === 'blank' ? 1 : 1 - Math.abs(2 * part - 1) }
}

/**
 * The pictures whose frames are in frames.tsv, each with its `frame`, the row there, and what must lie over
 * its world: the black of the task, or a transition's colour
 */
export function picturesOf (pictures, frames, changes) {
  const frameOf = new Map(frames.map(frame => [Number(frame.raf_us), frame]))
  return pictures.flatMap((picture) => {
    const frame = frameOf.get(picture.rafUs)
    if (!frame || frame.seq === '') return []
    const veil = frame.blank === '1' ? { type: 'black', part: 0, color: '#000000', share: 1 } : veilOver(frame, changes)
    return [{ ...picture, frame, ...veil }]
  })
}

const NAMES = ['red', 'green', 'blue']
/** Two roundings to 8 bits, of 255 */
const ROUNDING = 2

/**
 * Whether the pictures (picturesOf) show what frames.tsv says: no pixel can be farther from the colour over
 * the world than what is left of the world allows; and a world that is named after a colour, with nothing
 * over it, has more of it than of the others. `colors` of a picture: least, most and mean of each channel.
 */
export const checkPictures = pictures => wrong(pictures, ({ frame, color, share, colors }) => {
  const isUnder = colors.every(({ least, most }, c) => {
    const part = share * parseInt(color.slice(1 + 2 * c, 3 + 2 * c), 16)
    return least >= part - ROUNDING && most <= part + (1 - share) * 255 + ROUNDING
  })
  const channel = NAMES.indexOf(frame.world)
  const isWorld = share > 0 || channel < 0 || colors.every(({ mean }, c) => c === channel || mean < colors[channel].mean)
  return !(isUnder && isWorld)
}, ({ rafUs, frame, type, color, share, colors }) => `the picture at ${rafUs} is not ${frame.world}`
  + `${share ? ` under ${share.toFixed(3)} of ${color} (${type})` : ''}: ${JSON.stringify(colors)}`)

/** What the operator of the smoke test asks for, one after the other */
export const OPERATED = [
  { freeze: true }, { teleport: 'start' }, { display: 'blank' }, { display: 'on' }, { freeze: false }
]
/** The kind of event that each of them gives */
const GIVES = ['freeze', 'teleport_applied', 'display', 'display', 'freeze']

/**
 * Whether that was done, each after the sample that its answer names. It must be in events.jsonl, as it was
 * asked for and as what came of it. And from the first to the last the agent must stand still, but for the
 * teleport: in the poses, in the frames, which say that it is held or the screen black, and in the pictures
 * (picturesOf), which are alike as long as it stands at one place.
 */
export function checkOperator ({ events, poses, frames }, pictures, answers) {
  const refused = answers.filter(({ type }) => type !== 'ack')
  if (refused.length) return [`the operator was refused: ${refused.map(({ data }) => data.message).join('; ')}`]
  const samples = answers.map(({ data }) => data.applied_seq), [held, put, black, shown, free] = samples
  const list = what => what.map((one, i) => `${one} at ${samples[i]}`).join(', ')
  const asked = list(OPERATED.map(action => `${JSON.stringify(action)} done`))
  const rows = events.filter(({ src }) => src === 'operator')
    .map(({ seq, data }) => `${JSON.stringify(data.action)} ${data.outcome} at ${seq}`).join(', ')
  if (rows !== asked) return [`the operator asked for ${asked}, and events.jsonl has ${rows}`]
  const caused = events.filter(({ data }) => data?.source === 'operator')
  const kinds = caused.map(({ kind, seq }) => `${kind} at ${seq}`).join(', ')
  if (kinds !== list(GIVES)) return [`what the operator did gave ${kinds}`]

  const isWithin = ({ seq }, from, to) => seq !== '' && Number(seq) > from && Number(seq) < to
  const { epoch, data: { x, z, yaw } } = caused[1]
  const places = [poses.find(({ seq }) => Number(seq) === held), { x_cm: x, z_cm: z, yaw_rad: yaw }]
  const isElsewhere = (pose) => {
    const place = places[Number(pose.seq) > put ? 1 : 0]
    return ['x_cm', 'z_cm', 'yaw_rad'].some(name => Number(pose[name]) !== Number(place[name]))
  }
  // A frame of the very sample may have been drawn before the operator did it
  const isWrong = (flag, from, to) => row =>
    ![from, to].includes(Number(row.seq)) && (row[flag] === '1') !== isWithin(row, from, to)
  const saysOf = flag => row => `frame ${row.frame} says ${flag} ${row[flag]}, which is not what the operator did`
  // Elsewhere a transition between two worlds holds the agent
  const near = frames.filter(row => [epoch - 1, epoch].includes(Number(row.epoch)))
  const failures = [
    ...wrong(poses.filter(pose => isWithin(pose, held, free + 1)), isElsewhere,
      ({ seq }) => `the pose of sample ${seq} is not where the operator held the agent`),
    ...wrong(frames, isWrong('blank', black, shown), saysOf('blank')),
    ...wrong(near, isWrong('frozen', held, free), saysOf('frozen'))
  ]

  const [before, after] = [epoch - 1, epoch].map(at => pictures
    .filter(({ frame, share }) => share === 0 && Number(frame.epoch) === at && isWithin(frame, held, free))
    .map(({ colors }) => JSON.stringify(colors)))
  const isStill = pictures => new Set(pictures).size <= 1
  if (Math.min(before.length, after.length) < 2) {
    failures.push(`there are ${before.length} and ${after.length} pictures of the agent held`)
  }
  if (!isStill(before) || !isStill(after)) failures.push('the picture moved while the operator held the agent')
  if (before[0] === after[0]) failures.push('the picture is the same where the operator put the agent')
  return failures
}

/**
 * The pictures worth looking at, by name: every world where there is most to see in it, the transitions, and the
 * agent held at two places and the black screen, if an operator did that
 *
 * @returns {Record<string, any>}
 */
export function choosePictures (pictures) {
  const best = (list, score) => list.toSorted((a, b) => score(b) - score(a))[0]
  const contrast = ({ colors }) => colors.reduce((sum, { least, most }) => sum + most - least, 0)
  const during = (kind, wanted) => best(pictures.filter(({ type }) => type === kind), ({ part }) => -Math.abs(part - wanted))
  const worlds = [...new Set(pictures.map(({ frame }) => frame.world))].map(world =>
    [world, best(pictures.filter(({ frame, share }) => frame.world === world && share === 0), contrast)])
  const held = pictures.filter(({ frame, share }) => frame.frozen === '1' && share === 0)
  return Object.fromEntries([
    ...worlds, ['blank', during('blank', 0.5)],
    ['fade-under', during('fade', 0.25)], ['fade-middle', during('fade', 0.5)], ['fade-out-of', during('fade', 0.75)],
    ['held', held[0]], ['black', during('black', 0)], ['put-back', held.at(-1)]
  ].filter(([, picture]) => picture))
}
