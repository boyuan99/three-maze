// The two promises of the migrator (src/compat/v0/migrate.ts, plan item TS-10): nothing of a v0 file is
// lost without a note, and a file it cannot read gives an error note at the place instead of a guess.
// Both are checked by changing mazes at every place: the six shipped ones and one with every key.
import { describe, expect, it } from 'vitest'
import { migrateV0 } from '../../../src/compat/v0/index.ts'
import type { MigrationNote } from '../../../src/compat/v0/index.ts'
import { hasErrors, valueAt } from '../../../src/experiment/diagnostics.ts'
import { validateExperiment } from '../../../src/experiment/index.ts'
import { readMaze } from '../v0Reference/harness.ts'
import { mazes, notesAt, placesOf, random, withObject } from './helpers.ts'

const migrate = (config: unknown) => migrateV0(config, { units: 'cm' })

const isBlock = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every place in a JSON value with its pointer, the blocks and lists as well as what is in them. */
function* placesIn(value: unknown, at = ''): Generator<{ at: string, value: unknown }> {
  if (typeof value !== 'object' || value === null) return
  for (const [key, inner] of Object.entries(value)) {
    yield { at: `${at}/${key}`, value: inner }
    yield* placesIn(inner, `${at}/${key}`)
  }
}

/** A copy of a JSON value with another value at a place, or with none there (undefined). */
function changed<T>(root: T, at: string, value: unknown): T {
  const copy = structuredClone(root)
  const keys = at.split('/').slice(1)
  const last = keys.pop()!
  const parent = keys.reduce((inner: any, key) => inner[key], copy)
  if (value === undefined) delete parent[last]
  else parent[last] = value
  return copy
}

/** A maze with every key that v0.3's scenes read, and some that none of them did. */
const EVERY_KEY = {
  name: 'Every key', description: 'All of them', basePath: 'mazes/x/', author: 'someone',
  camera: { position: { x: 1, y: 2, z: 3 }, fov: 60, near: 0.5, far: 500, target: { x: 0, y: 0, z: 0 } },
  renderer: { shadows: true, antialias: false },
  skybox: 'assets/sky.exr',
  fog: { enabled: true, type: 'linear', color: 0xff, near: 5, far: 60, density: 0.02 },
  lights: [
    {
      type: 'point', color: 0xff00, intensity: 2, position: { x: 1, y: 2, z: 3 }, distance: 20, decay: 1,
      castShadow: true, angle: 1
    },
    { type: 'directional', position: { x: 4, y: 5, z: 6 }, castShadow: true }
  ],
  objects: [
    {
      name: 'a wall', geometry: { type: 'box', width: 2, height: 3, depth: 40, radius: 1 },
      position: { x: 1, y: 2, z: 3, w: 4 }, rotation: { x: 0, y: 0.5, z: 0 }, scale: { x: 2, y: 2, z: 2 },
      material: {
        color: 0xff0000, metalness: 0.25, roughness: 0.5, map: 'assets/a.jpg', repeat: { x: 4, y: 2 }, texture: 'x'
      },
      castShadow: true, receiveShadow: false, visible: false,
      physics: {
        enabled: true, type: 'kinematic', shape: 'sphere', friction: 1, restitution: 1, mass: 2, colliderScale: 2,
        gravity: 3
      }
    },
    {
      name: 'a cone', geometry: { type: 'cylinder', radiusTop: 1, radiusBottom: 2, height: 3 },
      physics: { enabled: true, type: 'dynamic' }
    },
    { geometry: { type: 'sphere', radius: 1, segments: 8 }, material: { repeat: { x: 2, y: 2 } } }
  ],
  player: { position: { x: 1, y: 0, z: 0 }, radius: 1 },
  controls: { speed: 5 }
}

/** The blocks of EVERY_KEY and of the shipped mazes that are left out as a whole. */
const LEFT_OUT = /^\/(renderer|player|controls|camera\/target|objects\/0\/scale|objects\/2\/material\/repeat)/

const everyMaze: Array<{ name: string, config: unknown }> = [
  ...mazes.map(maze => ({ name: maze.name, config: readMaze(maze) })),
  { name: 'a maze with every key', config: EVERY_KEY }
]

describe.each(everyMaze)('$name: nothing is lost silently', ({ config }) => {
  const { file, notes } = migrate(config)

  /** Whether a note is about a place, or says that the block it is in is left out as a whole. */
  const covered = (list: readonly MigrationNote[], at: string) => list.some(note => placesOf(note).some(place =>
    at === place || (place !== '' && at.startsWith(`${place}/`) && /left out/i.test(note.message))))

  it('every value either makes a difference to the experiment file or has a note', () => {
    const lost: string[] = []
    for (const { at, value } of placesIn(config)) {
      if (typeof value === 'object' && value !== null) continue
      const other = typeof value === 'number' ? value + 0.37 : typeof value === 'boolean' ? !value : `${value}x`
      const after = migrate(changed(config, at, other))
      const same = JSON.stringify(after.file) === JSON.stringify(file)
      if (same && !covered(notes, at) && !covered(after.notes, at)) lost.push(at)
    }
    expect(lost).toEqual([])
  })

  it('a key that nobody knows is a warning, wherever it stands', () => {
    const blocks = ['', ...[...placesIn(config)].filter(({ value }) => isBlock(value)).map(({ at }) => at)]
    expect(blocks.length).toBeGreaterThan(8)
    for (const at of blocks) {
      const { notes: after } = migrate(changed(config, `${at}/zzz`, 1))
      if (LEFT_OUT.test(at)) expect(covered(after, `${at}/zzz`), at).toBe(true)
      else {
        expect(notesAt(after, `${at}/zzz`), at)
          .toEqual(["warning: Unknown key 'zzz', left out: v0.3 did not read it either."])
      }
    }
  })

  it('every note points into the v0 file, the worst first, and the file it comes with is valid', () => {
    for (const note of notes) for (const at of placesOf(note)) expect(valueAt(config, at), at).not.toBeUndefined()
    const order = notes.map(({ severity }) => ['error', 'warning', 'info'].indexOf(severity))
    expect(order).toEqual([...order].sort())
    expect(validateExperiment(file).filter(d => d.severity === 'error')).toEqual([])
  })

  it('leaves the maze as it is', () => {
    const before = structuredClone(config)
    migrateV0(config, { units: 'mm' })
    expect(config).toEqual(before)
  })
})

describe('a file that is no v0 maze', () => {
  const good = withObject({})
  const [thing] = good.objects
  const lights = [{ type: 'point', intensity: 'bright' }]
  it.each([
    { what: 'nothing', config: null, at: '' },
    { what: 'a text', config: 'maze', at: '' },
    { what: 'a number', config: 5, at: '' },
    { what: 'a list', config: [], at: '' },
    { what: 'an empty object', config: {}, at: '' },
    { what: 'objects that are no list', config: { name: 'x', objects: {} }, at: '/objects' },
    { what: 'an experiment file', config: { format: 'three-maze-experiment', objects: [] }, at: '/format' },
    { what: 'an entry of the stored scenes', config: { id: 'serial_custom_1', config: good }, at: '' },
    { what: 'an object that is none', config: { name: 'x', objects: [null] }, at: '/objects/0' },
    { what: 'an object without a geometry', config: { ...good, objects: [thing, { name: 'y' }] }, at: '/objects/1' },
    {
      what: 'a word for a length', config: withObject({ geometry: { type: 'box', width: 'wide' } }),
      at: '/objects/0/geometry/width'
    },
    { what: 'a length as text', config: withObject({ position: { x: '5' } }), at: '/objects/0/position/x' },
    { what: 'a list for an angle', config: withObject({ rotation: { y: [1] } }), at: '/objects/0/rotation/y' },
    {
      what: 'a truth value for a number', config: withObject({ material: { roughness: true } }),
      at: '/objects/0/material/roughness'
    },
    { what: 'lights that are no list', config: { ...good, lights: { type: 'ambient' } }, at: '/lights' },
    { what: 'a light that is none', config: { ...good, lights: [5] }, at: '/lights/0' },
    { what: 'a word for a brightness', config: { ...good, lights }, at: '/lights/0/intensity' }
  ])('$what: an error at the place, and no file', ({ config, at }) => {
    const { file, notes } = migrate(config)
    expect(file).toBeNull()
    expect(notes.filter(note => note.severity === 'error').map(note => note.pointer)).toEqual([at])
    expect(notes[0]!.severity).toBe('error')
  })

  it('all errors are listed at once', () => {
    const objects = [null, { geometry: { type: 'box', width: 'x', height: 'y' } }]
    const { notes } = migrate({ name: 'x', lights: 5, objects })
    expect(notes.filter(note => note.severity === 'error').map(note => note.pointer))
      .toEqual(['/lights', '/objects/0', '/objects/1/geometry/width', '/objects/1/geometry/height'])
  })

  it('an unknown unit is an error of the caller', () => {
    for (const units of [undefined, 'inch', 'CM', 'toString']) {
      expect(() => migrateV0(good, { units: units as 'cm' })).toThrow('migrateV0: units must be cm, mm, m')
    }
  })

  it('whatever else is in it, the answer is a valid file or an error note, never a crash', () => {
    const next = random(7)
    const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!
    const junk = [
      0, 1, -1, 2.5, 1e-9, 1e9, 1.5708, 255, 0xffffff, -0, true, false, null, [], [1, 2, 3], {},
      '', 'x', 'red', '../x.png', 'assets/a.jpg', '左', 'box', 'sphere', 'cylinder', 'point', 'directional', 'dynamic',
      { x: 1, y: 2, z: 3 }, { x: 0, y: 0 }, { x: -2, y: 3 }
    ]
    const outcomes = { files: 0, errors: 0 }
    for (let n = 0; n < 4000; n++) {
      const { config } = pick(everyMaze)
      const places = [...placesIn(config)]
      let broken = config
      for (let k = 0; k < 1 + 3 * next(); k++) {
        const { at } = pick(places)
        if (valueAt(broken, at) !== undefined) broken = changed(broken, at, next() < 0.2 ? undefined : pick(junk))
      }
      const { file, notes } = migrateV0(broken, { units: pick(['cm', 'mm', 'm'] as const) })
      expect(file === null).toBe(notes.some(note => note.severity === 'error'))
      outcomes[file ? 'files' : 'errors']++
      const found = file ? validateExperiment(file) : []
      if (hasErrors(found)) throw new Error(`${JSON.stringify(found)}\n${JSON.stringify(broken)}`)
    }
    expect(outcomes.files).toBeGreaterThan(1500)
    expect(outcomes.errors).toBeGreaterThan(300)
  })
})
