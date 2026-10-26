// Rig mode's built renderer (electron/rigRenderer.cjs, plan item REN-26): the dist hash, the server
// that serves the build from memory on its port, and that the e2e bench's build and `vite build`
// (which `npm run rig` runs) give the same artefact.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const { DEFAULT_RIG_PORT, loadRendererDir, rigRendererPort, serveRendererDir, contentType } = require('../../electron/rigRenderer.cjs')

const temp: string[] = []
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-rig-renderer-'))
  temp.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of temp) fs.rmSync(dir, { recursive: true, force: true })
})

/** Writes files (path -> content) into a new folder, in the order given */
function tree(files: Array<[string, string | Buffer]>): string {
  const root = tempDir()
  for (const [rel, data] of files) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), data)
  }
  return root
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

const FILES: Array<[string, string | Buffer]> = [
  ['index.html', '<!doctype html><script type="module" src="./assets/index-abc.js"></script>'],
  ['assets/index-abc.js', 'console.log(1)\n'],
  ['assets/Z.css', 'body{}'],
  ['mazes/Hallway04/Hallway04.json', '{"name":"Hallway04"}'],
  ['mazes/Hallway04/assets/wall.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])],
  ['a.txt', '']
]

describe('dist hash', () => {
  it('is the SHA-256 of a sha256sum-style manifest with sorted, /-separated paths', async () => {
    const r = await loadRendererDir(tree(FILES))
    const sorted = [...FILES].sort((a, b) => (a[0] < b[0] ? -1 : 1))
    const manifest = sorted.map(([rel, data]) => `${sha256(data)}  ${rel}\n`).join('')
    expect(r.manifest).toBe(manifest)
    expect(r.sha256).toBe(sha256(manifest))
    expect(r.files).toBe(FILES.length)
    expect(r.bytes).toBe(FILES.reduce((n, [, d]) => n + Buffer.byteLength(d), 0))
    // Code-unit order: upper case before lower case, '/' before letters
    expect(r.manifest.split('\n').filter(Boolean).map((l: string) => l.slice(66))).toEqual(
      ['a.txt', 'assets/Z.css', 'assets/index-abc.js', 'index.html', 'mazes/Hallway04/Hallway04.json', 'mazes/Hallway04/assets/wall.png'])
  })

  it('depends on the paths and bytes only: not on the folder, the order of writing or file times', async () => {
    const a = await loadRendererDir(tree(FILES))
    const bRoot = tree([...FILES].reverse())
    const old = new Date('2020-01-01T00:00:00Z')
    fs.utimesSync(path.join(bRoot, 'index.html'), old, old)
    const b = await loadRendererDir(bRoot)
    expect(b.sha256).toBe(a.sha256)
  })

  it('changes with a byte, a name or an extra empty file', async () => {
    const base = (await loadRendererDir(tree(FILES))).sha256
    const changed = FILES.map(([rel, data]): [string, string | Buffer] => [rel, rel === 'assets/index-abc.js' ? 'console.log(2)\n' : data])
    const renamed = FILES.map(([rel, data]): [string, string | Buffer] => [rel === 'assets/Z.css' ? 'assets/z.css' : rel, data])
    const extra: Array<[string, string | Buffer]> = [...FILES, ['assets/empty.js', '']]
    const hashes = [base]
    for (const files of [changed, renamed, extra]) hashes.push((await loadRendererDir(tree(files))).sha256)
    expect(new Set(hashes).size).toBe(4)
  })

  it('refuses a folder without index.html, naming the command that builds it', async () => {
    await expect(loadRendererDir(tree([['assets/x.js', '']]))).rejects.toThrow(/index\.html missing.*npm run rig/)
  })
})

describe('server', () => {
  async function get(url: string, method = 'GET') {
    const response = await fetch(url, { method })
    return { status: response.status, type: response.headers.get('content-type'), length: response.headers.get('content-length'), cache: response.headers.get('cache-control'), body: Buffer.from(await response.arrayBuffer()) }
  }

  it('serves the files from memory on 127.0.0.1, index.html for /, and counts the requests', async () => {
    const root = tree(FILES)
    const renderer = await loadRendererDir(root)
    // Changed on disk after loading: the server still serves what was hashed
    fs.writeFileSync(path.join(root, 'assets', 'index-abc.js'), 'tampered')
    const server = await serveRendererDir(renderer)
    try {
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      const index = await get(`${server.url}/`)
      expect(index.status).toBe(200)
      expect(index.type).toBe('text/html; charset=utf-8')
      expect(index.cache).toBe('no-store')
      expect(index.body.toString()).toBe(FILES[0]![1])
      const js = await get(`${server.url}/assets/index-abc.js`)
      expect([js.status, js.type, js.body.toString()]).toEqual([200, 'text/javascript; charset=utf-8', 'console.log(1)\n'])
      const png = await get(`${server.url}/mazes/Hallway04/assets/wall.png`)
      expect([png.status, png.type, png.body.length]).toEqual([200, 'image/png', 8])
      const head = await get(`${server.url}/mazes/Hallway04/Hallway04.json`, 'HEAD')
      expect([head.status, head.length, head.body.length]).toEqual([200, String('{"name":"Hallway04"}'.length), 0])
      expect(server.requests).toEqual({ served: 4, not_found: 0, refused: 0 })

      for (const missing of ['/nothing.js', '/assets/', '/..%2fpackage.json', '/assets%5c..%5cindex.html', '/C:/Windows/win.ini']) {
        expect((await get(`${server.url}${missing}`)).status, missing).toBe(404)
      }
      expect((await get(`${server.url}/index.html`, 'POST')).status).toBe(405)
      expect(server.requests).toEqual({ served: 4, not_found: 5, refused: 1 })
    } finally {
      await server.close()
    }
  })

  it('serves on the port asked for, so the origin (and its localStorage) is the same at every start', async () => {
    const renderer = await loadRendererDir(tree(FILES))
    const first = await serveRendererDir(renderer)
    const port = first.port
    await first.close()
    // The same port again, as rig mode asks for its fixed port at each start
    const again = await serveRendererDir(renderer, { port, anyPortIfTaken: true })
    try {
      expect([again.port, again.url, again.portTaken]).toEqual([port, `http://127.0.0.1:${port}`, null])
      expect((await get(`${again.url}/`)).status).toBe(200)
      // Taken (another three-maze running): refused, or served on a free port that says what was taken
      await expect(serveRendererDir(renderer, { port })).rejects.toMatchObject({ code: 'EADDRINUSE' })
      const other = await serveRendererDir(renderer, { port, anyPortIfTaken: true })
      try {
        expect(other.port).not.toBe(port)
        expect(other.portTaken).toEqual({ port, code: 'EADDRINUSE' })
        expect((await get(`${other.url}/`)).status).toBe(200)
      } finally {
        await other.close()
      }
    } finally {
      await again.close()
    }
  })

  it("takes rig mode's port from THREEMAZE_RIG_PORT, or the fixed default", () => {
    expect(DEFAULT_RIG_PORT).toBe(8785)
    expect(rigRendererPort({})).toBe(DEFAULT_RIG_PORT)
    expect(rigRendererPort({ THREEMAZE_RIG_PORT: '' })).toBe(DEFAULT_RIG_PORT)
    expect(rigRendererPort({ THREEMAZE_RIG_PORT: '9123' })).toBe(9123)
    expect(rigRendererPort({ THREEMAZE_RIG_PORT: '0' })).toBe(0)
    for (const bad of ['65536', '-1', '80.5', 'auto', ' 8785']) {
      expect(() => rigRendererPort({ THREEMAZE_RIG_PORT: bad }), bad).toThrow(/THREEMAZE_RIG_PORT.*not a port/)
    }
  })

  it('types the files the build holds', () => {
    expect(contentType('x.exr')).toBe('application/octet-stream')
    expect(contentType('a/B.JS')).toBe('text/javascript; charset=utf-8')
    expect(contentType('x.wasm')).toBe('application/wasm')
  })
})

describe('the same artefact on the bench and the rig', () => {
  // `npm run rig` runs `vite build` (the command line); the e2e bench builds with
  // test/e2e/lib/build-renderer.mjs. Until 2026-10-26 the bench's build compiled the Vue templates
  // with @vue/compiler-core's development build and so differed from `vite build`'s
  it('test/e2e/lib/build-renderer.mjs and `vite build` give the same dist hash', async () => {
    const out = tempDir()
    const run = (args: string[]) => {
      const r = spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8', timeout: 180_000, env: { ...process.env, NODE_ENV: '' } })
      expect(r.status, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`).toBe(0)
    }
    run([path.join(REPO_ROOT, 'test', 'e2e', 'lib', 'build-renderer.mjs'), path.join(out, 'bench'), path.join(out, 'cache-bench')])
    run([path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', path.join(out, 'rig'), '--emptyOutDir',
      '--logLevel', 'warn'])
    const bench = await loadRendererDir(path.join(out, 'bench'))
    const rig = await loadRendererDir(path.join(out, 'rig'))
    expect(bench.manifest).toBe(rig.manifest)
    expect(bench.sha256).toBe(rig.sha256)
  }, 240_000)
})
