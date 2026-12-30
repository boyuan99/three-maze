// What a window loads when it opens, in a real build of the renderer: every window loads the entry
// script and what it imports, so three.js and Rapier (2.6 MB) must not be in there, and the main thread
// of the v1 experiment scene never loads Rapier (its motion worker does).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseAst } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { childEnv, viteBuild } from '../e2e/lib/proc.mjs'

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-chunks-'))
const assets = path.join(out, 'dist', 'assets')
/** In three.js's WebGLRenderer: how its messages begin */
const THREE = 'THREE.WebGLRenderer: '
/** In Rapier: how its WebAssembly module begins ('\0asm'), in the base64 its package holds it in */
const RAPIER = Buffer.from('\0asm').toString('base64').slice(0, 5)

beforeAll(async () => {
  // Without Vitest's NODE_ENV, which Vite would take for this build's
  const run = await viteBuild(path.join(out, 'dist'), { env: childEnv({ NODE_ENV: '' }) })
  expect(run.code, run.stdout + run.stderr).toBe(0)
})
afterAll(() => fs.rmSync(out, { recursive: true, force: true }))

/** The script whose name begins with `name`; there must be exactly one */
function script(name: string) {
  const found = fs.readdirSync(assets).filter(file => new RegExp(`^${name}-[\\w-]{8}\\.js$`).test(file))
  expect(found, name).toHaveLength(1)
  return found[0]!
}

/** A script and every script that is loaded with it, because it is imported by a static import */
function withImports(file: string, seen = new Map<string, string>()) {
  if (seen.has(file)) return seen
  const code = fs.readFileSync(path.join(assets, file), 'utf8')
  seen.set(file, code)
  for (const node of parseAst(code).body) {
    if ('source' in node && node.source) withImports(path.basename(String(node.source.value)), seen)
  }
  return seen
}

const holding = (scripts: Map<string, string>, text: string) => [...scripts].filter(([, code]) => code.includes(text)).map(([file]) => file)

describe('the build', () => {
  const entry = () => {
    const [, file] = /<script type="module"[^>]* src="\.\/assets\/([^"]+)"/.exec(fs.readFileSync(path.join(out, 'dist', 'index.html'), 'utf8'))!
    return withImports(file!)
  }

  it('has three.js and Rapier in other scripts, the motion worker among them', () => {
    const all = new Map(fs.readdirSync(assets).filter(file => file.endsWith('.js')).map(file => [file, fs.readFileSync(path.join(assets, file), 'utf8')]))
    expect(holding(all, THREE).length).toBeGreaterThan(0)
    expect(holding(all, RAPIER).length).toBeGreaterThan(1)
    expect(holding(all, RAPIER)).toContain(script('worker'))
  })

  it('has neither in what every window loads', () => {
    expect(holding(entry(), THREE)).toEqual([])
    expect(holding(entry(), RAPIER)).toEqual([])
    expect([...entry().values()].reduce((bytes, code) => bytes + code.length, 0)).toBeLessThan(200_000)
  })

  it('has no Rapier in what the v1 experiment scene loads on its main thread', () => {
    const scene = withImports(script('ExperimentScene'), entry())
    expect(holding(scene, THREE).length).toBeGreaterThan(0)
    expect(holding(scene, RAPIER)).toEqual([])
  })
})
