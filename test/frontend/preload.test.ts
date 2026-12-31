// What the pages can ask of the main process (electron/preload.cjs, window.electron): the main process
// answers every request, receives every message and sends what every listener waits for, every function is
// used or at least tested, and every function that a page uses is there.
import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const read = (dir: string, only: RegExp) => fs.readdirSync(path.join(REPO_ROOT, dir), { recursive: true, encoding: 'utf8' })
  .filter(file => only.test(file)).map(file => fs.readFileSync(path.join(REPO_ROOT, dir, file), 'utf8')).join('\n')
const PRELOAD = read('electron', /^preload\.cjs$/)
const MAIN = read('electron', /^(?!preload\.).*\.c?js$/)
const PAGES = read('src', /\.(js|ts|vue)$/)
const TESTS = read('test/frontend', /^\w+\.test\.ts$/)

/** The functions of window.electron by name, as `getDisplays` or `designer.open`, each with the channels it uses, as ['invoke', 'get-displays'] */
const functions = new Map<string, Array<[string, string]>>()
/** Those that hold functions of one window, as window.electron.designer */
const groups = new Set<string>()
{
  let used: Array<[string, string]> = []
  const note = (way: string) => (channel: string) => { used.push([way, channel]); return { then() {} } }
  const nothing = new Proxy({}, { get: () => () => {} })
  const add = (api: object, group = '') => {
    for (const [name, member] of Object.entries(api)) {
      if (typeof member !== 'function') { groups.add(name); add(member, `${name}.`); continue }
      used = []
      member(() => {})
      functions.set(group + name, used)
    }
  }
  const electron: Record<string, object> = {
    contextBridge: { exposeInMainWorld: (_: string, api: object) => add(api) },
    ipcRenderer: { invoke: note('invoke'), send: note('send'), on: note('on') }
  }
  new Function('require', 'console', PRELOAD)(() => new Proxy(electron, { get: (known, part: string) => known[part] ?? nothing }), nothing)
}

it('every channel of a function has its other end in the main process', () => {
  const otherEnd: Record<string, string> = { invoke: 'handle', send: 'on', on: 'send' }
  const open = [...functions].flatMap(([name, used]) => used
    .filter(([way, channel]) => !new RegExp(`\\b${otherEnd[way]}\\('${channel}'`).test(MAIN))
    .map(([way, channel]) => `${name}: ${way} ${channel}`))
  expect(open).toEqual([])
})

it('every function is used by a page, or tested for the pages that are to use it', () => {
  expect(functions.has('openScene')).toBe(true)
  expect([...functions.keys()].filter(name => !new RegExp(`\\.${name.split('.').at(-1)}\\b`).test(PAGES + TESTS))).toEqual([])
})

it('every function has its type (src/electron.d.ts), and the types know no other', () => {
  const [, bridge] = /interface ElectronBridge \{([^]*?)\n  \}/.exec(read('src', /^electron\.d\.ts$/))!
  const typed = [...bridge!.matchAll(/^ {4}(\w+)\(/gm)].map(([, name]) => name)
  // The scene designer has the types of its own part in src/designer/files/service.ts
  expect(typed.sort()).toEqual([...functions.keys()].filter(name => !name.includes('.')).sort())
})

it('every function that a page uses is there: with ?. nobody would hear that it is missing', () => {
  const used = [...PAGES.matchAll(/\b(?:window\.electron|electron\(\))\??\.(\w+)/g)].map(([, name]) => name)
  expect(used).toEqual(expect.arrayContaining(['getOperatorToken', 'keepSessionRecord']))
  expect(used.filter(name => !functions.has(name) && !groups.has(name))).toEqual([])
})
