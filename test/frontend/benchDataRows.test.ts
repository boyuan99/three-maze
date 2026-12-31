// Three checks of the end-to-end bench (test/e2e/lib/checks.mjs) at the ends of a session. The data file begins
// with the first sample that the scene page answered, once its experiment was registered (data_rows_session_start).
// Each data row was logged by a message that the page sent (data_rows_match_position_updates): the bench records
// these until the scene window is gone, so it can miss the last ones. And the data file goes on to the last
// samples (data_file_complete): the backend reads some more once the page is gone. The last two only if the
// window is closed or Electron crashes: otherwise the page outlives the session.
import { expect, it } from 'vitest'
import { dataFileCheck, rowsFromUpdatesCheck, sampleCoverage, sessionStartCheck } from '../e2e/lib/checks.mjs'

const PERIOD_US = 50_000
const samples = [1, 2, 3, 4, 5, 6]

/** Whether the check passes if the bench has no message of the samples `missed`, for the six rows of a session */
function passes(missed: number[], path: string, options = {}) {
  const rows = samples.map(n => ({ ts: n * PERIOD_US, x: 0, y: n, theta: 0 }))
  const updates = samples.filter(n => !missed.includes(n)).map(n => ({ seq: n, x: 0, z: -n, theta: 0, before_start: false, newest_received: n }))
  const coverage = sampleCoverage(rows, PERIOD_US, samples.length, updates, 1 as never)
  let passed = false
  rowsFromUpdatesCheck({ summary: { quit: { path } }, data: { coverage } }, (_: string, ok: boolean) => { passed = ok }, options)
  return passed
}

/** What the bench finds in a session whose fifth sample is the first after experiment_start: rows as [sample, the update that it logs] */
function begun(answered: number[], rows: Array<[number, number]>, answeredBefore: number[] = []) {
  const updates = [...answeredBefore, ...answered].map(n => ({ seq: n, x: 0, z: -n, theta: 0, before_start: answeredBefore.includes(n), newest_received: n }))
  const coverage = sampleCoverage(rows.map(([n, of]) => ({ ts: n * PERIOD_US, x: 0, y: of, theta: 0 })), PERIOD_US, 9, updates, 5 as never)
  let passed = false
  sessionStartCheck({ ws: { start_out: [1] }, data: { coverage } }, (_: string, ok: boolean) => { passed = ok })
  return { passed, session: coverage.session! as unknown as { first_sample: number, samples_without_row: number } }
}

it('passes if the page answers the newest sample once its experiment is registered, and the data file begins with it', () => {
  expect(begun([4, 5, 6], [[4, 4], [5, 5], [6, 6]])).toMatchObject({ passed: true, session: { first_sample: 4, samples_without_row: 0 } })
  // The next sample came between
  expect(begun([5, 6], [[5, 5], [6, 6]]).passed).toBe(true)
  // The backend had read the next one by then, and logs the answer to that one no more
  expect(begun([4, 5, 6], [[5, 4], [6, 6]])).toMatchObject({ passed: true, session: { first_sample: 5, samples_without_row: 0 } })
})

it('fails if the page answers samples before that, or an old one, or if the first answer has no row', () => {
  expect(begun([4, 5], [[4, 1], [5, 5]], [1, 2, 3]).passed).toBe(false)
  expect(begun([3, 4, 5], [[3, 3], [4, 4], [5, 5]]).passed).toBe(false)
  expect(begun([4, 5, 6], [[5, 5], [6, 6]]).passed).toBe(false)
})

it('counts the samples that nobody answered after the start as lost', () => {
  expect(begun([8, 9], [[8, 8], [9, 9]])).toMatchObject({ passed: true, session: { first_sample: 5, samples_without_row: 3 } })
})

it('passes if every row has its message', () => {
  expect(passes([], 'app-quit')).toBe(true)
})

it('excuses the last rows only if the recording ended before the session', () => {
  expect(passes([5, 6], 'app-quit')).toBe(false)
  expect(passes([5, 6], 'close-window')).toBe(true)
  expect(passes([5, 6], 'app-quit', { afterCrash: true })).toBe(true)
})

it('excuses no row before a message that was recorded', () => {
  expect(passes([3], 'close-window')).toBe(false)
  expect(passes([3, 6], 'close-window')).toBe(false)
})

it('lets the data file end some samples early only if the page was gone first', () => {
  const complete = (samplesAfterLastRow: number, path: string, options = {}) => {
    const data = { rows: 9, bad_rows: 0, ends_with_crlf: true, lf_only: 0, ts_non_decreasing: true, samples_after_last_row: samplesAfterLastRow }
    let passed = false
    dataFileCheck({ summary: { quit: { path } }, data_files: ['hallway04.txt'], data }, (_: string, ok: boolean) => { passed = ok }, options)
    return passed
  }
  expect([3, 4].map(n => complete(n, 'app-quit'))).toEqual([true, false])
  expect([10, 11].map(n => complete(n, 'close-window'))).toEqual([true, false])
  expect([10, 11].map(n => complete(n, 'app-quit', { afterCrash: true }))).toEqual([true, false])
})
