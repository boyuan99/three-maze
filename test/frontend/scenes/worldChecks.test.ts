// The checks that the smoke test of the v1 scene makes on a session with several worlds
// (test/scenes/worldChecks.mjs), on a session folder that is made here: the smoke test's own experiment with
// the real core and task and an operator, and the real presentation of its poses on a frame clock, without a
// link, a runtime or a picture. They find nothing in it, and each kind of damage is found.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Action } from '../../../src/experiment/types.ts'
import type { Sample } from '../../../src/protocol/linkTypes.ts'
import { createPresentation } from '../../../src/render/index.ts'
import type { DisplayMode } from '../../../src/render/index.ts'
import { inPlace, LAPS } from '../../scenes/inPlace.mjs'
import {
  changesOf, checkChanges, checkGoesOn, checkOperator, checkPictures, checkRewards, checkWorlds, choosePictures,
  FEW_FRAMES, framesHeld, OPERATED, picturesOf, unseenAtTheEnd
} from '../../scenes/worldChecks.mjs'
import { alone, eventsOf, initOf, posesOf } from '../motion/experimentHarness.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'

type Row = Record<string, string>

const TRACKS = path.join(REPO_ROOT, 'test', 'scenes', 'three-tracks.experiment.json')
/** performance.timeOrigin of the page, ms, and how far the wall clock is ahead of the session clock, ms */
const ORIGIN = Date.parse('2026-12-25T10:00:00Z'), AHEAD = ORIGIN - 5_000_000
const MOTION = ['zone', 'fall', 'land', 'teleport_applied', 'seq_gap', 'guard']
/** What an operator does in the second trial, half a second between one and the next */
const ASKED = OPERATED.map((action, i) => ({ action: action as Action, applySeq: 600 + 125 * i }))
/** Least and most of red, green and blue in a picture of each world */
const LOOKS: Record<string, number[][]> = {
  red: [[40, 250], [8, 120], [8, 110]], green: [[5, 60], [50, 210], [10, 100]], blue: [[0, 200], [10, 210], [60, 255]]
}

const text = (row: Record<string, unknown>): Row =>
  Object.fromEntries(Object.entries(row).map(([name, value]) => [name, String(value ?? '')]))

/**
 * The session of an animal that runs straight on at 50 cm/s, until its task ends it. `isInPlace`: the world changes
 * around it on the way, and there is no operator
 */
function makeSession(mode: DisplayMode, { isInPlace = false, periodUs = 4000 } = {}) {
  const tracks = JSON.parse(readFileSync(TRACKS, 'utf8')), init = initOf(isInPlace ? inPlace(tracks) : tracks)
  const given = Array.from({ length: 18_000_000 / periodUs }, (_, i): Sample => ({
    seq: i, t_dev_us: 700_000 + periodUs * i, dt_us: periodUs, d: [periodUs * 50e-6, 0, 0], raw: [0, 0, 0], flags: 0, gap: 0
  }))
  const asked = isInPlace ? [] : ASKED
  const { said, host } = alone(init, given, 0, asked), told = eventsOf(said)
  const last = told.find(({ kind }) => kind === 'task_end')!.seq
  /** When the runtime gets a sample, ms on the page's clock; its pose is there 1 to 2 ms later */
  const received = (seq: number) => 300 + (periodUs / 1000) * seq
  const poses = posesOf(said).filter(({ seq }) => seq <= last).map(({ x, feet_y, z, yaw, ...pose }) =>
    text({ ...pose, x_cm: x, feet_y_cm: feet_y, z_cm: z, yaw_rad: yaw }))
  const events = told.filter(({ seq }) => seq <= last).map(({ kind, seq, epoch, t_dev_us, world, ...data }) =>
    ({ src: MOTION.includes(kind) ? 'motion' : 'task', kind, seq, epoch, t_dev_us, world, data: data as any }))
  // The runtime writes down itself what was asked for
  const requests = asked.map(({ action, applySeq: seq }): any =>
    ({ src: 'operator', kind: 'command', seq, data: { action, outcome: 'done' } }))
  events.push(...requests)
  const answers = asked.map(({ applySeq }): any => ({ type: 'ack', data: { applied_seq: applySeq } }))
  const samples = poses.map(({ seq, t_dev_us }) =>
    text({ seq, t_dev_us, t_host_ns: (received(Number(seq)) + ORIGIN - AHEAD) * 1e6 }))

  // The render host's side: what has come by a frame's time, and what the frame then shows
  const presentation = createPresentation({ mode, samplePeriodUs: periodUs })
  presentation.startIn(init.experiment.initialWorld)
  const frames: Row[] = [], pictures = []
  let next = 0, seq = 0
  for (let i = 0; ; i++) {
    const ms = 290 + (i * 1000) / 60
    for (; next < host.length; next++) {
      const message = host[next]
      if (message.type === 'pose') seq = message.pose.seq
      else if (message.type === 'render_state') seq = message.change.seq!
      const arrival = received(seq) + 1 + (seq % 7) / 7
      if (arrival > ms) break
      if (message.type === 'pose') presentation.push(message.pose, arrival)
      else if (message.type === 'render_state') presentation.change(message.change)
    }
    if (seq > last) break
    const { pose, epoch, world, color, colorShare: share, display, frozen } = presentation.frame(ms)
    frames.push(text({
      frame: i, raf_us: Math.round(ms * 1000), epoch, seq: pose?.seq_shown, seq_next: pose?.alpha ? pose.seq_after : null,
      t_dev_us: pose && Math.round(pose.t_dev_us), blank: Number(display === 'blank'), frozen: Number(frozen), world,
      time_origin_us: ORIGIN * 1000
    }))
    if (i % 12) continue
    const over = [1, 3, 5].map(at => parseInt((color ?? '#000000').slice(at, at + 2), 16))
    const isBlack = display === 'blank'
    pictures.push({
      rafUs: Math.round(ms * 1000), colors: LOOKS[world!].map((range, c) => {
        const [least, most] = range.map(value => (isBlack ? 0 : Math.round(value * (1 - share) + over[c] * share)))
        // Another one wherever the agent stands
        return { least, most, mean: (least + most) / 2 + (isBlack ? 0 : (pose?.z ?? 0) / 100) }
      })
    })
  }

  const of = (kind: string) => events.filter(event => event.kind === kind)
  const trials = of('trial_start').map(({ seq: start_seq, data: { trial } }) => {
    const end = of('trial_end').find(({ data }) => data.trial === trial)!
    return text({
      trial, world: end.world, start_seq, end_seq: end.seq, outcome: end.data.outcome,
      rewards_requested: 1, rewards_done: 1,
      reward_delivered_us: 1000 * of('reward').find(({ data }) => data.trial === trial)!.data.duration_ms
    })
  })
  const commands = of('reward').flatMap(({ seq, data }, i): any[] => [
    { kind: 'request', cmd_id: i + 1, trial: data.trial, seq, width_us: 1000 * data.duration_ms },
    { kind: 'outcome', cmd_id: i + 1, outcome: 'done', width_us: 1000 * data.duration_ms }
  ])
  const valve = commands.filter(({ kind }) => kind === 'outcome')
    .flatMap(({ cmd_id, width_us }): any[] => [{ event: 'pulse_on', cmd_id }, { event: 'pulse_off', cmd_id, width_us }])
  const record = {
    alarms: [] as Array<{ source: string, reason: string }>,
    states: [0, 3, 20_000].map(ms => ({
      perf_ns: (ORIGIN - AHEAD + ms) * 1e6, wall_utc: new Date(ORIGIN + ms).toISOString().replace('Z', '000+00:00')
    }))
  }
  return { samples, poses, events, frames, trials, commands, valve, record, pictures, answers }
}
type Session = ReturnType<typeof makeSession>

/** Everything that the smoke test asks */
function check(session: Session): string[] {
  const changes = changesOf(session), pictures = picturesOf(session.pictures, session.frames, changes)
  return [
    ...checkWorlds(session, 'red'), ...checkRewards(session), ...checkChanges(changes), ...checkPictures(pictures),
    ...checkOperator(session, pictures, session.answers)
  ]
}

describe('the checks of a session with several worlds', () => {
  const sessions = {} as Record<DisplayMode, Session>
  beforeAll(async () => {
    await RAPIER.init()
    for (const mode of ['latest', 'smooth'] as const) sessions[mode] = makeSession(mode)
  })

  it.each(['latest', 'smooth'] as const)('find nothing wrong with a right one (%s)', (mode) => {
    const session = sessions[mode]
    expect(check(session)).toEqual([])
    const changes = changesOf(session)
    expect(changes.map(({ type, from, to }) => `${from} ${type} ${to}`)).toEqual([
      'red cut green', 'green blank blue', 'blue fade red', 'red cut green', 'green blank blue'
    ])
    // A frame comes at most every 17 ms, and the smooth mode shows what is 5 ms old
    for (const { late, ms } of changes) {
      expect(late).toBeLessThanOrEqual(1)
      expect(ms).toBeGreaterThan(0)
      expect(ms).toBeLessThan(25)
    }
    // The frame log goes on to the last sample; without its last 30 frames it ends half a second earlier
    expect(unseenAtTheEnd(session)).toBeGreaterThan(-5)
    expect(unseenAtTheEnd(session)).toBeLessThan(17)
    const { frames } = session, cut = { ...session, frames: frames.slice(0, -30) }
    expect(unseenAtTheEnd(cut)).toBeCloseTo(unseenAtTheEnd(session) + 500, 0)
    const pictures = picturesOf(session.pictures, session.frames, changes)
    expect(pictures).toHaveLength(session.pictures.length - 1) // the first is of a frame before the first pose
    const chosen = Object.entries(choosePictures(pictures)).map(([name, { frame, type, share }]) =>
      [name, frame.world, type, Math.round(share * 2) / 2])
    expect(chosen).toEqual([
      ['red', 'red', null, 0], ['green', 'green', null, 0], ['blue', 'blue', null, 0], ['blank', 'blue', 'blank', 1],
      ['fade-under', 'blue', 'fade', 0.5], ['fade-middle', expect.any(String), 'fade', 1], ['fade-out-of', 'red', 'fade', 0.5],
      ['held', 'green', null, 0], ['black', 'green', 'black', 1], ['put-back', 'green', null, 0]
    ])
  })

  it('let somebody who ends a session cut off its last reward, and no other', () => {
    const session = structuredClone(sessions.latest), last = session.commands.at(-1)
    const cut = (outcome: any, by: number) => {
      const us = outcome.width_us - by, trial = session.trials[outcome.cmd_id - 1]
      Object.assign(outcome, { outcome: 'truncated', width_us: us })
      Object.assign(trial, { rewards_done: '0', reward_delivered_us: String(us) })
      session.valve[2 * outcome.cmd_id - 1].width_us = us
    }
    cut(last, 5000)
    expect(checkRewards(session, true)).toEqual([])
    expect(checkRewards(session)).toEqual([expect.stringMatching(/^1 of 6 rewards were not given/)])
    cut(session.commands[1], 5000)
    expect(checkRewards(session, true)).toEqual([expect.stringMatching(/^1 of 6 rewards were not given/)])
  })

  const frameIn = (session: Session, world: string) => session.frames.findIndex(frame => frame.world === world) + 5
  const event = (session: Session, kind: string) => session.events.find(one => one.kind === kind)!
  /** The picture of a kind, or of a world with nothing over it */
  const picture = (session: Session, name: string) => {
    const { rafUs } = choosePictures(picturesOf(session.pictures, session.frames, changesOf(session)))[name]
    return session.pictures.find(one => one.rafUs === rafUs)!
  }
  /** The first frame that shows a sample or a later one */
  const frameOf = (session: Session, seq: number) => session.frames.find(frame => frame.seq !== '' && Number(frame.seq) >= seq)!
  /** The pictures of the agent while the operator holds it, with nothing over the world */
  const held = (session: Session) => session.pictures.filter(({ rafUs }) => {
    const { seq, frozen, blank } = session.frames.find(frame => Number(frame.raf_us) === rafUs)!
    return frozen === '1' && blank === '0' && Number(seq) < 1100
  })
  describe('in which the world changes around the agent', () => {
    /** Everything that the smoke test asks of it */
    const checkAround = (session: Session) => {
      const changes = changesOf(session)
      return [
        ...checkWorlds(session, 'red'), ...checkRewards(session), ...checkChanges(changes), ...checkGoesOn(session, changes),
        ...checkPictures(picturesOf(session.pictures, session.frames, changes))
      ]
    }
    const around = [4000, 50_000].flatMap(periodUs => (['latest', 'smooth'] as const).map(mode => ({ mode, periodUs })))
    it.each(around)('find nothing wrong with a right one ($mode, a sample every $periodUs us)', ({ mode, periodUs }) => {
      const session = makeSession(mode, { isInPlace: true, periodUs }), changes = changesOf(session)
      expect(checkAround(session)).toEqual([])
      expect(framesHeld(session, changes)).toEqual([])
      const lap = ['red cut green in place', 'green fade blue in place', 'blue cut red']
      expect(changes.map(({ type, from, to, kept }) => `${from} ${type} ${to}${kept ? ' in place' : ''}`))
        .toEqual(Array(LAPS).fill(lap).flat().slice(0, -1))
      // Between the last pose before a change and the next a frame is in the new world; the old one fades with the new epoch
      const [cut, fade] = changes, of = (seq: number) => session.frames.filter(frame => frame.seq === String(seq))
      if (mode === 'smooth' && periodUs === 50_000) {
        expect(of(cut.seq).map(({ world, epoch }) => `${world} ${epoch}`)).toEqual(Array(3).fill('green 1'))
      }
      const under = session.frames.filter(({ seq, world }) => Number(seq) > fade.seq && Number(seq) < fade.overSeq && world === 'green')
      expect(new Set(under.map(({ epoch }) => epoch))).toEqual(new Set(['2']))
      expect(under.length).toBeGreaterThan(14)
    })

    const last = (session: Session) => Number(session.samples.at(-1)!.seq)
    const AROUND: Array<[string, (session: Session) => void, RegExp]> = [
      ['a picture that stands still at every change', (s) => {
        for (const { seq } of changesOf(s).filter(({ kept }) => kept)) {
          for (const frame of s.frames.filter(frame => frame.seq === String(seq))) Object.assign(frame, { epoch: s.poses[seq].epoch, world: s.poses[seq].world, seq_next: '' })
        }
      }, /^the picture stood still in \d+ frames in which the world changed around the agent$/],
      ['the new world before it has come out of the colour', (s) => {
        const { seq } = changesOf(s)[1]
        s.frames.find(frame => Number(frame.seq) > seq)!.world = 'blue'
      }, /^frame \d+ shows blue with a pose of blue \(sample \d+\)$/],
      ['the old world after a cut', (s) => {
        const { seq } = changesOf(s)[0]
        s.frames.find(frame => Number(frame.seq) > seq)!.world = 'red'
      }, /^frame \d+ shows red with a pose of green \(sample \d+\)$/],
      ['the old world that is seen too long under the colour', (s) => {
        const { us, lasts } = changesOf(s)[1]
        const due = s.frames.filter(({ t_dev_us: at, world }) => world === 'blue' && Number(at) >= us + lasts / 2)
        for (const frame of due.slice(0, FEW_FRAMES + 2)) frame.world = 'green'
      }, /^\d+ frames showed green after blue was due \(fade at sample \d+\)$/],
      ['a switch that says that it kept the place and names a spawn all the same', (s) => {
        s.events.find(({ kind, data }) => kind === 'teleport_applied' && !data.spawn)!.data.spawn = 'start'
      }, /^the switch from red to green at sample \d+ does not lead/],
    ]
    it.each(AROUND)('find %s', (_what, damage, expected) => {
      const session = makeSession('smooth', { isInPlace: true, periodUs: 50_000 })
      expect(last(session)).toBeGreaterThan(80)
      damage(session)
      expect(checkAround(session)).toContainEqual(expect.stringMatching(expected))
    })
  })

  const DAMAGE: Array<[string, (session: Session) => void, RegExp]> = [
    ['a frame with one world and a pose of another', (s) => { s.frames[frameIn(s, 'green')].world = 'red' },
      /^frame \d+ shows red with a pose of green \(sample \d+\)$/],
    ['a frame between the poses of two worlds', (s) => { s.frames[frameIn(s, 'green')].seq_next = '1' },
      /^frame \d+ shows green with a pose of green/],
    ['a pose in the wrong world', (s) => { s.poses[1000].world = 'red' }, /^the pose of sample 1000 is in red, epoch 2, where the agent was not then$/],
    ['a pose that comes too early', (s) => { s.poses[changesOf(s)[0].seq].epoch = '1' }, /^the pose of sample \d+ is in red, epoch 1/],
    ['an event in the wrong world', (s) => { event(s, 'trial_start').world = 'blue' }, /^trial_start at sample 0 names blue in epoch 0$/],
    ['a switch that leads elsewhere', (s) => { event(s, 'world_switch').data.to = 'blue' }, /^the switch from red to blue at sample \d+ does not/],
    ['a world without a switch', (s) => { s.events.splice(s.events.indexOf(event(s, 'world_switch')), 1) },
      /^the agent comes to green at sample \d+ without a switch$/],
    ['an epoch that is left out', (s) => { event(s, 'teleport_applied').epoch = 2 }, /^epoch 2 begins at sample \d+, after epoch 0$/],
    ['a trial in the wrong world', (s) => { s.trials[1].world = 'red' }, /^trials\.tsv has trial 2 in red/],
    ['a trial that is missing', (s) => { s.trials.pop() }, /^6 trials started, and trials\.tsv has 5$/],
    ['a new world that is seen too late', (s) => {
      const first = s.frames.findIndex(frame => frame.world === 'green'), old = s.frames[first - 1]
      for (const frame of s.frames.slice(first, first + FEW_FRAMES + 1)) {
        Object.assign(frame, { world: old.world, epoch: old.epoch, seq: old.seq, seq_next: '' })
      }
    }, /^[45] frames showed red after green was due \(cut at sample \d+\)$/],
    ['a picture of another world', (s) => { picture(s, 'green').colors = picture(s, 'red').colors }, /^the picture at \d+ is not green: /],
    ['a blank that lets the world through', (s) => { picture(s, 'blank').colors[1].least = 100 },
      /^the picture at \d+ is not blue under 1\.000 of #d8d8d0 \(blank\)/],
    ['a fade without its colour', (s) => { picture(s, 'fade-under').colors = picture(s, 'blue').colors },
      /^the picture at \d+ is not blue under 0\.\d+ of #e0b040 \(fade\)/],
    ['a reward that was not given', (s) => { Object.assign(s.commands[3], { outcome: 'refused', data: { reason: 'No.' } }) },
      /^1 of 6 rewards were not given, the first: refused \(No\.\)$/],
    ['a reward of which nothing is known', (s) => { s.commands.splice(3, 1) }, /^1 of 6 rewards were not given, the first: nothing/],
    ['a last reward that was cut off', (s) => { s.commands.at(-1).outcome = 'truncated' }, /^1 of 6 rewards were not given, the first: truncated/],
    ['a reward that is too short', (s) => { s.commands[1].width_us -= 1000 }, /^1 of 6 rewards were not given/],
    ['a reward that nobody recorded', (s) => { s.commands.splice(2, 2) }, /^the task asked for 6 rewards, and commands\.jsonl has 5 requests$/],
    ['a reward that its trial does not count', (s) => { s.trials[0].rewards_done = '0' }, /^trials\.tsv counts 5 of 6 rewards with/],
    ['a trial that had another width', (s) => { s.trials[0].reward_delivered_us = '1' }, /^trials\.tsv counts 6 of 6 rewards with/],
    ['a valve that was open longer than anybody says', (s) => { s.valve[1].width_us += 1 }, /^the valve was open: 1 for \d+ us, 2 .*; and commands\.jsonl has: 1 for/],
    ['a valve that was opened for nobody', (s) => { s.valve.push({ event: 'pulse_off', cmd_id: 7, width_us: 5 }) }, /^the valve was open: .*, 7 for 5 us; and/],
    ['an alarm', (s) => { s.record.alarms.push({ source: 'link', reason: 'a pose is missing' }) }, /^alarms: a pose is missing$/],
    ['a request that nobody recorded', (s) => { s.events.splice(s.events.findIndex(({ src }) => src === 'operator'), 1) },
      /^the operator asked for \{"freeze":true\} done at 600, .* and events\.jsonl has \{"teleport":"start"\} done at 725, /],
    ['a request that was done at another sample', (s) => { s.answers[2].data.applied_seq++ },
      /^the operator asked for .* \{"display":"blank"\} done at 851, .* and events\.jsonl has .* \{"display":"blank"\} done at 850, /],
    ['a request that was refused', (s) => { s.answers[0] = { type: 'error', data: { message: 'No.' } } }, /^the operator was refused: No\.$/],
    ['a request of which nothing came', (s) => { s.events.splice(s.events.findIndex(({ kind }) => kind === 'display'), 1) },
      /^what the operator did gave freeze at 600, teleport_applied at 725, display at 975, freeze at 1100$/],
    ['an agent that moves while it is held', (s) => { s.poses[700].z_cm = '-40.2' }, /^the pose of sample 700 is not where the operator held the agent$/],
    ['an agent that is not put back', (s) => { s.poses[726].z_cm = s.poses[725].z_cm }, /^the pose of sample 726 is not where/],
    ['a frame that is not black', (s) => { frameOf(s, 900).blank = '0' }, /^frame \d+ says blank 0, which is not what the operator did$/],
    ['a frame that is black too long', (s) => { frameOf(s, 990).blank = '1' }, /^frame \d+ says blank 1/],
    ['a frame that does not say that the agent is held', (s) => { frameOf(s, 650).frozen = '0' }, /^frame \d+ says frozen 0/],
    ['a frame that still says so', (s) => { frameOf(s, 1110).frozen = '1' }, /^frame \d+ says frozen 1/],
    ['a picture that moves while the agent is held', (s) => { held(s)[1].colors[0].mean++ }, /^the picture moved while the operator held the agent$/],
    ['a picture that stays where the agent was', (s) => { for (const one of held(s)) one.colors = held(s)[0].colors },
      /^the picture is the same where the operator put the agent$/],
    ['no pictures of it', (s) => { s.pictures = s.pictures.filter(one => !held(s).slice(0, -1).includes(one)) },
      /^there are 0 and 1 pictures of the agent held$/]
  ]
  it.each(DAMAGE)('find %s', (_what, damage, expected) => {
    const session = structuredClone(sessions.smooth)
    damage(session)
    expect(check(session)).toContainEqual(expect.stringMatching(expected))
  })
})
