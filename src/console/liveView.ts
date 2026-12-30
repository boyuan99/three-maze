// What the animal sees in a running session, drawn a second time and small, for the operator.
//
//   const view = createLiveView(element, { maze, aspect: 1920 / 1080, onChange })   // a new one for each session
//   view.addPositions(rows)        // the positions, as they come
//   view.setStatus(status)         // the status of the session, each time
//   view.setOn(isOn)               // the operator's switch
//   view.close()                   // gives everything back
//
//   createLiveView(element, { design, aspect, eyeHeight, onChange })                // the same for an experiment file
//   view.addEvents(events)              // the events of the session, before the positions that came with them; the new
//                                       // ones, or all of them each time, in any order
//   view.addPositions(rows, 'dusk')     // the world that they are in; left out: that of the rows before
//
// The view fills the width of the element, 0.2 s behind the stimulus. It says over the picture why it is not
// live: switched off, no position for a second, a black stimulus, a maze that cannot be drawn. `state` has
// the same for the page, and onChange gets it at every change, the first included; the page needs it for its
// switch, which the view turns off itself when the stimulus has late frames. For the font of the words there
// is the class live-view__words.
//
// `maze` is what the stimulus window gets: the maze's JSON with _basePath (src/stores/library.ts). `design` is an
// experiment file (design.ts), and `eyeHeight` that of the rig file. `aspect` is the width of the stimulus window by
// its height. The main process says all of this of the window that is open (shownScene in electron/preload.cjs).
//
// The same picture. A maze is loaded and drawn as the stimulus window does it (mazePicture.ts), with all quirks
// of v0.3, such as images whose colours are not decoded; an experiment file by the render host of v1
// (designPicture.ts). At the same size the pictures do not differ in a single pixel from the stimulus
// (test/render/liveView.mjs), also while it goes from one world to another.
//
// The way to another world. It begins with the last position in the old one, which the link of an experiment always has
// among those that it sends. What hides it, and for how long, the event `world_switch` says (protocol/v1/SPEC.md, section
// 10). Without the event it is taken from the task, if that has one way only to that world; an operator may have taken
// another one. If it has several, the view shows the new world at once. While the stimulus is black by the task or an
// operator, the view is, too, and it does not go on before the animal is where the light goes on.
//
// Why drawn again, and not captured from the stimulus window. A capture copies whole frames, as large as the
// screen, out of the one window that must not be disturbed. Drawn again, the picture asks nothing of that
// window, and has a ninth of the pixels of a 1920 x 1080 screen a third as often. Measured in hidden windows,
// captures took 35 to 56 ms each and 18 to 28 % of a core of the process that draws both; this view takes 8 %.
//
// What it costs. The view shares one process and the graphics card with the stimulus, whose timing comes
// first. So it draws at most 640 x 360 pixels, at most 20 times a second, nothing while the animal stands
// still, while nobody can see the view, or while it is off, and the shadows only once, because nothing but
// the eye moves in a maze. The status tells it of late frames of the stimulus (window.lateFrames, counted
// from the start of the session): then it draws only 5 pictures a second, and if there are more within a minute
// it switches itself off. Switched on again, it starts anew.
//
// Of an experiment with several worlds it reads the images of one when the animal comes there while somebody looks, and
// no others (designScene.ts), decodes a sky in another thread (sky.ts), and compiles no shader once it is open. Measured with
// test/perf/view/run.mjs beside a stimulus of 1920 x 1080, with the hardest of the ready-made designs, whose three worlds
// have a sky from an image and shadows each, and with an operator who sent the animal on every 4 s: no frame of the
// stimulus was late, with the view or without it. The process that draws both took 4 to 12 % of a core more. The view
// had 150 MB on the graphics card with one world, and about 365 once the animal had been in all three: it keeps what it has
// read, so that a world is there at once when the animal comes back.
//
// A page should show it, and the map (plan.ts), once before the animal runs. The first time on a PC, and again
// after an update of Electron or of the graphics driver, the process that draws both windows stops for 30 to
// 50 ms at a time to compile shaders for what is new on the page. Beside a running stimulus on a busy PC that
// made 1 to 7 of its frames late in nine of ten tries. From then on Chromium has the shaders on disk, and
// opening the view made no frame late in six tries.
import type { V0SceneConfig } from '../compat/v0/index.ts'
import type { Design } from './design.ts'
import { createDesignPicture } from './designPicture.ts'
import { createMazePicture } from './mazePicture.ts'
import { createMazeView } from './mazeView.ts'
import type { RendererClass, Visit } from './mazeView.ts'
import { isJump } from './plan.ts'
import type { PositionRow } from './plan.ts'

/** Size of the picture at most, px of the screen */
const WIDTH = 640
const HEIGHT = 360
/** Pictures a second, and after late frames of the stimulus */
const RATE = 20
const SLOW_RATE = 5
/** More late frames within this time after that, ms: the view switches itself off */
const LATE_AGAIN = 60_000
/**
 * The view shows what was this long ago, ms. Positions come every 100 ms, two at a time: so there is always a
 * next one, and the picture moves evenly from one to the other
 */
const DELAY = 200
/** Without a position for so long the view is not live, ms */
const STALE = 1000
/** So long after a change of worlds the event that tells of it is about that one, ms */
const SOON = 1000
/** An event has the time at which the runtime heard of it, up to so long after the position at which it happened, ms */
const HEARD = 100

/** What the view uses of the status of a session */
export interface ViewStatus {
  state?: string
  /** An operator has made the stimulus black */
  blank?: boolean
  /** Of an experiment file: the world in which the animal is, and who keeps the stimulus black, the task or an operator */
  world?: string
  blackBy?: readonly string[] | null
  /** The stimulus window: how many of its frames came late since the session began */
  window?: { lateFrames?: number }
}

/** An event of a session, of which the view needs those of the kind world_switch as the link has them, with `t` in ms since 1970 */
export interface ViewEvent {
  t: number
  kind: string
  /** The world to which the task or an operator has sent the animal, the spawn point on which it was put, if it has not kept its place, and what is seen of it */
  to?: string
  spawn?: string
  transition?: { type: string, duration_us?: number, color?: string }
}

export interface LiveState {
  /** Whether the picture is what the animal sees now */
  isLive: boolean
  isOn: boolean
  /** Why it is not live, or what else the operator should know; '' if there is nothing to say */
  words: string
}

interface CommonOptions {
  aspect: number
  onChange?: (state: LiveState) => void
  WebGLRenderer?: RendererClass
}
export type LiveViewOptions = CommonOptions
  & ({ maze: V0SceneConfig, design?: undefined } | { design: Design, eyeHeight?: number, maze?: undefined })

export interface LiveView {
  readonly state: LiveState
  /** `world`: that of an experiment in which these positions are, if it is not that of the ones before */
  addPositions(rows: readonly PositionRow[], world?: string): void
  addEvents(events: readonly ViewEvent[]): void
  setStatus(status: ViewStatus): void
  setOn(isOn: boolean): void
  close(): void
}

export function createLiveView(place: HTMLElement, options: LiveViewOptions): LiveView {
  const { aspect, onChange, WebGLRenderer } = options
  if (!(aspect > 0 && aspect < Infinity)) throw new TypeError(`live view: aspect must be a number above 0, not ${aspect}`)
  const picture = options.design ? createDesignPicture(options.design, { eyeHeight: options.eyeHeight, WebGLRenderer, onChange: () => say() })
    : createMazePicture(options.maze, aspect, WebGLRenderer)
  const view = createMazeView(place, {
    picture, name: 'live-view', style: `aspect-ratio: ${aspect}`,
    width: Math.round(Math.min(WIDTH, HEIGHT * aspect)), height: Math.round(Math.min(HEIGHT, WIDTH / aspect))
  })

  let isOn = true
  let rate = RATE
  let lateAt = -Infinity
  let lateFrames: number | null = null
  let status: ViewStatus = {}

  /** The last position that is due, and those after it, each with the stay in a world to which it belongs */
  const rows: Array<{ row: PositionRow, visit: Visit }> = []
  let visit: Visit = { world: null, since: null, from: null, transition: null, isInPlace: false }
  /** Changes of worlds of which an event has told, and no position yet; and the time of the last event of that kind */
  let told: Visit[] = []
  let heardUntil = -Infinity
  let ticks = 0
  /** Where the last picture was drawn: x, y, z and heading; and in which stay */
  let drawn: number[] = []
  let drawnIn: Visit | null = null
  /** The stimulus is black; and since when it is not */
  let isBlack = false
  let lightAt = -Infinity
  let state: LiveState = { isLive: false, isOn, words: '' }

  /** The stay to which a time belongs. The world can change around the animal between two positions: it goes on from the one to the other */
  function stayAt(time: number): Visit {
    const [{ visit }, next] = rows as [typeof rows[number], typeof rows[number]?]
    return next?.visit.isInPlace && next.visit.since !== null && time >= next.visit.since ? next.visit : visit
  }

  /** Draws where the animal was at a time, if it is somewhere else than in the last picture */
  function draw(time: number): void {
    const [{ row: a, visit }, next] = rows as [typeof rows[number], typeof rows[number]?], stay = stayAt(time)
    const b = next && (next.visit === visit || next.visit.isInPlace) ? next.row : null
    // Between two positions, unless the animal was put somewhere else, or turned, in between
    const part = b && !isJump(a, b) && Math.abs(b[4] - a[4]) < 1 ? (time - a[0]) / (b[0] - a[0]) : 0
    const at = (column: 1 | 2 | 3 | 4) => a[column] + (part ? part * (b![column] - a[column]) : 0)
    const place = [at(1), at(3), at(2), at(4)] as const
    if (!view.isGone && stay === drawnIn && !picture.isChanging && place.every((value, i) => value === drawn[i])) return
    drawn = [...place]
    drawnIn = stay
    const [x, y, z, heading] = place
    view.draw(() => picture.show({ x, y, z, heading }, time, stay))
  }

  function step(): void {
    const now = Date.now(), time = now - DELAY
    let over = 0
    while (rows[over + 1] && rows[over + 1]!.row[0] <= time) over++
    rows.splice(0, over) // at once: after a while in which nobody saw the window there are many
    const isThere = rows[0] !== undefined && rows[0].row[0] <= time, isWatched = view.isSeen() && isOn
    if (isThere && isWatched) picture.turnTo(stayAt(time), time)
    // Ticks are counted, not timed: after a late one the next would seem too early
    const isDue = ticks++ % (RATE / rate) === 0
    if (isWatched && view.canDraw() && isDue && !isDark(time) && isThere) draw(time)
    say(now)
  }

  /** Whether the picture of a time is black. An experiment tells afterwards that the light is on: until then the animal may have been elsewhere */
  const isDark = (time: number): boolean => isBlack || time < lightAt

  /** Why the picture is not what the animal sees now; '' if it is */
  function whyNotLive(now: number): string {
    if (view.trouble) return view.trouble
    if (!isOn) return rate === RATE ? 'Switched off' : 'Switched off, because the stimulus had late frames'
    if (status.state === 'ended' || status.state === 'failed') return 'The session is over'
    if (isDark(now - DELAY)) return 'The stimulus is black'
    if (view.waitsFor) return view.waitsFor
    const last = rows.at(-1)?.row
    if (!last || !drawn.length) return 'No position yet'
    return now - last[0] > STALE ? `No position for ${Math.floor((now - last[0]) / 1000)} s` : ''
  }

  function say(now = Date.now()): void {
    const why = whyNotLive(now)
    const slow = isOn && rate < RATE && `${rate} pictures a second, because the stimulus had late frames`
    const onTheWay = !why && picture.isChanging && `On the way to the world ${drawnIn!.world}`
    const more = [slow, onTheWay, view.missing].filter(Boolean).join('. '), words = [why, more].filter(Boolean).join('. ')
    if (state.isOn === isOn && state.isLive === !why && state.words === words) return
    state = { isLive: !why, isOn, words }
    // An old picture must not pass for a live one; a black stimulus is black here too
    view.say(why, more, isDark(now - DELAY))
    onChange?.(state)
  }

  /** The images of a world are read as soon as somebody tells that the animal goes there; but not for a view at which nobody looks */
  const expect = (world: string | null): void => { if (view.isSeen() && isOn) picture.expect(world) }

  /** Notes to which stay each position belongs */
  function addPositions(added: readonly PositionRow[], world?: string): void {
    for (const row of added) {
      const at = world ?? row[6] ?? visit.world, last = rows.at(-1)?.row
      const isPast = (time: number) => row[0] > time || (row[0] > time - HEARD && last !== undefined && isJump(last, row))
      // The last one, in case that no position came of an earlier stay there
      const i = told.map(one => one.world === at && (at === visit.world ? isPast(one.since!) : one.since! < row[0] + SOON)).lastIndexOf(true)
      const from = last ? { world: visit.world, x: last[1], y: last[3], z: last[2], heading: last[4] } : null
      if (i >= 0) {
        // It happened at the last position there, and the runtime heard of it a little later
        const { since, transition, isInPlace } = told[i]!, left = last && Math.abs(since! - last[0]) < HEARD ? last[0] : since!, [t, ...place] = row
        visit = { world: at, since: left, from, transition, isInPlace }
        told = told.slice(i + 1)
        // What hides the change is seen from then on, and not only from the first position in the new world on. Around an
        // animal that has kept its place the new world is there from then on, too (stayAt())
        if (transition!.type !== 'cut' && left < t && !isInPlace) rows.push({ row: [left, ...place], visit })
      } else if (at !== visit.world) {
        visit = { world: at, since: visit.world === null ? null : last?.[0] ?? null, from, transition: null, isInPlace: false }
        expect(at)
      }
      rows.push({ row, visit })
    }
  }

  function addEvents(events: readonly ViewEvent[]): void {
    const news = events.filter(({ t, kind, to }) => kind === 'world_switch' && to !== undefined && t > heardUntil).sort((a, b) => a.t - b.t)
    for (const { t, to, spawn, transition } of news as Array<ViewEvent & { to: string }>) {
      heardUntil = t
      const { type = 'cut', duration_us: us = 0, color = '#000000' } = transition ?? {}
      const way: Visit['transition'] = type === 'blank' || type === 'fade' ? { type, duration: us / 1e6, color } : { type: 'cut' }
      // The link also tells of all that happened before the view was opened
      if (t + us / 1000 < Date.now() - DELAY - SOON) continue
      expect(to)
      // The positions may have been faster
      const isIn = visit.world === to && visit.since !== null && visit.transition === null && Math.abs(visit.since - t) < SOON
      const isInPlace = spawn === undefined
      if (!isIn) told.push({ world: to, since: t, from: null, transition: way, isInPlace })
      else if (visit !== drawnIn) Object.assign(visit, { transition: way, isInPlace })
    }
  }

  function setOn(on: boolean): void {
    if (on === isOn) return
    isOn = on
    rate = RATE
    lateAt = -Infinity
    say()
  }

  function setStatus(next: ViewStatus): void {
    status = next
    // Opened in the middle of a session: the first position may not say in which world it is
    if (visit.world === null && next.world !== undefined) {
      visit.world = next.world
      picture.turnTo(visit, Date.now() - DELAY)
    }
    const now = Date.now(), { lateFrames: late = null } = next.window ?? {}
    if (isOn && late !== null && lateFrames !== null && late > lateFrames) {
      if (now - lateAt < LATE_AGAIN) isOn = false
      rate = SLOW_RATE
      lateAt = now
    }
    lateFrames = late
    const wasBlack = isBlack
    isBlack = next.blank === true || !!next.blackBy?.length
    if (isBlack !== wasBlack) {
      if (!isBlack && options.design) lightAt = now
      picture.darken(isBlack)
    }
    say()
  }

  const timer = setInterval(step, 1000 / RATE)

  say()
  return {
    get state() { return state },
    addPositions,
    addEvents,
    setStatus,
    setOn,
    close() {
      clearInterval(timer)
      view.close()
    }
  }
}
