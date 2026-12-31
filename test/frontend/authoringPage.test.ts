// docs/adding-scenes-and-experiments.md is all that some of its readers have, so its examples must work as
// they stand, and its table must name every key. Its Python example and its settings are held to the code by
// test/backend/test_authoring_page.py. At the end, the commands and files that other documents name.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkMaze } from '../../src/scenes/mazeCheck.ts'
import { PHASE1_ACTIONS, PHASE1_EVENT_PATTERN } from '../../src/experiment/vocabulary.generated.ts'
import { sceneConfigFromQuery } from '../../src/scenes/v1/experimentScene.ts'
import { read, REPO_ROOT, repositoryFiles } from './repositoryFiles.ts'

const page = read('docs/adding-scenes-and-experiments.md')
const [maze, experiment, ...others] = [...page.matchAll(/^```json\n([^]*?)^```$/gm)].map(([, text]) => JSON.parse(text!))

describe('the page on adding scenes and experiments', () => {
  it('has a maze and an experiment file as JSON examples', () => {
    expect([Object.keys(maze)[0], Object.keys(experiment)[0], others]).toEqual(['name', 'format', []])
  })

  it('shows the maze that ships as an example, and the check has nothing to say about it', () => {
    expect(maze).toEqual(JSON.parse(read('public/mazes/LCorridor/LCorridor.json')))
    expect(checkMaze(maze, file => existsSync(path.join(REPO_ROOT, 'public', 'mazes', 'LCorridor', file)))).toEqual([])
  })

  it('names every key that counts in a session', () => {
    const wordsOf = (row: string) => new RegExp(`^\\| ${row} \\|.*$`, 'm').exec(page)![0].match(/`[^`]*`/g)!.join().match(/\w+/g)!
    // The check answers an unknown key with those of its block
    const unknown = { zzz: 0 }
    const blocks: Array<[string, object]> = [
      ['the file', unknown], ['the file', { camera: unknown }], ['a light', { lights: [{ type: 'ambient', ...unknown }] }],
      ['an object', { objects: [unknown] }], ['`material`', { objects: [{ material: unknown }] }],
      ['`physics`', { objects: [{ physics: { enabled: false, ...unknown } }] }],
      ...['box', 'cylinder', 'sphere'].map((type): [string, object] => ['`geometry`', { objects: [{ geometry: { type, ...unknown } }] }])
    ]
    for (const [row, block] of blocks) {
      const answers = checkMaze({ name: 'x', objects: [], ...block }, () => true)
        .flatMap(({ message }) => /the keys here are (.*)\.$/.exec(message)?.[1] ?? [])
      expect(answers, row).toHaveLength(1)
      expect(wordsOf(row), row).toEqual(expect.arrayContaining(answers[0]!.split(/, | and /)))
    }
  })

  it('shows an experiment file in the words of its format, whose places and states exist', () => {
    const { objects: [{ id, size, position }], zones, spawns } = experiment.worlds[experiment.initialWorld]
    const { geometry: { width, height, depth }, position: { x, y, z } } = maze.objects.find((object: any) => object.name === id)
    expect([size, position]).toEqual([[width, height, depth], [x, y, z]])
    const { initial, states } = experiment.task.stateMachine
    const transitions = Object.values<any>(states).flatMap(({ on }) => Object.entries<any>(on))
    const steps = transitions.flatMap(([, handlers]) => handlers)
    const actions = [...Object.values<any>(states).flatMap(({ entry }) => entry), ...steps.flatMap(step => step.do ?? [])]
    const timers = actions.flatMap(({ timer }) => timer?.start ?? [])
    for (const [event] of transitions) {
      expect(event).toMatch(new RegExp(PHASE1_EVENT_PATTERN))
      const [kind, id] = event.split(':')
      expect(kind === 'timer' ? timers : Object.keys(zones)).toContain(id)
    }
    for (const state of [initial, ...steps.map(step => step.goto)]) expect(Object.keys(states)).toContain(state)
    for (const action of actions) {
      expect(PHASE1_ACTIONS).toContain(Object.keys(action)[0])
      if (action.teleport) expect(Object.keys(spawns)).toContain(action.teleport)
    }
  })

  it('shows the experiment file of a ready-made design, but for eight of its nine objects and for its looks', () => {
    const { worlds: { corridor: { objects, ...world } }, ...file } = experiment
    const ships = JSON.parse(read('public/experiments/l-corridor/l-corridor.experiment.json'))
    expect(ships).toMatchObject({ ...file, worlds: { corridor: world } })
    expect(ships.worlds.corridor.objects).toHaveLength(9)
    expect(ships.worlds.corridor.objects).toEqual(expect.arrayContaining(objects.map((object: object) => expect.objectContaining(object))))
  })
})

describe('the commands and files that the documents name', () => {
  const { name, scripts } = JSON.parse(read('package.json'))

  const documents = ['README.md', 'docs/adding-scenes-and-experiments.md', 'docs/gate-mode.md', 'docs/rig-tools.md', 'public/mazes/README.md']

  it.each([...documents, 'docs/architecture.md'])('are there: the scripts of npm in %s', file => {
    const named = [...read(file).matchAll(/\bnpm(?:\.cmd)? run ([\w:-]+)/g)].map(([, script]) => script!)
    expect(named.filter(script => !(script in scripts))).toEqual([])
  })

  // Not of docs/architecture.md, which may leave out the folder of its row: architecture.test.ts has those
  it.each(documents)('are there: the files in %s', file => {
    const programs = (read(file).match(/[\w.-]+[\\/][\w.\\/-]*\w\.(?:[mc]?js|ts|py|ps1)\b/g) ?? []).map(program => program.replaceAll('\\', '/'))
    expect(programs).not.toEqual([])
    expect(programs.filter(program => !existsSync(path.join(REPO_ROOT, program)))).toEqual([])
  })

  it('open the scene of the session that they start, where docs/rig-file-v1.md says how to watch one', () => {
    const text = read('docs/rig-file-v1.md')
    const option = (name: string) => new RegExp(`runtime\\.process .*--${name} (\\S+) .*--session-id`).exec(text)![1]
    const { session, experiment } = sceneConfigFromQuery(Object.fromEntries(new URLSearchParams(/v1\/experiment\?(\S+)/.exec(text)![1])))
    expect(text).toContain(` --session-id ${session} `)
    expect(path.basename(experiment!, '.experiment.json')).toBe(option('experiment'))
    expect(JSON.parse(read(`public/${experiment}`)).initialWorld).toBe(option('world'))
  })

  it('name npm.cmd before an option behind "--", which plain npm keeps for itself in PowerShell', () => {
    // But for the decision records, which stay as they were accepted
    const texts = repositoryFiles().filter(file => /\.(?:ts|js|mjs|cjs|vue|py|ps1|md|json|yml)$/.test(file) && !file.startsWith('docs/adr/'))
    const lost = texts.flatMap(file => (read(file).match(/\bnpm (?:run [\w:-]+|test) -- (?:[^`\n]*[ [])?--?\w.*/g) ?? []).map(command => `${file}: ${command}`))
    expect(lost).toEqual([])
  })

  it('are those of the app where the README says what it keeps', () => {
    const section = read('README.md').split('### Where the app keeps its files\n')[1]!.split('\n## ')[0]!
    const kept = [...section.matchAll(/`(\w+(?:\.json|\/))`/g)].map(([, file]) => file!.replace('/', ''))
    const stores = [...(read('electron/stores.cjs') + read('electron/records.cjs')).matchAll(/\bstore\('(\w+\.json)'/g)].map(([, file]) => file)
    const designers = [...read('electron/designer.cjs').matchAll(/\(userData, '([\w.]+)'\)/g)].map(([, file]) => file)
    expect([stores.length, designers.length]).toEqual([13, 2])
    expect(kept.sort()).toEqual([...stores, ...designers, 'sessions', 'thumbnails'].sort())
    expect(section).toContain(`%APPDATA%\\${name}\``)
  })
})
