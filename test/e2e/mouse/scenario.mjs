// A person at the stimulus window of a rehearsal, with mouse and keys, in the real program on a desktop that nobody sees
// (lib/own_desktop.py): hallway04 of v0.3 and of v1. The picture has to follow the mouse as in a game: in the next frame, by just the
// angle, however fast; the ball, the records and the way of the animal come after it. What is judged is what the graphics card is told
// to draw, frame by frame (watchPage.cjs), and what the rehearsal has written down. Backend, rig runtime, windows and pages are the
// program's own. Runs in the program's main process (designer/hook.cjs).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { session } from 'electron'

const START_MS = 60_000
/** In this time the ball has to have it all */
const REST_MS = 500
const DEGREES = 180 / Math.PI
/** Of a pixel (RAD_PER_PX in src/console/drive.js) */
const DEG_PER_PX = 0.0022 * DEGREES
const HALLWAYS = {
  v03: { row: 'serial_custom_experiment_hallway04_experiment.py', file: 'hallway04_experiment.py' },
  v1: { row: 'design:hallway04.experiment.json', file: 'hallway04.experiment.json' }
}

const median = values => [...values].sort((a, b) => a - b)[values.length >> 1]
/** The short way from one heading in rad to another, in degrees */
const between = (a, b) => (((b - a) * DEGREES + 540) % 360 + 360) % 360 - 180
/** All that some frames turn after a heading, also if that is more than half a turn; and the steps of it */
const steps = (from, frames) => frames.map(({ heading }, i) => between(i ? frames[i - 1].heading : from, heading))
const sum = values => values.reduce((all, value) => all + value, 0)
const rows = file => fs.readFileSync(file, 'utf8').trimEnd().split('\n').filter(line => !line.startsWith('#')).map(line => line.split('\t'))

export default async function scenario ({ app, check, fact, pageOf, sleep, until, windows }) {
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  await page.find('[data-key="page experiments"]')
  await page.evaluate(() => {
    window.runtimes = []
    window.electron.onRuntime(one => { window.runtimes.push(one) })
  })
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: fileURLToPath(new URL('watchPage.cjs', import.meta.url)) })
  // That of the results of the rehearsal before is no stimulus, nor is the one that keeps the screen black
  const stimulus = () => windows().find(window => window !== control && !window.webContents.getURL().endsWith('#/results') && !window.webContents.getURL().startsWith('data:'))

  for (const [version, { row, file }] of Object.entries(HALLWAYS)) {
    await page.atTheFront(async () => {
      await page.click(`[data-key="row experiment ${row}"]`)
      await page.find('[data-key="rehearse"]')
      await sleep(600)
      await page.click('[data-key="rehearse"]')
      await until('the rehearsal', async () => /^Rehearsal/.test(await page.text('.voice__state')), START_MS)
    })
    const window = stimulus(), its = pageOf(window), wc = window.webContents
    const seen = () => its.evaluate(() => window.seen)
    await until('pictures', async () => (await seen()).frames.length > 60, START_MS)
    window.focus()
    const { width, height } = window.getContentBounds()
    // Chromium takes what a mouse has moved from where it is on the screen, and leaves out what stays on its place in the window
    let globalX = 0, n = 0
    const mouse = (type, more) => wc.sendInputEvent({ type, x: (width >> 1) + n % 2, y: height >> 1, globalX, globalY: 0, ...more })
    const move = (px) => {
      globalX += px
      n++
      mouse('mouseMove')
    }
    const key = (type, keyCode, ...modifiers) => wc.sendInputEvent({ type, keyCode, modifiers })
    const isHeld = () => its.evaluate(() => document.pointerLockElement !== null)
    const take = async () => {
      move(0)
      for (const type of ['mouseDown', 'mouseUp']) mouse(type, { button: 'left', clickCount: 1 })
      await until('the pointer to be held', isHeld)
    }
    /** Does something, and what the frames show from then on until so many ms after it; `from`: the last one before */
    async function show (act, ms = REST_MS) {
      const before = await seen()
      await act()
      await sleep(ms)
      const { frames, moves, keys } = await seen()
      return { from: before.frames.at(-1), frames: frames.slice(before.frames.length), moves: moves.slice(before.moves.length), keys: keys.slice(before.keys.length) }
    }
    await take()

    // ---- the first move takes the ball from the walker; then one after the other: when is it seen? ----
    await show(() => move(60))
    const waits = [], wanders = []
    for (let i = 0; i < 20; i++) {
      const { from, frames, moves } = await show(() => move(i % 2 ? 60 : -60), 250 + 7 * i)
      const its = steps(from.heading, frames), first = frames.find((_, i) => Math.abs(its[i]) > 0.1)
      waits.push(first ? first.drawn - moves[0].time : Infinity)
      wanders.push(sum(its.map(Math.abs)) - 60 * DEG_PER_PX)
    }
    fact(`${version}: a move of 60 px is seen after ${median(waits).toFixed(1)} ms, at most ${Math.max(...waits).toFixed(1)}`)
    check(`${version}_mouse_is_seen_in_the_next_frame`, median(waits) < 34, waits)
    check(`${version}_and_the_picture_goes_there_and_nowhere_else`, median(wanders.map(Math.abs)) < 0.05 && Math.max(...wanders.map(Math.abs)) < 1, wanders)

    // ---- a flick ----
    const flick = await show(async () => {
      for (let i = 0; i < 4; i++) {
        move(250)
        await sleep(5) // some 15, by the clock of Windows
      }
    })
    const { time: last, heard } = flick.moves.at(-1), turns = steps(flick.from.heading, flick.frames), wanted = -DEG_PER_PX * sum(flick.moves.map(({ movementX }) => movementX))
    const turnedBy = ms => sum(turns.filter((_, i) => flick.frames[i].drawn <= last + ms)), next = flick.frames.find(({ began }) => began >= heard).drawn - last
    fact(`${version}: a flick of 1000 px in ${(last - flick.moves[0].time).toFixed(0)} ms turns the picture by ${turnedBy(next).toFixed(2)} degrees in the next frame, ${turnedBy(100).toFixed(2)} after 100 ms, ${turnedBy(REST_MS).toFixed(2)} after 500 ms; wanted: ${wanted.toFixed(2)}`)
    check(`${version}_flick_is_there_in_the_next_frame`, Math.abs(turnedBy(next) - wanted) < 0.05, turnedBy(next))
    check(`${version}_and_stays`, Math.abs(turnedBy(REST_MS) - wanted) < 0.05 && sum(turns.map(Math.abs)) < Math.abs(wanted) + 0.05, turns)
    const rested = flick.frames.at(-1).heading

    // ---- an arrow, with the pointer held ----
    const arrow = await show(async () => {
      key('keyDown', 'Left')
      await sleep(500)
      key('keyUp', 'Left')
    })
    const arrowTurns = steps(arrow.from.heading, arrow.frames), paces = arrowTurns.map((step, i) => step / ((arrow.frames[i].drawn - (arrow.frames[i - 1] ?? arrow.from).drawn) / 1000)).filter(pace => pace)
    fact(`${version}: an arrow turns by ${sum(arrowTurns).toFixed(1)} degrees, ${median(paces).toFixed(0)} a second`)
    check(`${version}_arrow_turns_at_its_pace_in_every_frame`, Math.abs(median(paces) - 120) < 6 && Math.min(...paces) > -1 && paces.length > 20, paces)

    // ---- it goes where one looks: to a place in the middle of the hallway, the key right behind the mouse ----
    const { x, z } = arrow.frames.at(-1), goal = { x: 0, z: z > 0 ? -40 : 40 }
    const aim = between(arrow.frames.at(-1).heading, Math.atan2(x - goal.x, z - goal.z))
    const walk = await show(async () => {
      move(Math.round(-aim / DEG_PER_PX))
      key('keyDown', 'W')
      await sleep(600)
      key('keyUp', 'W')
    }, 300)
    const begin = walk.frames.find(frame => Math.hypot(frame.x - x, frame.z - z) > 5), end = walk.frames.at(-1)
    const way = begin && between(end.heading, Math.atan2(begin.x - end.x, begin.z - end.z))
    fact(`${version}: it goes ${way?.toFixed(2)} degrees beside where one looks, after a turn of ${aim.toFixed(0)}`)
    check(`${version}_animal_goes_where_one_looks`, Math.abs(way) < 1 && Math.hypot(end.x - x, end.z - z) > 12, { begin, end, way })

    const starts = []
    for (let i = 0; i < 12; i++) {
      const tap = await show(async () => {
        key('keyDown', i % 2 ? 'S' : 'W')
        await sleep(100)
        key('keyUp', i % 2 ? 'S' : 'W')
      }, 250 + 7 * i)
      const set = tap.frames.find(frame => Math.hypot(frame.x - tap.from.x, frame.z - tap.from.z) > 0.05)
      starts.push(set ? set.drawn - tap.keys[0].time : Infinity)
    }
    fact(`${version}: a key that runs is seen after ${median(starts).toFixed(0)} ms, at most ${Math.max(...starts).toFixed(0)}`)
    check(`${version}_key_is_seen_within_two_samples_or_so`, median(starts) < 130, starts)

    // ---- the pointer is let go ----
    const free = await show(async () => {
      key('keyDown', 'Escape')
      key('keyUp', 'Escape')
      await until('the pointer to be free', async () => !await isHeld())
      move(200)
    })
    check(`${version}_nothing_is_seen_of_letting_go`, Math.max(...steps(free.from.heading, free.frames).map(Math.abs)) < 0.05, free.frames.length)

    // ---- the end of a trial puts the animal back, while the mouse is at rest; from there it goes on ----
    await sleep(1500) // for so long after Escape Chromium gives nobody the pointer
    await take()
    const trial = await show(async () => {
      key('keyDown', 'Shift')
      key('keyDown', 'W', 'shift')
      await until('the start of the next trial', async () => {
        const { frames } = await seen()
        return frames.slice(-60).some((frame, i, those) => i && Math.hypot(frame.x - those[i - 1].x, frame.z - those[i - 1].z) > 20)
      })
      key('keyUp', 'W')
      key('keyUp', 'Shift')
    })
    const place = trial.frames.findIndex((frame, i, those) => i && Math.hypot(frame.x - those[i - 1].x, frame.z - those[i - 1].z) > 20)
    check(`${version}_heading_of_the_start_holds_at_once`, trial.frames.slice(place).every(({ heading }) => Math.abs(heading * DEGREES) < 0.05), trial.frames[place])
    const on = await show(() => move(-100))
    check(`${version}_and_the_mouse_goes_on_from_there`, Math.abs(on.frames.at(-1).heading * DEGREES - 100 * DEG_PER_PX) < 0.05, on.frames.at(-1))

    // ---- what it has written down ----
    const { folder } = (await page.evaluate(() => window.runtimes)).at(-1) ?? {}
    await page.evaluate(file => window.electron.closeStimulusWindow(file), file)
    await until('its end', () => !stimulus(), START_MS)
    let headings
    if (version === 'v1') {
      const [head, ...poses] = rows(path.join(folder, 'pose.tsv')), [names, ...frames] = rows(path.join(folder, 'frames.tsv'))
      headings = poses.map(pose => Number(pose[head.indexOf('yaw_rad')]))
      const looked = frames.filter(frame => Number(frame[names.indexOf('flags')]) & 128).length
      check('v1_frame_log_says_which_headings_were_the_mouses', looked > 30 && looked < frames.length / 2, { looked, frames: frames.length })
    } else {
      const data = path.join(process.env.THREEMAZE_SIM_DIR, 'three-maze-data', 'rehearsals')
      headings = rows(path.join(data, fs.readdirSync(data).find(name => /^rehearsal_hallway04_experiment-\d{8}-\d{6}\.txt$/.test(name)))).map(row => Number(row[2]))
    }
    const there = headings.findIndex(heading => Math.abs(between(heading, rested)) < 0.1)
    const left = headings.slice(0, there).findLastIndex(heading => Math.abs(between(heading, flick.from.heading)) < 0.1)
    fact(`${version}: the record has the heading after the flick ${there - left} samples after that before it`)
    check(`${version}_record_has_where_one_looked`, there > 0 && left >= 0 && there - left <= 4, { rested, there, left })
  }
  app.quit()
  await until('the program to quit', () => false, START_MS)
}
