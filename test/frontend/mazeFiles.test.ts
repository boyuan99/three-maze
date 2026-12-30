// Images of mazes loaded from anywhere (electron/mazeFiles.cjs) and the URLs the scenes make of
// their asset paths (src/utils/resolveAssetPath.js).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAssetPath } from '../../src/utils/resolveAssetPath.js'

interface MazeFiles { baseFor(folder: string): string, respond(request: { url: string, method?: string }): Promise<Response> }
const require = createRequire(import.meta.url)
const { createMazeFiles } = require('../../electron/mazeFiles.cjs') as { createMazeFiles(options: { store: object }): MazeFiles }
const { createStores } = require('../../electron/stores.cjs')

let root: string
let tableFile: string
const started: Array<{ settled(): Promise<void> }> = []
/** The files of a program that has just started, and what it keeps */
function start() {
  const stores = createStores(path.join(root, 'user'))
  started.push(stores)
  return { files: createMazeFiles({ store: stores.mazeFolders }), stores }
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-files-'))
  tableFile = path.join(root, 'user', 'mazeFolders.json')
  fs.mkdirSync(path.join(root, 'T maze (left)', 'assets'), { recursive: true })
  fs.writeFileSync(path.join(root, 'T maze (left)', 'assets', 'wall 1 #a.png'), Buffer.from([1, 2, 3]))
  fs.writeFileSync(path.join(root, 'T maze (left)', 'sky.exr'), 'sky')
  fs.writeFileSync(path.join(root, 'T maze (left)', 'notes.txt'), 'private')
  fs.writeFileSync(path.join(root, 'secret.png'), 'outside')
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const { settled } of started.splice(0)) await settled()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('images of a maze anywhere on disk', () => {
  it('are served under the base URL the scene keeps, with the headers WebGL needs', async () => {
    const { files } = start()
    const base = files.baseFor(path.join(root, 'T maze (left)'))
    expect(base).toMatch(/^maze:\/\/m[0-9a-f]{16}\/$/)
    // As the scenes ask for them, odd names included
    const answer = await files.respond({ url: resolveAssetPath('assets/wall 1 #a.png', base) })
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get('access-control-allow-origin')]).toEqual([200, 'image/png', '*'])
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await files.respond({ url: resolveAssetPath('assets\\wall 1 #a.png', base) })).status).toBe(200)
    expect((await files.respond({ url: resolveAssetPath('sky.exr', base) })).status).toBe(200)
    expect((await files.respond({ url: resolveAssetPath('assets/none.png', base) })).status).toBe(404)
  })

  it('are not read for the question whether they are there', async () => {
    const { files } = start()
    const base = files.baseFor(path.join(root, 'T maze (left)')), read = vi.spyOn(fs.promises, 'readFile')
    fs.mkdirSync(path.join(root, 'T maze (left)', 'folder.png'))
    const ask = async (file: string) => (await files.respond({ url: base + file, method: 'HEAD' })).status
    expect(await ask('sky.exr')).toBe(200)
    expect(read.mock.calls.filter(([file]) => String(file).endsWith('sky.exr'))).toEqual([])
    expect([await ask('assets/none.png'), await ask('folder.png'), await ask('notes.txt')]).toEqual([404, 404, 404])
  })

  it('stay valid after a restart, because loaded scenes are kept', async () => {
    const first = start()
    const base = first.files.baseFor(path.join(root, 'T maze (left)'))
    first.files.baseFor(root)
    await first.stores.settled()
    const { files: later } = start()
    expect((await later.respond({ url: `${base}sky.exr` })).status).toBe(200)
    expect(later.baseFor(path.join(root, 'T maze (left)'))).toBe(base)
  })

  it('are the only thing served: no other kind of file, no other folder', async () => {
    const { files } = start()
    const base = files.baseFor(path.join(root, 'T maze (left)'))
    for (const bad of ['notes.txt', '../secret.png', '%2e%2e/secret.png', '..%2Fsecret.png', '..%5Csecret.png', 'assets/%2e%2e/%2e%2e/secret.png', '', 'assets', 'C%3A/x.png']) {
      expect((await files.respond({ url: base + bad })).status, bad).toBe(404)
    }
    expect((await files.respond({ url: 'maze://m0000000000000000/sky.exr' })).status).toBe(404)
    expect((await files.respond({ url: `${base}%zz.png` })).status).toBe(400)
  })

  it('are not served from what else may stand in the table', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fs.mkdirSync(path.dirname(tableFile), { recursive: true })
    for (const other of ['{', '[]', 'null', JSON.stringify({ x: root, m0123456789abcdef: 5 })]) {
      fs.writeFileSync(tableFile, other)
      const { files, stores } = start()
      for (const id of ['x', 'm0123456789abcdef']) expect((await files.respond({ url: `maze://${id}/secret.png` })).status).toBe(404)
      const base = files.baseFor(root)
      expect((await files.respond({ url: `${base}secret.png` })).status).toBe(200)
      await stores.settled()
      expect(JSON.parse(fs.readFileSync(tableFile, 'utf8'))).toMatchObject({ [base.slice('maze://'.length, -1)]: root })
    }
  })
})

describe('the table of the folders', () => {
  const folder = () => path.join(root, 'T maze (left)')
  const inTable = () => Object.values(JSON.parse(fs.readFileSync(tableFile, 'utf8')))
  let first: string // the base URL that a stored scene has
  beforeEach(async () => {
    const { files, stores } = start()
    first = files.baseFor(folder())
    await stores.settled()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each(['readFile', 'writeFile'] as const)('gets a folder with the next maze if it could not get it at once: %s', async (use) => {
    const { files, stores } = start()
    vi.spyOn(fs.promises, use).mockRejectedValueOnce(new Error('EIO'))
    const base = files.baseFor(root)
    await stores.settled()
    expect((await files.respond({ url: `${base}secret.png` })).status).toBe(200) // in this run
    expect(inTable()).toEqual([folder()])
    files.baseFor(root)
    await stores.settled()
    expect(inTable()).toEqual([folder(), root])
  })

  it('counts once it can be read; until then the folders are served that this start has named', async () => {
    const { readFile } = fs.promises
    const read = vi.spyOn(fs.promises, 'readFile').mockImplementation(((file: string, ...how: []) =>
      file === tableFile ? Promise.reject(new Error('EIO')) : readFile(file, ...how)) as typeof readFile)
    const { files } = start()
    const second = files.baseFor(root)
    expect((await files.respond({ url: `${first}sky.exr` })).status).toBe(404)
    expect((await files.respond({ url: `${second}secret.png` })).status).toBe(200)
    read.mockRestore()
    expect((await files.respond({ url: `${first}sky.exr` })).status).toBe(200)
  })

  it('is not read again for a folder that this start has named', async () => {
    const { files, stores } = start()
    const base = files.baseFor(folder())
    await stores.settled()
    const read = vi.spyOn(fs.promises, 'readFile')
    expect((await files.respond({ url: `${base}sky.exr` })).status).toBe(200)
    expect(read.mock.calls.map(([file]) => file)).toEqual([path.join(folder(), 'sky.exr')])
  })

  it('keeps the folders that another three-maze has added', async () => {
    const { files, stores } = start(), other = start()
    other.files.baseFor(root)
    await other.stores.settled()
    files.baseFor(path.join(root, 'third'))
    await stores.settled()
    expect(inTable()).toEqual([folder(), root, path.join(root, 'third')])
  })
})

describe('asset paths of a maze', () => {
  it('resolve as before inside the served app', () => {
    expect(resolveAssetPath('assets/a b.jpg', 'mazes/Hallway04/')).toBe('/mazes/Hallway04/assets/a b.jpg')
    expect(resolveAssetPath('assets/a.jpg')).toBe('/assets/a.jpg')
    expect(resolveAssetPath('/assets/a.jpg', 'maze://m0123456789abcdef/')).toBe('/assets/a.jpg')
    expect(resolveAssetPath('@/assets/a.jpg', 'maze://m0123456789abcdef/')).toBe('/assets/a.jpg')
    expect(resolveAssetPath('https://example.org/a.jpg', 'mazes/')).toBe('https://example.org/a.jpg')
  })

  it('lead to a file whose name has a sign that means something in an address, there too', () => {
    for (const name of ['wall 1 #a.png', '50%.png', '50%25.png', '#1 or #2?.png', 'wall.png']) {
      const { pathname } = new URL(resolveAssetPath(`assets/${name}`, 'mazes/T%20maze/'), 'http://127.0.0.1')
      expect(decodeURIComponent(pathname)).toBe(`/mazes/T maze/assets/${name}`)
    }
  })
})
