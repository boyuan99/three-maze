// A maze of public/mazes by its name (src/render/publicMaze.ts): every maze of the folder opens, and one
// that is not there is named, also on the Vite dev server, which answers a missing file with index.html.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer as createViteServer } from 'vite'
import { createAssetLoaders, isMazeName, loadPublicMaze } from '../../../src/render/index.ts'
import { resolveAssetPath } from '../../../src/utils/resolveAssetPath.js'
import { allMazes, readMaze, REPO_ROOT } from '../v0Reference/harness.ts'

afterEach(() => { vi.unstubAllGlobals() })

const readPublic = async (url: string) => {
  const file = path.join(REPO_ROOT, 'public', decodeURIComponent(url))
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

describe('a maze by its name', () => {
  it.each(allMazes())('$name opens with the base path of its assets', async maze => {
    expect(await loadPublicMaze(maze.name, readPublic)).toEqual(readMaze(maze))
  })

  it('takes any folder name, a folder before a file of the same name, and names a maze that is not there', async () => {
    const asked: string[] = []
    const only = (found: string) => async (url: string) => { asked.push(url); return url === found ? { objects: [] } : null }
    const maze = await loadPublicMaze('Track #2 50%', only('/mazes/Track%20%232%2050%25/Track%20%232%2050%25.json'))
    expect(asked).toHaveLength(1)
    // Its textures and sky are asked for in that folder too, not up to the '#'
    const { pathname } = new URL(resolveAssetPath('assets/wall.jpg', maze._basePath), 'http://127.0.0.1')
    expect(decodeURIComponent(pathname)).toBe('/mazes/Track #2 50%/assets/wall.jpg')
    await expect(loadPublicMaze('Hallway4', only(''))).rejects
      .toThrow("there is no maze 'Hallway4' in public/mazes (neither Hallway4/Hallway4.json nor Hallway4.json)")
  })

  it('refuses a name that leads out of the folder or is an experiment file, without asking for it', async () => {
    const readJson = vi.fn()
    for (const name of ['', '.', '..', '../x', 'a/b', 'a\\b', '.git', 'Hallway04.experiment']) {
      expect([name, isMazeName(name)]).toEqual([name, false])
      await expect(loadPublicMaze(name, readJson)).rejects.toThrow(`'${name}' is not the name of a maze`)
    }
    expect(readJson).not.toHaveBeenCalled()
    expect(['Hallway04', 'T maze 2', 'linear-track_v1.2', '线性跑道'].map(isMazeName)).toEqual([true, true, true, true])
  })

  it('says which file cannot be read and why', async () => {
    const answer = (status: number, body = '') => vi.stubGlobal('fetch', async () => new Response(body, { status }))
    answer(500)
    await expect(loadPublicMaze('A')).rejects.toThrow('/mazes/A/A.json: HTTP 500')
    answer(200, '{ "objects": [], }')
    await expect(loadPublicMaze('A')).rejects.toThrow(/^\/mazes\/A\/A\.json is not valid JSON: /)
  })

  it('finds a maze on the Vite dev server, and says that a maze or a texture is missing, not that it is broken', async () => {
    const cacheDir = mkdtempSync(path.join(tmpdir(), 'three-maze-vite-'))
    const vite = await createViteServer({
      configFile: false, root: REPO_ROOT, cacheDir, logLevel: 'silent', server: { middlewareMode: true, watch: null, ws: false },
      optimizeDeps: { noDiscovery: true }
    })
    const server = createServer(vite.middlewares)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const { fetch } = globalThis
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => fetch(origin + url, init))
    try {
      expect(await (await fetch(`${origin}/mazes/Nope/Nope.json`)).text()).toContain('<!DOCTYPE html>')
      await expect(loadPublicMaze('Nope')).rejects.toThrow("there is no maze 'Nope' in public/mazes")
      expect((await loadPublicMaze('Example01'))._basePath).toBe('mazes/')
      await expect(createAssetLoaders().texture('/mazes/Hallway04/assets/nope.jpg')).rejects.toThrow('could not be loaded: HTTP 404')
    } finally {
      server.close()
      server.closeAllConnections()
      await vite.close()
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})
