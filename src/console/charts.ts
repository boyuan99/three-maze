// What goes on over time, as path data and positions in px: the speed of the last minute, how long every trial took, and
// for each part of the rig whether the last minute was whole. Plain functions; the components draw what they give, and
// colours, letters and line widths are theirs.
//
//   const chart = speedOf(session, now, { width, height })              // four times a second, or once while the stimulus has late frames
//   const chart = timesOf(session, { width, height }, picked, before, shapeOf)   // when a trial ends or is picked; `before`: the last one;
//                                                                       // `shapeOf`: by which shape one tells how it has ended (outcomes.ts)
//   const growing = growingOf(chart, session, now)                      // the trial that runs, once a second
//   const parts = minuteOf(session, 'ball', now)                        // once a second: [{ kind, left, width }], in percent
//
//   speedAt(chart, x), trialAt(chart, x)     what lies under the pointer, x in px of the chart; or null
//   trialWords(trial)                        'Trial 105, 16.2 s, rewarded', for a tooltip, the head of the map, a screen reader; of v1
//                                            'Trial 105, 16.2 s, hit, 2 rewards'
//   trialNext(key, picked, trials, across)   which trial an arrow key goes to; `across`: how far the ones up and down go
//
// The figures at the left stand right-aligned at `x`, the ones below the axis at their anchor. Lines lie on whole pixels,
// or a fine one becomes a grey smear. The scales grow in steps, so that a chart stands still while the values move, and
// it goes on by the same distance each time: the minute by quarters of a second, the trials by one place.
import { shapeAt } from './outcomes.ts'
import type { Shape } from './outcomes.ts'
import { isDryAt, pausesOf } from './sums.ts'
import type { FaultId, SeenSession, Trial } from './watch.ts'
import { capital, plural, signed } from './words.ts'

/** Room for the figures at the left and under the axis, and over the highest line, px */
export const SIDE = 20
const FOOT = 17, HEAD = 7
interface Size { width: number, height: number }
/** A figure at the left of a line. Three of them stand closer together */
export interface Side { text: string, x: number, y: number, isTight: boolean }
export interface Foot { text: string, x: number, anchor: 'start' | 'middle' | 'end' }

const crisp = (value: number, thick = 1): number => thick % 2 ? Math.floor(value) + 0.5 : Math.round(value)
const rule = (y: number, width: number): string => `M${SIDE} ${crisp(y)}H${width}`
const sideOf = (value: number, y: number): Side => ({ text: String(value), x: SIDE - 5 + (value > 99 ? 3 : 0), y: Math.round(y) + 4, isTight: value > 99 })
const px = (value: number): string => value.toFixed(1)

// ---- the speed ----

const MINUTE_MS = 60_000, QUARTER_MS = 250
/** Longer than this without a position nobody knows the speed (src/stores/session.js) */
const GAP_MS = 1000
/** cm/s at the top, and at the lines */
const SPEEDS: ReadonlyArray<[top: number, lines: number[]]> = [[30, [10, 20, 30]], [40, [20, 40]], [60, [30, 60]], [80, [40, 80]], [120, [60, 120]], [180, [90, 180]]]
/** How high the tick of a lick is, px */
const LICK = 5
const GAPS: Partial<Record<FaultId, string>> = { samples: 'no samples', window: 'frozen', news: 'no news' }

/** A time in which nothing moved, or of which nothing is known, over the whole height of the chart. `fits`: there is room for the word */
export interface Span { x: number, y: number, width: number, height: number, isBad: boolean, word: string, fits: boolean, wordX: number, wordY: number }
export interface SpeedChart extends Size {
  base: number
  grid: string
  axis: string
  sides: Side[]
  feet: Foot[]
  /** The line, and where it ends: only while positions come */
  line: string
  end: { x: number, y: number } | null
  /** Rewards of the task, and water by hand, whose key stands at the newest of them; and short ticks for the licks, where the rig records them */
  gifts: string
  byHand: string
  licks: string
  handKey: { x: number, y: number, anchor: 'start' | 'end' } | null
  spans: Span[]
  /** For speedAt() */
  points: ReadonlyArray<{ t: number, x: number, speed: number }>
  now: number
}

export function speedOf(session: SeenSession, now: number, { width, height }: Size): SpeedChart {
  const { track, state, heardAt } = session, heard = state === 'lost' ? heardAt : now
  // By the same distance each time, though no drawing comes exactly in time
  const at = Math.floor(heard / QUARTER_MS) * QUARTER_MS, base = height - FOOT, right = width - 4
  const xOf = (t: number) => right - (at - t) / MINUTE_MS * (right - SIDE)
  // After a clock that was set back some lie ahead of now
  const shown = track.speed.filter(({ t }) => at - t < MINUTE_MS && t - heard < GAP_MS), most = shown.reduce((sum, { speed }) => Math.max(sum, speed ?? 0), 0)
  const [top, lines] = SPEEDS.find(([one]) => one >= most) ?? SPEEDS.at(-1)!
  const yOf = (speed: number) => base - Math.max(0, Math.min(speed, top)) / top * (base - HEAD)

  const points: Array<{ t: number, x: number, speed: number }> = [], gaps: Array<{ from: number, to: number }> = []
  let line = '', pen = 'M', last = shown[0]?.t ?? 0
  for (const { t, speed } of shown) {
    if (speed === null) {
      gaps.push({ from: last, to: t })
      pen = 'M'
    } else {
      points.push({ t, x: xOf(t), speed })
      line += `${pen}${px(xOf(t))} ${px(yOf(speed))}`
      pen = 'L'
    }
    last = t
  }
  const isLive = points.length > 0 && heard - last <= GAP_MS, newest = points.at(-1)
  if (shown.length && heard - last > GAP_MS) gaps.push({ from: last, to: heard })

  const faults = session.alarms(heard)
  const spans = [
    ...pausesOf(session, heard).map(({ from, to }) => ({ from, to, word: 'paused', isBad: false })),
    ...gaps.map(({ from, to }) => {
      const fault = faults.find(({ id, t, lastsMs }) => GAPS[id] && t < to && t + lastsMs > from)
      return { from, to, word: fault ? GAPS[fault.id]! : 'no positions', isBad: true }
    })
  ].filter(({ from, to }) => to > at - MINUTE_MS && from < heard).map(({ from, to, word, isBad }): Span => {
    const x = Math.max(SIDE, xOf(from)), long = Math.max(1, (heard - to < QUARTER_MS ? width : xOf(to)) - x)
    return { x: Number(px(x)), y: HEAD, width: Number(px(long)), height: base - HEAD, isBad, word, fits: long > 66, wordX: Number(px(x + 6)), wordY: HEAD + 14 }
  })
  const giftsOf = (manual: boolean) => track.rewards.filter(one => one.manual === manual && at - one.t < MINUTE_MS && one.t <= heard && !isDryAt(session, one.t)).map(({ t }) => crisp(xOf(t), 2))
  const licks = [...new Set((track.licks ?? []).filter(({ t }) => at - t < MINUTE_MS && t <= heard).map(({ t }) => Math.round(xOf(t))))]
  const upright = (all: number[]) => all.map(x => `M${x} ${base}V${HEAD}`).join(''), byHand = giftsOf(true), x = byHand.at(-1), middle = crisp((SIDE + width) / 2)
  return {
    width, height, base, spans, points, now: at, line,
    grid: lines.map(value => rule(yOf(value), width)).join(''),
    axis: `${rule(base, width)}M${SIDE + 0.5} ${base}v4M${middle} ${base}v4M${width - 0.5} ${base}v4`,
    sides: [...lines, 0].map(value => sideOf(value, yOf(value))),
    feet: [{ text: '60 s ago', x: SIDE, anchor: 'start' }, { text: '30', x: middle, anchor: 'middle' }, { text: 'now', x: width, anchor: 'end' }],
    end: isLive ? { x: Number(px(newest!.x)), y: Number(px(yOf(newest!.speed))) } : null,
    gifts: upright(giftsOf(false)), byHand: upright(byHand), licks: licks.map(x => `M${x + 0.5} ${base - 1}v-${LICK}`).join(''),
    handKey: x === undefined ? null : x > width - 56 ? { x: x - 5, y: HEAD + 9, anchor: 'end' } : { x: x + 5, y: HEAD + 9, anchor: 'start' }
  }
}

/** A hairline at the pointer, and what it lies on */
export function speedAt({ width, base, points, spans, now }: SpeedChart, x: number): { hair: string, x: number, text: string } | null {
  const at = Math.max(SIDE, Math.min(x, width)), right = width - 4, ago = Math.max(0, (right - at) / (right - SIDE) * MINUTE_MS)
  const near = points.reduce<SpeedChart['points'][number] | null>((best, one) => best && Math.abs(best.t - now + ago) <= Math.abs(one.t - now + ago) ? best : one, null)
  const gap = spans.find(span => span.isBad && at >= span.x && at <= span.x + span.width)
  const text = gap ? capital(gap.word) : near && Math.abs(near.t - now + ago) <= 400 ? `${signed(near.speed)} cm/s` : ''
  return text ? { hair: `M${crisp(at)} ${HEAD - 4}V${base}`, x: crisp(at), text: `${text}, ${Math.round(ago / 1000)} s ago` } : null
}

// ---- how long the trials took ----

const TOPS = [20, 30, 40, 60, 90, 120, 180, 300, 600]
/** Which share of the trials the scale has to hold; a small arrow at the top stands for each of the others */
const shareOf = (count: number): number => count < 100 ? 0.95 : count < 400 ? 0.97 : 0.985
/** How many trials the axis holds: it grows in steps, and all of the session is always on it */
const HOLDS = [20, 30, 40, 60, 80, 120, 160, 240, 320, 480, 640, 960, 1280, 1920, 2560]
/** The line goes through the median of each trial and those before it, so many together */
const TOGETHER = 15, FEW = 5

export function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b), m = sorted.length >> 1
  return !sorted.length ? null : sorted.length % 2 ? sorted[m]! : (sorted[m - 1]! + sorted[m]!) / 2
}
const medianAt = (trials: readonly Trial[], i: number): number | null =>
  i + 1 < FEW ? null : median(trials.slice(Math.max(0, i + 1 - TOGETHER), i + 1).map(({ durationS }) => durationS ?? 0))
/** Where the line ends: how long the trials take now, s; null while there are too few */
export const recentMedian = (trials: readonly Trial[]): number | null => medianAt(trials, trials.length - 1)

export const trialWords = ({ number, durationS, rewarded, returns, falls, outcome, rewards = 0, refused = 0, unsure = 0, block, void: whyVoid }: Trial): string => [
  `Trial ${number}, ${(durationS ?? 0).toFixed(1)} s`, whyVoid && 'does not count', outcome, rewards > 1 ? `${rewards} rewards` : rewarded ? 'rewarded' : unsure ? '' : 'no water', unsure && 'water not confirmed', refused && `${plural(refused, 'reward')} refused`,
  returns && `${plural(returns, 'time')} back to start`, falls && plural(falls, 'fall'), block && `block ${block}`
].filter(Boolean).join(', ')

/**
 * A point for each trial, in one form for ten trials and for a thousand. `known`: the trials by their numbers. A window
 * that was opened in the middle of a session does not know the first ones, and their places stay empty
 */
export interface TimesChart extends Size {
  base: number
  /** Of one trial, px; the radius of its point; the seconds at the top */
  step: number
  r: number
  top: number
  grid: string
  axis: string
  sides: Side[]
  /** Where the 's' stands that says what the figures at the left are */
  unit: { x: number, y: number }
  feet: Foot[]
  /** Points of trials with water, to be drawn as a line of this width with round ends, and rings of those without */
  dots: string
  dotWidth: number
  dry: string
  /** Arrows at the top for those that took longer than the scale goes */
  over: string
  /** Of v1, the trials whose outcome has another shape: those with water, and those without */
  full: string
  hollow: string
  /** ... and its blocks, each with the line at which it begins; `fits`: there is room for its name. None if there is only one */
  blocks: Array<{ name: string, x: number, line: string, fits: boolean }>
  /** Where the plot begins at the top, px */
  head: number
  median: string
  /** The key of the rings: 'no water' */
  key: { ring: string, x: number, y: number, isLeft: boolean } | null
  picked: { x: number, y: number, stem: string } | null
  known: ReadonlyMap<number, Trial>
  /** The number of the last trial that ended; 0 for none */
  last: number
}
const ring = (x: number, y: number, r: number): string => shapeAt('circle', x, y, r)

/** The room over the plot for the names of the blocks, px, and how wide a letter of them is */
const NAMES = 13, LETTER = 5.8
/** Where the blocks of a session begin: the number of the first trial of each */
function blocksIn({ trials, trial }: SeenSession): Array<{ name: string, first: number }> {
  const all: Array<{ name: string, first: number }> = []
  let last: string | null | undefined
  for (const { number, block } of trial && trial.endedAt === null ? [...trials, trial] : trials) {
    if (block && block !== last) all.push({ name: block, first: number })
    last = block
  }
  return all.length > 1 ? all : []
}

export function timesOf(
  session: SeenSession, { width, height }: Size, picked: number | null = null, before: TimesChart | null = null, shapeOf: ((trial: Trial) => Shape) | null = null
): TimesChart {
  const { trials } = session, isRunning = session.state === 'running' || session.state === 'lost', last = trials.at(-1)?.number ?? 0, count = last + (isRunning ? 1 : 0)
  const holds = HOLDS.find(one => one >= count) ?? Math.ceil(count / 640) * 640, step = (width - SIDE - 4) / holds, base = height - FOOT
  const sorted = trials.map(({ durationS }) => durationS ?? 0).sort((a, b) => a - b), needed = (sorted[Math.floor(sorted.length * shareOf(sorted.length))] ?? 0) * 1.04
  const fitting = TOPS.find(one => one >= needed) ?? 600
  // It comes down only when there is room to spare: else one trial would bring it down, and the next one up again
  const top = before && before.top > fitting && needed > 0.85 * fitting ? before.top : fitting, begins = blocksIn(session), head = begins.length ? HEAD + NAMES : HEAD
  const yOf = (seconds: number) => base - Math.min(1, seconds / top) * (base - head), xOf = (number: number) => SIDE + (number - 0.5) * step
  const r = Math.max(1.1, Math.min(0.36 * step + 0.7, 2.2)), low = (seconds: number, own: number) => Math.min(yOf(seconds), base - own)

  let dots = '', dry = '', over = '', full = '', hollow = '', line = ''
  // Of a thousand trials as many points of the line as there are pixels
  const every = Math.max(1, Math.floor(1 / step))
  for (const [i, trial] of trials.entries()) {
    const { number, rewarded } = trial, seconds = trial.durationS ?? 0, x = xOf(number)
    if (number !== picked) {
      const shape = shapeOf?.(trial) ?? 'circle'
      if (seconds > top) over += `M${px(x - 2.5)} ${head + 1}l2.5-4 2.5 4`
      else if (shape !== 'circle') {
        const drawn = shapeAt(shape, x, low(seconds, r), Math.max(rewarded ? 1.4 : 1.8, r + 0.3))
        if (rewarded) full += drawn
        else hollow += drawn
      } else if (rewarded) dots += `M${px(x)} ${px(low(seconds, r))}h0`
      else dry += ring(x, low(seconds, r), Math.max(1.7, r + 0.2))
    }
    const middle = number % every && i < trials.length - 1 ? null : medianAt(trials, i)
    if (middle !== null) line += `${line ? 'L' : 'M'}${px(x)} ${px(yOf(middle))}`
  }

  const tick = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(one => one * step >= 34) ?? 5000, end = xOf(last), lines = [top / 2, top]
  // The number of the last trial always stands there; one that would touch it goes
  const figures = [1, ...Array.from({ length: Math.floor(holds / tick) }, (_, i) => (i + 1) * tick)]
    .filter((number, i) => (!i || xOf(number) - xOf(1) > 24) && (!last || Math.abs(end - xOf(number)) > 26) && xOf(number) + 3.3 * String(number).length <= width)
  const one = picked === null ? undefined : trials.find(({ number }) => number === picked)
  const known = new Map(trials.map(trial => [trial.number, trial]))
  const blocks = begins.map(({ name, first }, i) => {
    const x = SIDE + (first - 1) * step, end = begins[i + 1] ? SIDE + (begins[i + 1]!.first - 1) * step : width
    return { name, x: Number(px(x + 3)), line: i ? `M${crisp(x)} 1V${base}` : '', fits: end - x > name.length * LETTER + 5 }
  })
  return {
    width, height, base, step, r, top, dots, dotWidth: Number(px(2 * r)), dry, over, full, hollow, blocks, head, median: line, known, last,
    grid: lines.map(value => rule(yOf(value), width)).join(''),
    axis: `${rule(base, width)}${figures.map(number => `M${crisp(xOf(number))} ${base}v4`).join('')}${last ? `M${crisp(end)} ${base}v4` : ''}`,
    sides: [...lines, 0].map(value => sideOf(value, yOf(value))),
    unit: { x: top > 99 ? SIDE + 1 : SIDE - 2, y: Math.round(yOf(top)) + 4 },
    feet: [
      ...figures.map((number): Foot => ({ text: String(number), x: xOf(number), anchor: 'middle' })),
      ...(last ? [{ text: String(last), x: Math.min(end, width - 1), anchor: end > width - 12 ? 'end' as const : 'middle' as const }] : [])
    ],
    key: !shapeOf && (dry || (one && !one.rewarded)) ? keyOf(session, { width, xOf, yOf, isRunning, count }, before) : null,
    picked: one ? { x: Number(px(xOf(one.number))), y: Number(px(yOf(one.durationS ?? 0))), stem: `M${px(xOf(one.number))} ${base}V${px(yOf(one.durationS ?? 0))}` } : null
  }
}

interface Scales { width: number, xOf(number: number): number, yOf(seconds: number): number, isRunning: boolean, count: number }
/** The key stands at the upper left or right, where fewer points lie under it, and stays there as long as the other side is not clearly better */
function keyOf({ trials }: SeenSession, { width, xOf, yOf, isRunning, count }: Scales, before: TimesChart | null): TimesChart['key'] {
  const under = (from: number, to: number) => trials.filter(({ number, durationS }) => xOf(number) > from && xOf(number) < to && yOf(durationS ?? 0) < HEAD + 14).length
  // At the right the trial that runs may grow through it
  const left = under(SIDE, SIDE + 72), right = under(width - 66, width) + (isRunning && xOf(count) > width - 70 ? 2 : 0), stays = before?.key ? 2 : 0
  const isLeft = before?.key && !before.key.isLeft ? left + stays < right : left <= right + stays, x = isLeft ? SIDE + 14 : width - 58
  return { ring: ring(x, HEAD + 6, 2.4), x: x + 6, y: HEAD + 10, isLeft }
}

/** The trial that runs: a line that grows, with a ring at its end; null while none does */
export function growingOf({ base, step, top, head }: TimesChart, { trial, state, heardAt, status }: SeenSession, now: number): { x: number, y: number, stem: string } | null {
  if (!trial || trial.endedAt !== null || status.trials === null || (state !== 'running' && state !== 'lost')) return null
  const seconds = Math.max(0, ((state === 'lost' ? heardAt : now) - trial.startedAt) / 1000), x = px(SIDE + (trial.number - 0.5) * step)
  const y = px(Math.min(base - Math.min(1, seconds / top) * (base - head), base - 2))
  return { x: Number(x), y: Number(y), stem: `M${x} ${base}V${y}` }
}

/** The trial whose point is nearest to the pointer, from side to side */
export function trialAt({ step, last, known }: TimesChart, x: number): Trial | null {
  if (!last || x < SIDE - 4 || x > SIDE + (last - 0.5) * step + 10) return null
  return known.get(Math.max(1, Math.min(Math.round((x - SIDE) / step + 0.5), last))) ?? null
}

/** null for a key that does not go along the trials. Without a picked one, the arrows begin at the last */
export function trialNext(key: string, picked: number | null, trials: readonly Trial[], across: number): number | null {
  const first = trials[0]?.number, last = trials.at(-1)?.number
  if (first === undefined || last === undefined) return null
  const from = picked ?? last + 1, to = {
    ArrowLeft: from - 1, ArrowRight: from + 1, ArrowUp: from - across, ArrowDown: from + across, Home: first, End: last, PageUp: from - 10, PageDown: from + 10
  }[key]
  return to === undefined ? null : Math.max(first, Math.min(to, last))
}

// ---- whether the last minute was whole ----

/** '' for well, 'is-none' for nothing, 'is-slow' for too few or late frames, and 'is-before' for what this window has not seen */
export interface MinutePart { kind: '' | 'is-none' | 'is-slow' | 'is-before', left: number, width: number }
/** The stimulus tells its late frames once in five seconds, so all five are marked */
const TOLD_MS = 5000

export function minuteOf(session: SeenSession, part: 'stimulus' | 'ball', now: number): MinutePart[] {
  const { state, heardAt, seenSince, lateAt, slow, trials, trial } = session, heard = Math.floor((state === 'lost' ? heardAt : now) / 1000) * 1000
  const began = Math.max(seenSince, (trials[0] ?? trial)?.startedAt ?? 0), ids: readonly FaultId[] = part === 'ball' ? ['samples'] : ['window', 'picture']
  const faults = session.alarms(heard).filter(({ id }) => ids.includes(id))
  const kindAt = (from: number): MinutePart['kind'] => {
    const to = from + 1000, isIn = (t: number, end: number) => t < to && end > from
    if (to <= began) return 'is-before'
    if (faults.some(({ t, lastsMs }) => isIn(t + 499, t + lastsMs))) return 'is-none'
    if (part === 'ball') return ''
    const isLate = lateAt !== null && isIn(lateAt - TOLD_MS, lateAt), isOff = slow !== null && slow.spans.some(one => isIn(one.from, one.to ?? heard))
    return isLate || isOff ? 'is-slow' : ''
  }
  const parts: MinutePart[] = []
  for (let i = 0; i < 60; i++) {
    const kind = kindAt(heard - (60 - i) * 1000), last = parts.at(-1)
    if (last?.kind === kind) last.width += 1
    else parts.push({ kind, left: i, width: 1 })
  }
  return parts.map(({ kind, left, width }) => ({ kind, left: Number((left / 0.6).toFixed(2)), width: Number((width / 0.6).toFixed(2)) }))
}
