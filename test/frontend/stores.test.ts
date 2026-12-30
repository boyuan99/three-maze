// What the main process keeps in the user-data folder (electron/stores.cjs): the scenes loaded from files and the
// experiments chosen for them, the records of past sessions and the rest. A file is written whole or not at all, and
// a damaged one is put aside.
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMain } from './mainProcess.ts'

type Kept = Record<string, unknown>
interface Store { read(): Promise<any>, change(edit: (kept: any) => unknown): Promise<boolean> }
interface Stores { scenes: Store, controlFiles: Store, sessions: Store, problems(): Promise<string[]>, settled(): Promise<void>, holdQuit(app: EventEmitter): void }
const MODULE = path.resolve(import.meta.dirname, '..', '..', 'electron', 'stores.cjs')
const { createStores } = createRequire(import.meta.url)(MODULE) as { createStores(folder: string): Stores }

let dir: string
let scenesFile: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-stores-'))
  scenesFile = path.join(dir, 'customScenes.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const scene = (id: string) => ({ id, config: { name: `Maze ${id}`, objects: [{ name: 'floor' }] } })
const A = scene('serial_custom_1')
const B = scene('serial_custom_2')
const keep = (stores: Stores, one: { id: string }) => stores.scenes.change(kept => { kept[one.id] = one })
const files = () => fs.readdirSync(dir).sort()
/** What an error of the disk looks like */
const failing = (code: string) => async () => { throw Object.assign(new Error(code), { code }) }

describe('a file of the user-data folder', () => {
  it('has what was kept in it from one start to the next, until it is taken out', async () => {
    const first = createStores(dir)
    expect([await first.scenes.read(), await keep(first, A), await keep(first, B)]).toEqual([{}, true, true])
    await first.controlFiles.change(kept => { kept[A.id] = { name: 'a.py' } })
    const next = createStores(dir)
    expect(await next.scenes.read()).toEqual({ [A.id]: A, [B.id]: B })
    await next.scenes.change(kept => { delete kept[A.id] })
    expect(await createStores(dir).scenes.read()).toEqual({ [B.id]: B })
    expect(await createStores(dir).controlFiles.read()).toEqual({ [A.id]: { name: 'a.py' } })
    expect(files()).toEqual(['controlFiles.json', 'customScenes.json'])
  })

  it('loses none of two changes that come at once', async () => {
    const stores = createStores(dir)
    await Promise.all([keep(stores, A), keep(stores, B), stores.scenes.change(kept => { kept.last = Object.keys(kept) })])
    expect(await stores.scenes.read()).toEqual({ [A.id]: A, [B.id]: B, last: [A.id, B.id] })
  })

  it('is on the disk before it takes the place of the old one, and is not written again if nothing changes', async () => {
    const write = vi.spyOn(fs.promises, 'writeFile')
    for (let i = 0; i < 2; i++) expect(await keep(createStores(dir), A)).toBe(true)
    expect(write.mock.calls).toEqual([[`${scenesFile}.tmp`, JSON.stringify({ [A.id]: A }, null, 2), { flush: true }]])
  })

  it('survives a write that is cut off, or that cannot replace it, and says that nothing was kept', async () => {
    const stores = createStores(dir)
    await keep(stores, A)
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (file, data) => {
      fs.writeFileSync(file as string, String(data).slice(0, 40))
      throw new Error('ENOSPC')
    })
    expect(await keep(stores, B)).toBe(false)
    vi.spyOn(fs.promises, 'rename').mockImplementationOnce(failing('EXDEV'))
    expect(await keep(stores, B)).toBe(false)
    expect(await stores.scenes.read()).toEqual({ [A.id]: A })
  })

  it('waits for a virus scanner that holds it for a moment', async () => {
    const stores = createStores(dir)
    await keep(stores, A)
    const read = vi.spyOn(fs.promises, 'readFile'), rename = vi.spyOn(fs.promises, 'rename')
    for (const code of ['EPERM', 'EBUSY']) for (const use of [read, rename]) use.mockImplementationOnce(failing(code))
    expect(await keep(stores, B)).toBe(true)
    expect([read.mock.calls.length, rename.mock.calls.length]).toEqual([3, 3])
    expect(await stores.scenes.read()).toEqual({ [A.id]: A, [B.id]: B })
  })

  it('is put aside, not overwritten, if it is damaged, and a sentence says so', async () => {
    await keep(createStores(dir), A)
    const whole = fs.readFileSync(scenesFile, 'utf8')
    const damaged = [whole.slice(0, -10), '', '\0'.repeat(whole.length), '[]', 'null', '7']
    const aside = (n: number) => `${scenesFile}.broken${n ? n + 1 : ''}`
    for (const [n, text] of damaged.entries()) {
      fs.writeFileSync(scenesFile, text)
      const stores = createStores(dir)
      expect(await stores.problems(), text).toEqual([`The list of imported mazes was damaged. A new one was begun; the old one is kept as ${aside(n)}.`])
      expect(await stores.scenes.read()).toEqual({})
      await keep(stores, B)
      expect(await stores.scenes.read()).toEqual({ [B.id]: B })
      expect(await stores.problems()).toHaveLength(1)
    }
    // An earlier one may be all that is left of something
    expect(damaged.map((_, n) => fs.readFileSync(aside(n), 'utf8'))).toEqual(damaged)
    expect(await createStores(dir).problems()).toEqual([])
  })

  it('stays as it is if it cannot be read, because another program goes on holding it', async () => {
    const stores = createStores(dir)
    await keep(stores, A)
    const read = vi.spyOn(fs.promises, 'readFile').mockImplementation(failing('EBUSY'))
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const tried = Promise.all([
      expect(keep(stores, B)).rejects.toThrow('EBUSY'), // the control window shows this
      expect(stores.scenes.read()).rejects.toThrow('EBUSY')
    ])
    await vi.advanceTimersByTimeAsync(3000)
    await tried
    read.mockRestore()
    expect(await stores.scenes.read()).toEqual({ [A.id]: A })
    expect(files()).toEqual(['customScenes.json'])
  })
})

it('a record is there or not after the program was killed in the middle of writing it, and the older ones are whole', async () => {
  const record = (n: number) => ({ sessionId: `s${n}`, startedAt: n, events: Array.from({ length: 40_000 }, (_, i) => ({ t: i, text: `of ${n}` })) })
  await createStores(dir).sessions.change(() => [record(0)])
  // Writes one after the other, and says when a write has begun
  const script = `
    const fs = require('fs'), { writeFile } = fs.promises
    fs.promises.writeFile = (...args) => { const done = writeFile(...args); process.stdout.write('.'); return done }
    const { sessions } = require(${JSON.stringify(MODULE)}).createStores(${JSON.stringify(dir)})
    const record = ${record};
    (async () => { for (let n = 1; ; n++) await sessions.change(kept => [record(n), kept.at(-1)]) })()`
  for (const [dots, wait] of [[1, 0], [2, 3], [3, 8]] as const) {
    const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
    let written = 0
    await new Promise<void>(resolve => child.stdout.on('data', (data) => { written += data.length; if (written >= dots) resolve() }))
    await new Promise(resolve => setTimeout(resolve, wait))
    child.kill('SIGKILL')
    await new Promise(resolve => child.once('close', resolve))
    const stores = createStores(dir)
    const kept = await stores.sessions.read() as Array<ReturnType<typeof record>>
    expect(await stores.problems()).toEqual([])
    expect(kept.at(-1)).toEqual(record(0))
    for (const { startedAt, events } of kept) expect([events.length, events.at(-1)!.text]).toEqual([40_000, `of ${startedAt}`])
    // What the kill has left behind is in nobody's way
    expect(await stores.sessions.change(all => all)).toBe(true)
  }
}, 30_000)

describe('the end of the program', () => {
  /** The program, which quits as Electron does: unless somebody holds it */
  function program() {
    const app = Object.assign(new EventEmitter(), {
      ends: 0,
      quit() {
        let isHeld = false
        app.emit('will-quit', { preventDefault: () => { isHeld = true } })
        if (!isHeld) app.ends++
      }
    })
    return app
  }

  it('waits for what is being kept, and only for that', async () => {
    const stores = createStores(dir)
    const app = program()
    stores.holdQuit(app)
    const kept = [keep(stores, A), keep(stores, B)]
    app.quit()
    expect(app.ends).toBe(0)
    await Promise.all(kept)
    await vi.waitFor(() => expect(app.ends).toBe(1), { interval: 1 })
    expect(await createStores(dir).scenes.read()).toEqual({ [A.id]: A, [B.id]: B })
    app.quit()
    expect(app.ends).toBe(2)
  })

  it('does not wait for ever for a disk that is silent', async () => {
    vi.useFakeTimers()
    vi.spyOn(fs.promises, 'readFile').mockImplementation(() => new Promise(() => {}))
    const stores = createStores(dir)
    const app = program()
    stores.holdQuit(app)
    keep(stores, A)
    app.quit()
    await vi.advanceTimersByTimeAsync(2900)
    expect(app.ends).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(app.ends).toBe(1)
  })
})

describe('what the pages keep', () => {
  it('scenes, their experiments and the records of sessions, through their functions', async () => {
    const main = await startMain(dir)
    const page = main.page()
    expect([await page.storeCustomScene!(A), await page.storeCustomScene!(B), await page.storeControlFile!(A.id, { name: 'a.py' })]).toEqual([true, true, true])
    expect([await page.deleteStoredScene!(B.id), await page.getStoredScenes!()]).toEqual([true, { [A.id]: A }])
    expect([await page.getStoredControlFiles!(), await page.deleteControlFile!(A.id), await page.getStoredControlFiles!()]).toEqual([{ [A.id]: { name: 'a.py' } }, true, {}])
  })

  it('is on the disk if they are told so, whatever its id is', async () => {
    const page = (await startMain(dir)).page()
    const odd = scene('__proto__')
    expect([await page.storeCustomScene!(odd), await page.storeControlFile!(odd.id, { name: 'a.py' })]).toEqual([true, true])
    for (const [file, kept] of [['customScenes.json', odd], ['controlFiles.json', { name: 'a.py' }]] as const) {
      expect(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')))).toEqual([[odd.id, kept]])
    }
  })

  it('at most 200 records of sessions, the newest first, one for each session', async () => {
    const record = (n: number, more = {}) => ({ sessionId: `hallway04_experiment-${n}`, startedAt: n, trials: n, ...more })
    const main = await startMain(dir)
    const page = main.page()
    expect(await page.getSessionRecords!()).toEqual([])
    for (const n of [5, 1, 3]) expect(await page.keepSessionRecord!(record(n))).toBe(true)
    expect(await page.keepSessionRecord!(record(3, { trials: 90, notes: ['of the page'] }))).toBe(true)
    expect(await page.getSessionRecords!()).toEqual([record(5), record(3, { trials: 90, notes: ['of the page'] }), record(1)])

    await main.stores.sessions.change(() => Array.from({ length: 200 }, (_, i) => record(1000 - i)))
    expect(await page.keepSessionRecord!(record(1001))).toBe(true)
    const kept = await page.getSessionRecords!()
    expect([kept.length, kept[0].startedAt, kept.at(-1).startedAt]).toEqual([200, 1001, 802])
  })

  it('no record without a session or its start, and none that another page or window sends', async () => {
    const main = await startMain(dir)
    const page = main.page()
    const record = { sessionId: 'a', startedAt: 1 }
    for (const none of [undefined, null, 'a', {}, { sessionId: 'a' }, { ...record, startedAt: '1' }, { ...record, sessionId: 7 }]) {
      expect(await page.keepSessionRecord!(none)).toBe(false)
    }
    await page.openScene!('hallway', { config: null })
    for (const other of [main.page(main.scenes()[0]), main.page(main.control, { url: 'file:///C:/Users/x/Downloads/page.html' })]) {
      expect([await other.keepSessionRecord!(record), await other.getSessionRecords!(), await other.getStoreProblems!()]).toEqual([false, null, null])
    }
    expect(files()).not.toContain('sessions.json')
    // Something else in the list, by hand or by a mistake, keeps nobody from adding to it
    await main.stores.sessions.change(() => [null, 7, record])
    expect(await page.keepSessionRecord!({ sessionId: 'b', startedAt: 2 })).toBe(true)
    expect(await page.getSessionRecords!()).toEqual([{ sessionId: 'b', startedAt: 2 }, record])
  })

  it('no record that is too long: every later one would hold up the main process, which reads and writes all of them', async () => {
    const main = await startMain(dir)
    const page = main.page()
    const long = (letters: number) => ({ sessionId: 'a', startedAt: 1, text: 'x'.repeat(letters - JSON.stringify({ sessionId: 'a', startedAt: 1, text: '' }).length) })
    expect(await page.keepSessionRecord!(long(100_001))).toBe(false)
    expect(files()).not.toContain('sessions.json')
    expect(await page.keepSessionRecord!(long(100_000))).toBe(true)
  })

  it('false if a record does not reach the disk', async () => {
    const main = await startMain(dir)
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(failing('ENOSPC'))
    expect(await main.page().keepSessionRecord!({ sessionId: 'a', startedAt: 1 })).toBe(false)
    vi.spyOn(fs.promises, 'readFile').mockImplementationOnce(failing('EIO'))
    expect(await main.page().keepSessionRecord!({ sessionId: 'a', startedAt: 1 })).toBe(false)
  })
})

it('opening a scene writes nothing, unless the scene is missing in the file, and does not wait for the file', async () => {
  const main = await startMain(dir)
  const page = main.page()
  await page.storeCustomScene!(A)
  const write = vi.spyOn(fs.promises, 'writeFile')
  await page.openScene!(A.id, { config: { ...A.config, name: 'As it is shown' } })
  await page.openScene!('hallway', { config: null, basePath: null })
  await page.openScene!('serial_custom_experiment_a.py', { config: A.config }) // stays in its files
  await main.settled()
  expect(write).not.toHaveBeenCalled()
  vi.spyOn(fs.promises, 'readFile').mockImplementationOnce(failing('EIO'))
  expect(await page.openScene!(B.id, { config: B.config })).toEqual({ isOpen: true, why: '' })
  main.scenes().at(-1)!.close()
  await new Promise(setImmediate)
  await main.settled()
  await page.openScene!(B.id, { config: B.config })
  await vi.waitFor(async () => expect(await page.getStoredScenes!()).toEqual({ [A.id]: A, [B.id]: B } satisfies Kept), { interval: 1 })
  expect(main.scenes()).toHaveLength(5)
})
