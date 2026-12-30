// Checks of the end-to-end bench (test/e2e/lib/checks.mjs) on the scene window: it shows the animal the stimulus
// and nothing else, it is black while the stimulus is blanked, and what a frame costs. Each check passes for a
// session as it has to be and fails for one with a single mistake. Then where the checks have their numbers from:
// the pictures (harness/picture.cjs) and the files that a session leaves.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { analyzeGateBundle, analyzeSession, blankChecks, stimulusChecks } from '../e2e/lib/checks.mjs'

const { brightest, imageStats } = createRequire(import.meta.url)('../e2e/harness/picture.cjs')

// What the bench has seen of a session: the page at a screenshot, the screenshot, and the time while it was black
const LOOK = { others: [] as string[], text: '', on_top: ['canvas'], pointer: ['none'], first_frame_ms: 104.2 as number | null, changes_before: 3, changes: 0 }
const SHOT = { name: 'final', brightest: 115, upper_right: 111 }
const BLACK = { name: 'mid', brightest: 0, upper_right: 0 } // while the stimulus was blanked
const STEP = { blank: true, painted_after_ms: 30 as number | null }
const WHILE_BLANK = { samples: 140, positions: 140, frame_rates: [60] }
const BLANK = { operator: ['observing', 'operator_done', 'operator_done'], steps: [STEP, { blank: false, painted_after_ms: 40 }], blanked: WHILE_BLANK, else: { samples: 144, positions: 143, frame_rates: [60, 59.8] } }

/** The checks that fail for a session with these differences from LOOK and SHOT */
function failing({ look = {}, shot = {} }) {
  const failed: string[] = []
  const session = { page: { states: [LOOK, { ...LOOK, ...look }] }, render: { shots: [{ ...SHOT, ...shot }] } }
  stimulusChecks(session, (name: string, ok: boolean) => { if (!ok) failed.push(name) })
  return failed
}

/** The checks that fail for a session that is blanked meanwhile, with these differences from SHOT, BLACK and BLANK */
function failingBlanked({ shot = {}, black = {}, blank = {}, softwareGl = false }) {
  const failed: string[] = []
  const session = { render: { shots: [{ ...SHOT, ...shot }, { ...BLACK, ...black }] }, blank: { ...BLANK, ...blank } }
  blankChecks(session, (name: string, ok: boolean) => { if (!ok) failed.push(name) }, { softwareGl })
  return failed
}

it('passes for the maze alone, and for a session that is black while it is blanked', () => {
  expect([failing({}), failingBlanked({})]).toEqual([[], []])
})

it.each(Object.entries({
  'an element besides the canvas': { others: ['div.panel'] },
  'text in the page': { text: 'Trial 3' },
  'something over the canvas': { on_top: ['canvas', 'p'] },
  'a mouse pointer': { pointer: ['auto'] },
  'a change of the page': { changes: 1 },
  'a bench that has not even seen how the page was built': { changes_before: 0 },
  'a page that never drew': { first_frame_ms: null }
}))('fails for %s', (_mistake, look) => {
  expect(failing({ look })).toEqual(['nothing_but_the_stimulus_in_the_page'])
})

it.each(Object.entries({
  'writing over the picture': { brightest: 255 },
  'a shade over the upper right corner': { upper_right: 33 },
  'a black picture': { brightest: 0, upper_right: 0 }
}))('fails for %s', (_mistake, shot) => {
  expect(failing({ shot })).toEqual(['upper_right_corner_shows_the_maze'])
})

it.each(Object.entries({
  'one pixel that is not black': [{ black: { brightest: 1 } }, 'blanked_picture_is_black'],
  'a picture that is still black afterwards': [{ shot: { brightest: 0 } }, 'blanked_picture_is_black'],
  'a picture that is never black': [{ blank: { steps: [{ ...STEP, painted_after_ms: null }] } }, 'blanked_picture_is_black'],
  'a picture that is black too late': [{ blank: { steps: [{ ...STEP, painted_after_ms: 600 }] } }, 'blanked_picture_is_black'],
  'a step that the backend refuses': [{ blank: { operator: ['observing', 'The session is ending', 'operator_done'] } }, 'operator_steps_done'],
  'samples without a position': [{ blank: { blanked: { ...WHILE_BLANK, positions: 105 } } }, 'session_goes_on_while_blanked'],
  'a silent frame clock': [{ blank: { blanked: { ...WHILE_BLANK, frame_rates: [] } } }, 'session_goes_on_while_blanked'],
  'slower frames': [{ blank: { blanked: { ...WHILE_BLANK, frame_rates: [30] } } }, 'session_goes_on_while_blanked']
} satisfies Record<string, [object, string]>))('fails for %s', (_mistake, [mistake, name]) => {
  expect(failingBlanked(mistake)).toEqual([name])
})

it('waits for no report of the frame clock with software rendering, which draws too few frames', () => {
  expect(failingBlanked({ blank: { blanked: { ...WHILE_BLANK, frame_rates: [] } }, softwareGl: true })).toEqual([])
})

// --- The pictures ---

/** A picture as Electron gives it: a wall in full light, and a box over it, with its place in parts of the width and height */
function picture(box = { left: 0, right: 0, bottom: 0, brightness: 0 }) {
  const [width, height] = [200, 125]
  const bytes = Buffer.alloc(4 * width * height, 111)
  for (let y = 0; y < box.bottom * height; y++) {
    bytes.fill(box.brightness, 4 * (y * width + Math.floor(box.left * width)), 4 * (y * width + Math.ceil(box.right * width)))
  }
  return { getSize: () => ({ width, height }), toBitmap: () => bytes }
}

it('finds a dark box in the upper right corner, though the wall beside and below it is in full light', () => {
  expect(imageStats(picture()).upper_right.max).toBe(111)
  for (const left of [0.54, 0.78]) { // with a long line of writing, and with a short one
    const { brightest, upper_right: corner } = imageStats(picture({ left, right: 0.986, bottom: 0.425, brightness: 33 }))
    expect([brightest, corner.max]).toEqual([111, 33])
  }
})

it('calls a picture black only if every pixel is', () => {
  const bytes = Buffer.from([...Array(99).fill([0, 0, 0, 255]), [0, 0, 1, 255]].flat())
  expect([brightest(bytes.subarray(0, -4)), brightest(bytes)]).toEqual([0, 1])
})

// --- The files ---

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true }) })

/** A folder with these files */
function folderWith(files: Record<string, string>) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-bench-stimulus-'))
  folders.push(folder)
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text)
  return folder
}

it('counts what the page received and sent while it was black, and at other times', () => {
  const steps = [{ blank: true, t_ms: 2000, painted_after_ms: 30 }, { blank: false, t_ms: 4000, painted_after_ms: 40 }]
  const frames: object[] = []
  for (let t = 1000; t < 6000; t += 500) { // the sample at 3 s gets no answer
    frames.push({ t_ms: t, dir: 'in', type: 'serial_data', seq: t / 500 })
    if (t !== 3000) frames.push({ t_ms: t + 10, dir: 'out', type: 'position_update', seq: t / 500 })
  }
  for (const [t, effectiveHz] of [[1900, 59.991], [3999, 60.004]]) {
    frames.push({ t_ms: t, dir: 'out', type: 'renderer_status', msg: { data: { details: { effectiveHz } } } })
  }
  const shots = [{ name: 'mid', brightest: 0, upper_right: { max: 0 } }, { name: 'final', brightest: 115, upper_right: { max: 111 } }]
  const operator = [{ type: 'observing' }, { type: 'operator_done' }, { type: 'operator_error', error: 'The session is ending' }]
  const dir = folderWith({
    'summary.json': JSON.stringify({ blank: steps, operator, dom: [{ name: 'mid' }, { name: 'final', ...LOOK }], shots }),
    'ws.jsonl': frames.map(frame => JSON.stringify(frame)).join('\n')
  })
  expect(analyzeSession(dir)).toMatchObject({
    blank: {
      steps,
      operator: ['observing', 'operator_done', 'The session is ending'],
      blanked: { samples: 4, positions: 3, frame_rates: [60] },
      else: { samples: 6, positions: 6, frame_rates: [59.99] }
    },
    page: { states: [{ name: 'mid' }, { name: 'final', ...LOOK }], pointer: ['none'] },
    render: { shots: [BLACK, SHOT] }
  })
})

it('takes what a frame costs from the seconds after the scene is loaded', () => {
  const [SCENE, GPU] = [11, 22]
  const events: object[] = [[SCENE, 1, 'CrRendererMain'], [GPU, 1, 'CrGpuMain']].map(([pid, tid, name]) => ({ ph: 'M', name: 'thread_name', pid, tid, args: { name } }))
  const task = (pid: number, ts: number, dur: number) => events.push({ ph: 'X', name: 'ThreadControllerImpl::RunTask', cat: 'toplevel', pid, tid: 1, ts, dur })
  for (let second = 0; second < 5; second++) {
    const frames = second === 0 ? 5 : 60 // it loads during the first second
    if (second === 0) task(SCENE, 0, 700_000)
    for (let n = 0; n < frames; n++) {
      const ts = second * 1e6 + n * 16_000
      events.push({ ph: 'X', name: 'FireAnimationFrame', cat: 'devtools.timeline', pid: SCENE, tid: 1, ts, dur: 400 })
      task(SCENE, ts, 500)
      task(SCENE, ts + 8000, 250)
      task(GPU, ts, 2000)
    }
  }
  const dir = folderWith({
    'gate.json': '{}',
    'process-events.jsonl': JSON.stringify({ kind: 'page-loaded', role: 'scene', os_process_id: SCENE }),
    'trace.json': JSON.stringify({ traceEvents: events })
  })
  expect(analyzeGateBundle(dir)).toMatchObject({ trace: { ms_per_frame: { renderer_main_thread: 0.75, gpu_main_thread: 2 } } })
})
