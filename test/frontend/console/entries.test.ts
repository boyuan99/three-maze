// What stands in the list of experiments (src/console/entries.ts): made of the files of experiments/ and public/mazes
// and of the stores of the lists of v0.3, also as older versions wrote them, and of the records of past sessions.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { createShelf, entriesOf, keyOf } from '../../../src/console/entries.ts'
import type { Facts, Library, Shelf, StoredFile } from '../../../src/console/entries.ts'
import { problemsOf } from '../../../src/console/mazes.ts'
import type { SessionRecord } from '../../../src/console/records.ts'
import '../../../src/services/mazeText.ts' // which mazes.ts loads later: on a busy PC that lasts longer than a test may
import { maze, sha256, sign } from './sampleMazes.ts'

const at = (year: number, month: number, day: number, h: number, min: number, s = 0, ms = 0) => new Date(year, month - 1, day, h, min, s, ms).getTime()
const THIS_YEAR = new Date().getFullYear()

type Files = Array<Partial<Library['experiments'][number]> & { file: string }>
/** What the main process says of files; those of the mazes by name, as an object or as text */
const library = (experiments: Files, mazes: Record<string, object | string> = {}): Library => ({
  experiments: experiments.map(one => ({ about: '', maze: null, isFalling: false, hash: `hash of ${one.file}`, ...one })),
  mazes: Object.entries(mazes).map(([name, config]) => {
    const content = typeof config === 'string' ? config : JSON.stringify(config)
    return { name, content, basePath: `maze://${name.toLowerCase()}/`, hash: sha256(content) }
  })
})
/** The stores: scenes by id, and the experiments chosen for them */
const scene = (id: string, config: unknown, more: object = {}) => ({ [id]: { id, config, ...more } as never })
const chosen = (file: string): StoredFile => ({ name: file, filename: file, content: 'import x', type: 'python' })

let sort: ReturnType<typeof createShelf>
beforeEach(() => { sort = createShelf() })

const listed = (shelf: Shelf, records: SessionRecord[] = [], facts = new Map<string, Facts>()) => entriesOf(shelf, facts, records)
/** Entries and mazes in short: 'hallway04 in Hallway04' */
const inShort = ({ entries, mazes }: ReturnType<typeof entriesOf>) =>
  [entries.map(({ name, maze, isPair }) => `${isPair ? '+ ' : ''}${name} in ${maze?.name}`), mazes.map(({ name }) => name)]

describe('an experiment', () => {
  it('is an entry with the maze that it names', async () => {
    const files = library([
      { file: 'hallway04_experiment.py', maze: 'Hallway04', about: 'A hallway' }, { file: 'probe.py', maze: 'Hallway04' }
    ], { Hallway04: maze('Hallway Scene V4', { description: 'Two walls' }), Zigzag: maze('Zigzag') })
    const { entries, mazes } = listed(await sort(files, {}, {}))
    expect(entries).toHaveLength(2)
    expect(entries[0]).toEqual({
      id: 'serial_custom_experiment_hallway04_experiment.py', name: 'hallway04', file: 'hallway04_experiment.py', about: 'A hallway',
      design: null, isPair: false, problem: '', problems: null, errors: 0, lastRun: null, lastRehearsal: null, changedSince: '',
      maze: {
        id: 'Hallway04', name: 'Hallway04', about: 'Two walls', isImported: false, path: '', problem: '', floor: '', problems: null,
        config: { ...maze('Hallway Scene V4', { description: 'Two walls' }), _basePath: 'maze://hallway04/' }, hash: files.mazes[0]!.hash
      }
    })
    expect(inShort({ entries, mazes })).toEqual([['hallway04 in Hallway04', 'probe in Hallway04'], ['Zigzag']])
  })

  it('has its whole file as its name if another one would have the same', async () => {
    const { entries } = listed(await sort(library([{ file: 'a.py' }, { file: 'a_experiment.py' }, { file: 'b_experiment.py' }]), {}, {}))
    expect(entries.map(({ name }) => name)).toEqual(['a.py', 'a_experiment.py', 'b'])
  })

  it('says in words why it cannot run', async () => {
    const problemOf = async (experiment: object, mazes = {}) =>
      listed(await createShelf()(library([{ file: 'a.py', ...experiment }], mazes), {}, {})).entries[0]!.problem
    expect(await problemOf({ maze: null })).toBe('It names no maze. Set MAZE in its file, or pair a maze with it.')
    expect(listed(await sort(library([{ file: 'a.py' }, { file: 'b.py', maze: 'T' }]), {}, {})).entries.map(({ maze }) => maze)).toEqual([null, null])
    expect(await problemOf({ maze: 'T' })).toBe("There is no maze 'T' in public/mazes.")
    expect(await problemOf({ maze: 'T', problem: 'What the main process says' })).toBe('What the main process says')
    expect(await problemOf({ hash: '', problem: 'The file cannot be read' })).toBe('The file cannot be read')
    expect(await problemOf({ maze: 'T' }, { T: '{ "name": "T",\n "objects": [,] }' }))
      .toBe('The file of the maze T cannot be read. The file is not valid JSON. Line 2, column 14: an entry is missing before this comma.')
    expect(await problemOf({ maze: 'T' }, { T: '{ "name": "T" }' })).toBe('The file of the maze T cannot be read. This is no maze: it has no "objects".')
    expect(await problemOf({ maze: 'T' }, { T: maze('T') })).toBe('')
    // What the main process could not read, it says itself, and then nothing is known of a change
    const files = library([{ file: 'a.py', maze: 'T' }]), unread = async (content: string | null, problem: string) =>
      listed(await sort({ ...files, mazes: [{ name: 'T', content, basePath: '', hash: '', problem }] }, {}, {})).entries[0]!
    expect(await unread(null, 'Access was denied')).toMatchObject({ problem: 'Access was denied', maze: { config: null } })
    expect((await unread('{', 'An image is gone')).problem).toBe('An image is gone')
    expect((await unread('{', '')).problem).toMatch(/^The file of the maze T cannot be read\./)
    // Never without words: a page shows them, and nothing else keeps the entry from being started
    expect((await unread(null, '')).problem).toBe('The file of the maze T cannot be read.')
    expect(await problemOf({ maze: 'T', hash: '' }, { T: maze('T') })).toBe('Its file cannot be read.')
  })

  it('has the problems of its maze, but not the open edges that it wants', async () => {
    // The third is a pair, whose experiment names no maze
    const shelf = await sort(library([{ file: 'a.py', maze: 'T' }, { file: 'b.py', maze: 'T', isFalling: true }, { file: 'c.py' }], { T: maze('T') }),
      scene('serial_custom_1', maze('T'), { shipped: 'T' }), { serial_custom_1: chosen('c.py') })
    const edge = { severity: 'warning' as const, pointer: '/objects', message: 'The animal can walk off: build the experiment on FallingHallwayExperiment.' }
    const colour = { severity: 'error' as const, pointer: '/objects/1', message: 'No colour' }
    const { entries } = listed(shelf, [], new Map([[keyOf(shelf.mazes[0]!), { floor: '40 × 60 cm', problems: [edge, colour] }]]))
    expect(entries.map(({ problems, errors }) => [problems, errors])).toEqual([[[edge, colour], 1], [[colour], 1], [[edge, colour], 1]])
    for (const { maze } of entries) expect(maze).toMatchObject({ floor: '40 × 60 cm', problems: [edge, colour] })

    // In the words that the check itself has for them
    const open = { ...maze('T'), objects: maze('T').objects.slice(0, 1) }, checked = await sort(library([{ file: 'a.py', maze: 'T' }, { file: 'b.py', maze: 'T', isFalling: true }], { T: open }), {}, {})
    const facts = new Map([[keyOf(checked.mazes[0]!), { floor: '', problems: problemsOf(open, new Set(), false) }]])
    expect(listed(checked, [], facts).entries.map(({ problems }) => problems!.length)).toEqual([1, 0])
  })
})

describe('the lists of v0.3', () => {
  const T = maze('T'), OTHER = maze('T', { description: 'another' })
  const oldest = `${at(2025, 1, 5, 10, 0)}`, old = `${at(2026, 4, 9, 14, 20)}`, young = `${at(THIS_YEAR, 11, 3, 9, 5)}`

  it('give each maze once, also if it was in several of them', async () => {
    const scenes = {
      ...scene(`serial_custom_${young}`, { ...T, _basePath: 'maze://m0123456789abcdef/' }), ...scene(`gallery_custom_${old}`, { ...T, _basePath: 'mazes/T/' }),
      ...scene(`physics_custom_${old}`, T), ...scene(`custom_${oldest}`, T)
    }
    const shelf = await sort(library([]), scenes, {})
    expect(shelf.mazes).toMatchObject([{ id: `custom_${oldest}`, name: 'T', about: '', isImported: true, path: '', config: T, problem: '' }])
    expect(inShort(listed(shelf))).toEqual([[], ['T']])
    expect(shelf.scenesOf.get(`custom_${oldest}`)).toEqual([`custom_${oldest}`, `gallery_custom_${old}`, `physics_custom_${old}`, `serial_custom_${young}`])
  })

  it('give mazes that differ apart, with the time of their import', async () => {
    const scenes = {
      ...scene(`gallery_custom_${at(THIS_YEAR - 1, 4, 9, 14, 20)}`, T), ...scene(`serial_custom_${young}`, OTHER),
      ...scene('physics_custom_1', maze('T', { description: 'a third' })),
      ...scene(`serial_custom_${at(THIS_YEAR, 5, 1, 8, 0, 1)}`, maze('U')), ...scene(`serial_custom_${at(THIS_YEAR, 5, 1, 8, 0, 2, 7)}`, maze('U', { description: 'x' }))
    }
    const [, names] = inShort(listed(await sort(library([]), scenes, {})))
    expect(names).toEqual([
      'T (physics_custom_1)', `T (9 Apr ${THIS_YEAR - 1}, 14:20)`, 'U (1 May, 08:00:01.000)', 'U (1 May, 08:00:02.007)', 'T (3 Nov, 09:05)'
    ])
    // An imported one that has the name of a shipped one, which keeps it
    const files = library([], { T: maze('T', { description: 'shipped' }) })
    expect(inShort(listed(await createShelf()(files, scene(`gallery_custom_${young}`, T), {})))).toEqual([[], ['T', 'T (3 Nov, 09:05)']])
  })

  it('give the pairs that a person has made, beside the experiment in its own maze', async () => {
    const id = `serial_custom_${young}`, files = library([{ file: 'a.py', maze: 'S' }, { file: 'b.py' }], { S: maze('S') })
    const { entries, mazes } = listed(await sort(files, scene(id, T, { path: 'D:\\mazes\\T.json' }), { [id]: chosen('a.py') }))
    expect(inShort({ entries, mazes })).toEqual([['a in S', '+ a in T', 'b in undefined'], []])
    expect(entries[1]).toMatchObject({ id, name: 'a', file: 'a.py', isPair: true, problem: '', maze: { id, isImported: true, path: 'D:\\mazes\\T.json' } })
  })

  it('give a pair once that was made twice, and none for other lists or for the JavaScript files of 2025', async () => {
    const ids = ['serial_custom_100000000001', 'serial_custom_100000000002', 'serial_custom_100000000003', 'gallery_custom_100000000004']
    const scenes = Object.assign({}, ...ids.map(id => scene(id, T)))
    const files = { [ids[0]!]: { ...chosen('a.py'), name: 'a' }, [ids[1]!]: { name: 'a.py', type: 'python' }, [ids[2]!]: { name: 'a.js', content: 'x', type: 'javascript' }, [ids[3]!]: chosen('b.py'), gone: chosen('a.py') }
    const shelf = await sort(library([{ file: 'a.py' }, { file: 'b.py', maze: 'S' }], { S: maze('S') }), scenes, files)
    expect(shelf.pairs).toMatchObject([{ id: ids[0], file: 'a.py', scenes: ids.slice(0, 2) }])
    expect(inShort(listed(shelf))).toEqual([['+ a in T', 'b in S'], []]) // a.py names no maze: with a pair that is no news
  })

  it('give a copy of a shipped maze only when it differs from it', async () => {
    const pictured = maze('Hallway V4', { objects: [sign('./assets/a.png')] })
    const files = (config: object) => library([{ file: 'a.py', maze: 'Hallway04' }, { file: 'b.py', maze: 'Zigzag' }], { Hallway04: config, Zigzag: maze('Zigzag') })
    const copy = (id: string, base: string) => scene(id, { ...pictured, _basePath: base })
    const scenes = { ...copy('serial_custom_1', 'mazes/Hallway04/'), ...copy('gallery_custom_2', 'maze://hallway04/'), ...copy('gallery_custom_3', '') }
    const pairs = { serial_custom_1: chosen('a.py') }
    // The third has lost the place of its images, so it is not the same
    expect(inShort(listed(await sort(files(pictured), scenes, pairs)))).toEqual([['a in Hallway04', 'b in Zigzag'], ['Hallway V4 (gallery_custom_3)']])
    expect(inShort(listed(await sort(files(maze('Hallway V4')), scenes, pairs)))).toEqual([ // the file has been edited
      ['a in Hallway04', '+ a in Hallway V4 (serial_custom_1)', 'b in Zigzag'], ['Hallway V4 (gallery_custom_2)', 'Hallway V4 (gallery_custom_3)']
    ])
    // One that has its images in it, as after a drop: they have the same names there, and may be others
    const own = scene('serial_custom_4', { ...pictured, _basePath: { './assets/a.png': 'AAAA' } })
    expect(inShort(listed(await sort(files(pictured), own, { serial_custom_4: chosen('a.py') })))[0]).toEqual(['a in Hallway04', '+ a in Hallway V4', 'b in Zigzag'])
    // With another experiment it is an entry in any case
    expect(inShort(listed(await sort(files(pictured), scenes, { serial_custom_1: chosen('b.py') })))[0]).toContain('+ b in Hallway V4 (serial_custom_1)')
  })

  it('can be damaged: what is no maze is on the list, says so, and can be taken off', async () => {
    const scenes = { serial_custom_1: null, gallery_custom_2: { id: 'gallery_custom_2', config: { config: null, basePath: null } }, serial_custom_3: { config: { name: 'T' } }, ...scene('serial_custom_4', T) } as never
    const { mazes } = listed(await sort(library([]), scenes, { serial_custom_3: null, serial_custom_4: {} } as never))
    expect(mazes.map(({ id, name, config, problem }) => [id, name, config === null, problem])).toEqual([
      ['serial_custom_1', 'serial_custom_1', true, 'This is no maze: it has no "name" and no "objects". Import its file again.'],
      ['gallery_custom_2', 'gallery_custom_2', true, 'This is no maze: it has no "name" and no "objects". Import its file again.'],
      ['serial_custom_3', 'T (serial_custom_3)', true, 'This is no maze: it has no "objects". Import its file again.'],
      ['serial_custom_4', 'T (serial_custom_4)', false, '']
    ])
    // An experiment without a name that is text is none: the maze is still there
    for (const file of [{ filename: 7 }, { filename: ['a.py'] }, { name: {} }, {}]) {
      const { entries, mazes } = listed(await sort(library([]), scene('serial_custom_4', T), { serial_custom_4: { type: 'python', ...file } as never }))
      expect([entries, mazes.map(({ name }) => name)], JSON.stringify(file)).toEqual([[], ['T']])
    }
    // The id of an experiment in its own maze must not lead to anything else
    const files = library([{ file: 'a.py', maze: 'S' }], { S: maze('S') })
    const taken = 'serial_custom_experiment_a.py'
    expect(inShort(listed(await sort(files, scene(taken, T), { [taken]: chosen('a.py') })))).toEqual([['a in S'], []])
  })

  it('had worlds of an experiment that were moved for their list: these cannot run', async () => {
    const own = { ...T, _about: 'The fog is not drawn here.', description: 'x', _basePath: { 'image 1': 'AAAA' } } as unknown as V0SceneConfig
    const { mazes } = listed(await sort(library([]), { ...scene('gallery_custom_1', own), ...scene('serial_custom_2', { ...own, name: 'U' }) }, {}))
    expect(mazes.map(({ problem }) => problem)).toEqual([expect.stringMatching(/^It was made for a list of older versions.*Import the file of the experiment again\.$/), ''])
    expect(mazes[1]!.about).toBe('The fog is not drawn here.')
  })
})

describe('a pair', () => {
  const id = 'serial_custom_100000000001'

  it('with a shipped maze follows the file of the maze', async () => {
    const scenes = scene(id, { ...maze('S'), _basePath: 'maze://s/' }, { shipped: 'S' }), pairs = { [id]: chosen('a.py') }
    const files = (config?: object) => library([{ file: 'a.py', maze: 'T' }], { T: maze('T'), ...(config && { S: config }) })
    const mazeNow = async (config?: object) => listed(await sort(files(config), scenes, pairs)).entries[1]!
    expect((await mazeNow(maze('S', { description: 'now' }))).maze).toMatchObject({ id: 'S', name: 'S', about: 'now', isImported: false })
    expect(await mazeNow()).toMatchObject({ id, isPair: true, problem: "There is no maze 'S' in public/mazes any more.", maze: { name: 'S', config: null } })
    // It is nothing without the pair, which its experiment makes needless as soon as it names the maze
    expect(inShort(listed(await sort(files(maze('S')), scenes, {})))).toEqual([['a in T'], ['S']])
    expect(inShort(listed(await sort(library([{ file: 'a.py', maze: 'S' }], { S: maze('S') }), scenes, pairs)))).toEqual([['a in S'], []])
  })

  it('cannot run without the file of its experiment, but without the maze that this names', async () => {
    const problems = async (experiments: Files) => listed(await sort(library(experiments), scene(id, maze('T')), { [id]: chosen('a_experiment.py') })).entries.map(({ isPair, problem }) => [isPair, problem])
    expect(await problems([])).toEqual([[true, 'There is no file a_experiment.py in the folder experiments.']])
    expect(listed(await sort(library([]), scene(id, maze('T')), { [id]: chosen('a_experiment.py') })).entries[0]).toMatchObject({ name: 'a', about: '' })
    expect(await problems([{ file: 'a_experiment.py', hash: '', problem: 'The file cannot be read' }])).toEqual([[false, 'The file cannot be read'], [true, 'The file cannot be read']])
    expect(await problems([{ file: 'a_experiment.py', maze: 'Gone', problem: 'There is no maze Gone' }])).toEqual([[false, 'There is no maze Gone'], [true, '']])
  })
})

it('a maze that has not changed is the same object at the next look, and is not read again', async () => {
  const files = library([{ file: 'a.py', maze: 'S' }], { S: maze('S'), T: maze('T') }), scenes = () => structuredClone(scene('serial_custom_1', maze('U')))
  const parse = vi.spyOn(JSON, 'parse'), digest = vi.spyOn(crypto.subtle, 'digest')
  const first = await sort(files, scenes(), {})
  expect([parse.mock.calls.length, digest.mock.calls.length]).toEqual([2, 1])
  const again = await sort(structuredClone(files), scenes(), {})
  expect([parse.mock.calls.length, digest.mock.calls.length]).toEqual([2, 1])
  expect(again.mazes.map(({ config }, i) => config === first.mazes[i]!.config)).toEqual([true, true, true])
  const edited = await sort(library([], { S: maze('S', { description: 'edited' }), T: maze('T') }), scenes(), {})
  expect(edited.mazes.map(({ config }, i) => config === first.mazes[i]!.config)).toEqual([false, true, true])
  expect(keyOf(edited.mazes[0]!)).not.toBe(keyOf(first.mazes[0]!))
  vi.restoreAllMocks()
})

it('an entry has its last run and its last rehearsal, and says what has changed since', async () => {
  const files = library([{ file: 'a.py', maze: 'S', hash: 'e1' }], { S: maze('S'), Z: maze('Z') }), shelf = await sort(files, {}, {})
  const mazeHash = files.mazes[0]!.hash, entry = 'serial_custom_experiment_a.py'
  const record = (startedAt: number, more: Partial<SessionRecord> = {}) =>
    ({ sessionId: `s${startedAt}`, startedAt, entry, experiment: 'a.py', experimentHash: 'e1', mazeHash, isRehearsal: false, ...more }) as SessionRecord
  const rehearsal = record(5, { isRehearsal: true })
  const records = [record(9, { entry: 'serial_custom_1' }), record(8, { experiment: 'b.py' }), record(7), record(6), rehearsal, record(4, { isRehearsal: true, mazeHash: 'm0' })]
  const [own] = listed(shelf, records).entries
  expect([own!.lastRun?.startedAt, own!.lastRehearsal?.startedAt, own!.changedSince]).toEqual([7, 5, ''])
  const since = async (changed: Library) => listed(await createShelf()(changed, {}, {}), records).entries[0]!.changedSince
  expect(await since(library([{ file: 'a.py', maze: 'S', hash: 'e2' }], { S: maze('S') }))).toBe('The experiment has changed')
  expect(await since(library([{ file: 'a.py', maze: 'S', hash: 'e1' }], { S: maze('S', { description: 'x' }) }))).toBe('The maze has changed')
  expect(await since(library([{ file: 'a.py', maze: 'Z', hash: 'e2' }], { Z: maze('Z') }))).toBe('The experiment and the maze have changed')
  expect(listed(shelf, [record(1)]).entries[0]).toMatchObject({ lastRehearsal: null, changedSince: '' })
})
