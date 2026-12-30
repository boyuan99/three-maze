// The generators' parameters (src/designer/generators/parameters.ts) and what the package offers as a
// whole (index.ts): declarations a form can be built from, and values from anywhere made usable.
import { describe, expect, it } from 'vitest'
import { formatExperiment, readExperiment } from '../../../../src/experiment/index.ts'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import {
  checkParameters, defaultValues, experimentOf, generateExperiment, generatedAssets, generatedWorld,
  generatorById, GENERATORS, isVisible, patternOfFile,
} from '../../../../src/designer/generators/index.ts'
import type { ParameterValues, Segment } from '../../../../src/designer/generators/index.ts'
import { idFrom, uniqueIds } from '../../../../src/designer/generators/ids.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { decodePng } from './pngReader.ts'

const ids = GENERATORS.map(g => g.id)
const compiled = (id: string, values: ParameterValues) =>
  compileExperiment(generateExperiment(id, values), { rapierVersion: '0.14.0' })

describe('what a form needs', () => {
  it.each(GENERATORS.map(g => [g.id, g] as const))('%s declares it', (_, generator) => {
    expect(generator.title).toMatch(/^[A-Z][A-Za-z -]+$/)
    expect(generator.summary).toMatch(/^[A-Z].*\.$/)
    const keys = generator.parameters.map(p => p.key)
    expect(new Set(keys).size).toBe(keys.length)
    const sections = generator.parameters.map(p => p.section)
    const headings = sections.filter((s, i) => s !== sections[i - 1])
    expect(headings, 'every section comes once').toEqual([...new Set(sections)])
    for (const p of generator.parameters) {
      expect(p.label, p.key).toMatch(/^[A-Z]/)
      expect(p.label.length, p.label).toBeLessThan(26)
      expect(p.help, p.key).toMatch(/^[A-Z].*\.$/)
      if (p.type === 'length' || p.type === 'angle' || p.type === 'integer') {
        expect(p.min <= p.default && p.default <= p.max && p.step > 0, p.key).toBe(true)
      }
      if (p.type === 'choice') expect(p.options.map(o => o.value)).toContain(p.default)
      // A condition names a parameter that comes before, with values it can have
      for (const { key, is } of p.visibleWhen ?? []) {
        const other = generator.parameters.slice(0, keys.indexOf(p.key)).find(q => q.key === key)
        const possible = other?.type === 'choice' ? other.options.map(o => o.value)
          : other?.type === 'toggle' ? [true, false] : []
        expect(possible, `${p.key} depends on ${key}`).toEqual(expect.arrayContaining([...is]))
      }
    }
  })

  it('has every generator under one id, and says which there are when asked for another', () => {
    expect(new Set(ids).size).toBe(ids.length)
    const kinds = (kind: string) => GENERATORS.filter(g => g.kind === kind).map(g => g.id)
    expect(kinds('maze')).toEqual([
      'linearTrack', 'tMaze', 'yMaze', 'plusMaze', 'radialArm', 'openField', 'figureEight', 'serpentine',
      'sTrack', 'gridMaze', 'room',
    ])
    expect(kinds('part')).toEqual(['corridor', 'doorway', 'pillars', 'steps', 'cuePanels'])
    expect(ids).toEqual([...kinds('maze'), ...kinds('part')])
    expect(() => generatorById('labyrinth')).toThrow(/no generator 'labyrinth' \(there are linearTrack/)
  })

  it('shows a parameter only while its conditions hold', () => {
    const track = generatorById('linearTrack')
    const shown = (values: ParameterValues) => track.parameters
      .filter(p => isVisible(p, { ...defaultValues(track), ...values })).map(p => p.key)
    expect(shown({})).toEqual(track.parameters.map(p => p.key))
    expect(shown({ task: false })).not.toContain('interval')
    expect(shown({ rewards: 'none' }).slice(-1)).toEqual(['rewards'])
  })
})

describe('checkParameters', () => {
  it.each(ids)('leaves the defaults of %s as they are', (id) => {
    const generator = generatorById(id), values = defaultValues(generator)
    expect(checkParameters(generator, values)).toEqual({ values, messages: [] })
    expect(checkParameters(generator, {})).toEqual({ values, messages: [] })
    expect(generator.build()).toEqual(generator.build(values))
  })

  it('takes the nearest limit, the default for nonsense, and says so for the field', () => {
    const { values, messages } = checkParameters(generatorById('tMaze'), {
      stemLength: 1e6, armLength: 'long', width: NaN, stemLook: { kind: 'grating', period: 0 }, sky: 'pink',
      task: 'yes', rewardMs: 70.4, armlength: 3,
    })
    expect(values).toMatchObject({
      stemLength: 1000, armLength: 40, width: 10, stemLook: { period: 0.2 }, sky: 'dark',
      task: true, rewardMs: 70,
    })
    expect(values).not.toHaveProperty('armlength')
    expect(messages).toEqual([
      { key: 'stemLength', message: 'Stem length must be 15 to 1000 cm; 1000 cm is used.' },
      { key: 'armLength', message: 'Arm length must be a number; 40 cm is used.' },
      { key: 'width', message: 'Corridor width must be a number; 10 cm is used.' },
      { key: 'stemLook', message: 'Period must be 0.2 to 100; 0.2 is used.' },
      { key: 'sky', message: `Above the walls has no choice "pink"; 'dark' is used.` },
      { key: 'task', message: 'Task must be true or false; true is used.' },
      { key: 'rewardMs', message: 'Reward pulse must be a whole number; 70 is used.' },
      { key: 'armlength', message: "T-maze has no parameter 'armlength'; it is left out." },
    ])
  })

  it.each<[string, ParameterValues, ParameterValues]>([
    ['tMaze', { armLength: 12, goalLength: 30 }, { goalLength: 12 }],
    ['radialArm', { arms: 8, width: 10, hubSize: 20 }, { hubSize: 28.98 }],
    ['radialArm', { arms: 8, width: 10, hubSize: 28.98 }, {}],
    ['figureEight', { armLength: 8 }, { armLength: 13 }],
    ['gridMaze', { cellSize: 3, wallThickness: 2 }, { wallThickness: 1.5 }],
    ['serpentine', { laneLength: 15, width: 9, goalLength: 100 }, { laneLength: 18, goalLength: 9 }],
    ['sTrack', { radius: 4, laneLength: 20, goalLength: 30 }, { radius: 6, goalLength: 20 }],
    ['sTrack', { form: 'winding', ends: 10, rewards: 'both' }, { goalLength: 3 }],
    ['linearTrack', { rewards: 'both', rewardLength: 120 }, { rewardLength: 98 }],
    ['openField', { shape: 'round', size: 60, sides: 30, goalSize: 40 }, { sides: 32, goalSize: 12.4 }],
    ['pillars', { diameter: 6, spacing: 5 }, { spacing: 6.1 }],
    ['doorway', { wallLength: 12, opening: 20, offset: 6 }, { opening: 10, offset: 0 }],
  ])('makes the values of %s fit together: %j gives %j', (id, given, corrected) => {
    const { values, messages } = checkParameters(generatorById(id), given)
    expect(Object.fromEntries(messages.map(m => [m.key, values[m.key]]))).toEqual(corrected)
  })

  it('makes ids of the names of segments, each once', () => {
    const look = { kind: 'plain', color: '#808080' } as const
    const names = ['Cue zone 1', 'cueZone1', '2nd', '', 'épreuve', 'farWall', 'a', 'aLeft']
    const segments: Segment[] = names.map(name => ({ name, length: 20, look }))
    const { values, messages } = checkParameters(generatorById('linearTrack'), { segments })
    expect((values.segments as Segment[]).map(s => s.name))
      .toEqual(['CueZone1', 'cueZone12', 'nd', 'segment4', 'epreuve', 'farWall', 'a', 'aLeft'])
    expect(messages.length).toBe(5)
    // Names that clash with the walls' own are told apart in the scene, where all ids are unique
    expect(compiled('linearTrack', { segments }).diagnostics).toEqual([])
    expect(idFrom('  a-b c_1!')).toBe('aBC_1')
    // The walls and floors named after a long one have to fit into the format's limit as well
    const long = ['the stretch behind the second turn '.repeat(4), 'The stretch behind the second turn '.repeat(3)]
    expect(compiled('linearTrack', { segments: long.map(name => ({ name, length: 20, look, floor: true })) }).diagnostics).toEqual([])
    const id = uniqueIds()
    expect(['wall', 'Wall', 'wall2', 'wall'].map(id)).toEqual(['wall', 'Wall2', 'wall22', 'wall3'])
  })

  it('never lets a value break a generator, whatever a sidecar may hold', () => {
    const random = createRandom(21)
    const odd: unknown[] = [
      undefined, null, 0, -1, 1e9, NaN, Infinity, '', 'x', true, false, [], {}, [1], { kind: 'dots' },
      { rows: ['.'] }, [{ name: 'a' }], [{}], [null, 3],
    ]
    for (let i = 0; i < 400; i++) {
      const generator = GENERATORS[i % GENERATORS.length]!
      const given = Object.fromEntries(generator.parameters.map(p => [p.key, odd[random.below(odd.length)]]))
      const { values, messages } = checkParameters(generator, given)
      const again = checkParameters(generator, values)
      expect(again.values).toEqual(values)
      // Nothing is left to correct; that a maze is one cell only can still be said
      expect(again.messages.filter(m => m.key !== 'cells')).toEqual([])
      for (const m of messages) {
        expect(generator.parameters.some(p => p.key === m.key)).toBe(true)
        expect(m.message).toMatch(/^(["'#A-Z0-9]|[a-z]\w*: [A-Z]).*\.$/)
      }
      const { diagnostics } = compiled(generator.id, given as ParameterValues)
      expect(diagnostics, `${generator.id} ${JSON.stringify(given)}`).toEqual([])
    }
  })
})

describe('the experiment file', () => {
  it.each(ids)('of %s survives being written and read', (id) => {
    const file = generateExperiment(id)
    const { file: again, diagnostics } = readExperiment(formatExperiment(file))
    expect(diagnostics).toEqual([])
    expect(again).toEqual(file)
    expect(JSON.stringify(generateExperiment(id))).toBe(JSON.stringify(file))
  })

  it.each(ids)('of %s holds nothing twice, so that a change in one place changes no other', (id) => {
    const seen = new Set<object>()
    const visit = (value: unknown) => {
      if (typeof value !== 'object' || value === null) return
      expect(seen.has(value), JSON.stringify(value)).toBe(false)
      seen.add(value)
      Object.values(value).forEach(visit)
    }
    visit(generateExperiment(id))
    visit(generateExperiment(id))
  })

  it('holds the scene as its one world, which can go into another experiment as well', () => {
    const scene = generatorById('tMaze').build()
    const file = generateExperiment('tMaze')
    expect([file.version, Object.keys(file.worlds), file.initialWorld]).toEqual(['1.0', ['maze'], 'maze'])
    expect(file.worlds.maze).toEqual(generatedWorld(scene))
  })

  it('is titled after the generator, or as asked', () => {
    const { title, summary } = generatorById('yMaze')
    expect(generateExperiment('yMaze').meta).toEqual({ title, description: summary })
    expect(generateExperiment('yMaze', {}, { title: 'Pilot 3' }).meta).toEqual({ title: 'Pilot 3' })
  })

  it('has no task when the task is turned off, and no reward zones when there are none', () => {
    for (const { id, parameters } of GENERATORS) {
      const task = parameters.some(p => p.key === 'task')
      expect(generateExperiment(id).task !== undefined, id).toBe(task)
      if (task) expect(generateExperiment(id, { task: false }).task).toBeUndefined()
    }
    const plain = generateExperiment('linearTrack', { rewards: 'none' })
    expect([plain.task, plain.worlds.maze!.zones]).toEqual([undefined, undefined])
  })

  it('comes with every image it names, and a part without the ground it is shown on', () => {
    for (const { id, kind } of GENERATORS) {
      const scene = generatorById(id).build()
      const files = generatedAssets(scene)
      expect(files.map(f => f.path).sort()).toEqual(Object.values(scene.textures).map(t => t.image).sort())
      for (const { path, bytes } of files) {
        const { period } = Object.values(scene.textures).find(t => t.image === path)!
        const png = decodePng(bytes)
        expect(patternOfFile(bytes)).not.toBeNull()
        // Pixels are as wide as they are high, or nearly: no pattern is stretched
        expect(Math.abs(Math.log2((png.width / period![0]) / (png.height / period![1])))).toBeLessThan(1)
      }
      const world = experimentOf(scene, {}).worlds.maze!
      expect(scene.stage === undefined).toBe(kind === 'maze')
      if (kind === 'part') {
        expect(scene.objects.length).toBe(1)
        expect(scene.objects[0]!.type).toBe('group')
        expect(JSON.stringify([scene.objects, scene.materials])).not.toContain('stage')
        expect(world.objects.length).toBe(1 + scene.stage!.objects.length)
      }
    }
  })
})
