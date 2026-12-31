// The records of past sessions on the disk (electron/records.cjs), as the pages meet them: one file for each month, taken over once from the one file of an
// earlier version, none lost however many there are, and what a person says of a session apart from what the program writes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMain } from './mainProcess.ts'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-records-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const at = (month: string, day = 1) => Date.parse(`${month}-${String(day).padStart(2, '0')}T12:00:00Z`)
const record = (sessionId: string, startedAt: number, more = {}) => ({ sessionId, startedAt, trials: 1, ...more })
const page = async () => (await startMain(dir)).page()
const file = (name: string) => path.join(dir, 'sessions', name)
const files = () => fs.existsSync(path.join(dir, 'sessions')) ? fs.readdirSync(path.join(dir, 'sessions')).sort() : []
const ids = (all: Array<{ sessionId: string }>) => all.map(({ sessionId }) => sessionId)
const failing = (code: string) => async () => { throw Object.assign(new Error(code), { code }) }

describe('the records', () => {
  it('come back all of them, the newest first, one for each session, from a file for each month', async () => {
    const first = await page()
    expect(await first.getSessionRecords!()).toEqual([])
    for (const [id, month] of [['b', '2026-11'], ['a', '2025-01'], ['c', '2026-12']] as const) expect(await first.keepSessionRecord!(record(id, at(month)))).toBe(true)
    expect(await first.keepSessionRecord!(record('b', at('2026-11'), { trials: 90, notes: ['of the page'] }))).toBe(true)
    expect(await (await page()).getSessionRecords!()).toEqual([record('c', at('2026-12')), record('b', at('2026-11'), { trials: 90, notes: ['of the page'] }), record('a', at('2025-01'))])
    expect(files()).toEqual(['2025-01.json', '2026-11.json', '2026-12.json'])
    expect(fs.existsSync(path.join(dir, 'sessions.json'))).toBe(false)
  })

  it('are never too many: none goes for a new one', async () => {
    fs.mkdirSync(path.join(dir, 'sessions'))
    fs.writeFileSync(file('2026-12.json'), JSON.stringify(Array.from({ length: 3000 }, (_, i) => record(`s${i}`, at('2026-12') - i))))
    const own = await page()
    expect(await own.keepSessionRecord!(record('new', at('2026-12') + 1))).toBe(true)
    const kept = await own.getSessionRecords!()
    expect([kept.length, kept[0].sessionId, kept.at(-1).sessionId]).toEqual([3001, 'new', 's2999'])
  })

  it('of one session stay one, also if a page that was loaded again has its beginning in another month', async () => {
    const own = await page(), turn = Date.parse('2026-12-01T00:00:00Z')
    await own.getSessionRecords!()
    await own.keepSessionRecord!(record('a', turn + 1))
    await own.keepSessionRecord!(record('a', turn - 1, { trials: 2 }))
    expect(await own.getSessionRecords!()).toEqual([record('a', turn - 1, { trials: 2 })])
    const next = await page()
    await next.getSessionRecords!()
    await next.keepSessionRecord!(record('a', turn - 1, { trials: 3 }))
    expect(await next.getSessionRecords!()).toMatchObject([{ trials: 3 }])
  })

  it('are kept by the page of the control window alone, with a session and its start, and not too long', async () => {
    const main = await startMain(dir), own = main.page(), good = record('a', 1)
    for (const none of [undefined, null, 'a', {}, { sessionId: 'a' }, { ...good, startedAt: '1' }, { ...good, sessionId: 7 }, { ...good, startedAt: -1 }, { ...good, startedAt: 1e16 }]) expect(await own.keepSessionRecord!(none)).toBe(false)
    await own.openScene!('hallway', { config: null })
    for (const other of [main.page(main.scenes()[0]), main.page(main.control, { url: 'file:///C:/Users/x/Downloads/page.html' })]) {
      expect([await other.keepSessionRecord!(good), await other.getSessionRecords!(), await other.getStoreProblems!(), await other.addToSessionRecords!(['a'], { note: 'x' }), await other.discardRehearsals!(['a'])]).toEqual([false, null, null, false, null])
    }
    // Every later one of its month would be read and written with it
    const long = (letters: number) => ({ sessionId: 'a', startedAt: 1, text: 'x'.repeat(letters - JSON.stringify({ sessionId: 'a', startedAt: 1, text: '' }).length) })
    expect(await own.keepSessionRecord!(long(100_001))).toBe(false)
    expect(files()).toEqual([])
    expect(await own.keepSessionRecord!(long(100_000))).toBe(true)
  })

  it('do not go with something else in their file, and it keeps nobody from adding to them', async () => {
    fs.mkdirSync(path.join(dir, 'sessions'))
    fs.writeFileSync(file('1970-01.json'), JSON.stringify([null, 7, record('a', 1)]))
    const own = await page()
    expect(await own.keepSessionRecord!(record('b', 2))).toBe(true)
    expect(await own.getSessionRecords!()).toEqual([record('b', 2), record('a', 1)])
  })

  it('of a month whose file is damaged are put aside, and no others', async () => {
    const first = await page()
    for (const month of ['2026-10', '2026-11', '2026-12']) await first.keepSessionRecord!(record(month, at(month)))
    fs.writeFileSync(file('2026-11.json'), '[{"sessionId": "2026-1')
    const next = await page()
    expect(await next.getStoreProblems!()).toEqual([`The list of the sessions of 2026-11 was damaged. A new one was begun; the old one is kept as ${file('2026-11.json.broken')}.`])
    expect(ids(await next.getSessionRecords!())).toEqual(['2026-12', '2026-10'])
    await next.keepSessionRecord!(record('new', at('2026-11', 5)))
    expect(ids(await next.getSessionRecords!())).toEqual(['2026-12', 'new', '2026-10'])
    expect(fs.readFileSync(file('2026-11.json.broken'), 'utf8')).toBe('[{"sessionId": "2026-1')
  })

  it('that do not reach the disk are told of, and one that cannot be read now is not taken for an empty one', async () => {
    const own = await page()
    await own.keepSessionRecord!(record('a', 1))
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(failing('ENOSPC'))
    expect(await own.keepSessionRecord!(record('b', 2))).toBe(false)
    vi.spyOn(fs.promises, 'readFile').mockImplementationOnce(failing('EIO'))
    expect(await own.keepSessionRecord!(record('b', 2))).toBe(false)
    vi.spyOn(fs.promises, 'readFile').mockImplementationOnce(failing('EIO'))
    await expect(own.getSessionRecords!()).rejects.toThrow('EIO')
    expect(ids(await own.getSessionRecords!())).toEqual(['a'])
  })

  it('are read once for all who ask at the same time', async () => {
    await (await page()).keepSessionRecord!(record('a', 1))
    const own = await page(), read = vi.spyOn(fs.promises, 'readFile')
    await Promise.all([own.getSessionRecords!(), own.getStoreProblems!()])
    await own.getStoreProblems!()
    expect(read.mock.calls.filter(([name]) => String(name).endsWith('1970-01.json'))).toHaveLength(1)
  })
})

describe('the one file of an earlier version', () => {
  const former = (all: unknown[]) => fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(all))
  const text = () => fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8')

  it('is taken over, and stays as it is', async () => {
    former([record('c', at('2026-12')), null, record('b', at('2026-11')), record('a', at('2026-11', 3) - 1e9)])
    const before = text(), own = await page()
    expect(ids(await own.getSessionRecords!())).toEqual(['c', 'b', 'a'])
    expect([text(), files()]).toEqual([before, ['2026-10.json', '2026-11.json', '2026-12.json', 'taken-over.json']])
  })

  it('is taken over also into a file in which there is something else', async () => {
    fs.mkdirSync(path.join(dir, 'sessions'))
    fs.writeFileSync(file('1970-01.json'), JSON.stringify([null, 7, record('b', 2)]))
    former([record('a', 1)])
    expect(ids(await (await page()).getSessionRecords!())).toEqual(['b', 'a'])
  })

  it('comes before a record that is kept meanwhile, and does not put the old one in its place', async () => {
    former([record('a', 1), record('b', 2)])
    const own = await page()
    expect(await own.keepSessionRecord!(record('b', 2, { trials: 9 }))).toBe(true)
    expect(await (await page()).getSessionRecords!()).toEqual([record('b', 2, { trials: 9 }), record('a', 1)])
  })

  it('is asked at each start only for what that version has kept since: nothing that was deleted here comes back', async () => {
    former([record('b', 2, { isRehearsal: true }), record('a', 1)])
    const own = await page()
    expect(await own.discardRehearsals!(['b'])).toEqual([{ sessionId: 'b', isGone: true, files: 0, why: '' }])
    expect(ids(await (await page()).getSessionRecords!())).toEqual(['a'])
    former([record('c', 3), record('b', 2, { isRehearsal: true }), record('a', 1, { trials: 77 })])
    expect(await (await page()).getSessionRecords!()).toEqual([record('c', 3), record('a', 1)])
  })

  it('is taken over with the next question if the disk did not take it', async () => {
    former([record('a', 1)])
    const own = await page()
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(failing('ENOSPC'))
    await expect(own.getSessionRecords!()).rejects.toThrow('the disk does not take what an earlier version has kept of them')
    expect(ids(await own.getSessionRecords!())).toEqual(['a'])
  })

  it('that is damaged is put aside, as ever, and costs no record of this one', async () => {
    await (await page()).keepSessionRecord!(record('a', 1))
    fs.writeFileSync(path.join(dir, 'sessions.json'), '[{')
    const own = await page()
    expect(await own.getStoreProblems!()).toEqual([`The list of past sessions was damaged. A new one was begun; the old one is kept as ${path.join(dir, 'sessions.json.broken')}.`])
    expect(ids(await own.getSessionRecords!())).toEqual(['a'])
  })
})

describe('what a person says of a session', () => {
  it('stands apart from what the program writes, which neither changes nor loses it', async () => {
    const own = await page()
    await own.keepSessionRecord!(record('a', 1, { animal: 'M0471' }))
    expect(await own.addToSessionRecords!(['a'], { note: 'Spout moved' })).toBe(true)
    expect(await own.addToSessionRecords!(['a'], { animal: 'M0417' })).toBe(true)
    // The session goes on, or a page that knows nothing of it writes what it has
    expect(await own.keepSessionRecord!(record('a', 1, { animal: 'M0471', trials: 5, added: { note: 'of the page' } }))).toBe(true)
    expect(await (await page()).getSessionRecords!()).toEqual([record('a', 1, { animal: 'M0471', trials: 5, added: { note: 'Spout moved', animal: 'M0417' } })])
  })

  it('is lost by none of two that come at once', async () => {
    const own = await page()
    await own.keepSessionRecord!(record('a', 1))
    await Promise.all([own.keepSessionRecord!(record('a', 1, { trials: 2 })), own.addToSessionRecords!(['a'], { note: 'x' }), own.keepSessionRecord!(record('a', 1, { trials: 3 })), own.addToSessionRecords!(['a'], { isArchived: true })])
    expect(await own.getSessionRecords!()).toEqual([record('a', 1, { trials: 3, added: { note: 'x', isArchived: true } })])
  })

  it('holds for several at once, of several months, and can be taken back without a trace', async () => {
    const own = await page()
    for (const month of ['2026-10', '2026-11', '2026-12']) await own.keepSessionRecord!(record(month, at(month)))
    const next = await page() // which has not read them yet
    expect(await next.addToSessionRecords!(['2026-12', '2026-10'], { isArchived: true })).toBe(true)
    expect((await next.getSessionRecords!()).map(({ added }: any) => added)).toEqual([{ isArchived: true }, undefined, { isArchived: true }])
    await next.addToSessionRecords!(['2026-12', '2026-10'], { isArchived: false })
    expect(await next.getSessionRecords!()).toEqual(['2026-12', '2026-11', '2026-10'].map(month => record(month, at(month))))
  })

  it('is nothing but a note, a name and whether it is put away, and says so if it is not kept', async () => {
    const own = await page()
    await own.keepSessionRecord!(record('a', 1))
    for (const wrong of [null, { trials: 5 }, { note: 7 }, { note: 'x'.repeat(1001) }, { animal: 'x'.repeat(101) }, { isArchived: 'yes' }, { constructor: 'x' }]) expect(await own.addToSessionRecords!(['a'], wrong)).toBe(false)
    expect(await own.addToSessionRecords!('a', { note: 'x' })).toBe(false)
    expect(await own.addToSessionRecords!(['a', 'unknown'], { note: 'x' })).toBe(false)
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(failing('ENOSPC'))
    expect(await own.addToSessionRecords!(['a'], { note: 'x' })).toBe(false)
    expect(await own.getSessionRecords!()).toEqual([record('a', 1)])
    // The file with it was damaged meanwhile: there is nothing any more to which it could be added
    fs.writeFileSync(file('1970-01.json'), '[{')
    expect(await own.addToSessionRecords!(['a'], { note: 'x' })).toBe(false)
  })
})
