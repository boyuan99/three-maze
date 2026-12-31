// What the lists at rest show and in which order (src/control/rest/list.ts): the experiments with what is wrong, the folded groups at the end, what
// has run and when, and the sessions with what went wrong in them.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Entry, Maze } from '../../../src/console/entries.ts'
import type { SessionRecord } from '../../../src/console/records.ts'
import { animalOf, arrange, beginsDown, floorInWords, isPython, lastRunOf, linesOf, markOf, NEW_VERSIONS, newVersionOf, otherMazeOf, rehearsedOf, sessionsFound, withMark } from '../../../src/control/rest/list.ts'
import type { By, Line } from '../../../src/control/rest/list.ts'

const NOW = new Date(2026, 11, 24, 21, 30).getTime(), DAY = 86_400_000
const maze = (name: string, more: object = {}) => ({ id: name, name, about: `About ${name}`, isImported: false, path: '', config: {}, hash: name, problem: '', floor: '40 \u00d7 200 cm', problems: [], ...more }) as Maze
const ran = (daysAgo: number, trials = 10, animal: string | null = null) => ({ startedAt: NOW - daysAgo * DAY, trials, animal }) as SessionRecord
/** An experiment of v1 */
const design = (name: string, worlds: string[], more: Partial<Entry> = {}) => entry(name, { file: `${name}.experiment.json`, maze: null, design: { worlds } as Entry['design'], ...more })
const entry = (name: string, more: Partial<Entry> = {}): Entry =>
  ({ id: name, name, file: `${name}_experiment.py`, about: `What ${name} does`, maze: maze('S'), design: null, isPair: false, problem: '', problems: [], errors: 0, lastRun: null, lastRehearsal: null, changedSince: '', ...more })
const lines = (entries: Entry[], mazes: Maze[] = [], examples: Array<{ id: string, name: string, description: string }> = []) => linesOf(entries, mazes, examples, ({ problem }) => problem)
const shown = (all: Line[], { query = '', by = 'name' as By, down = false, open = [] as Array<'maze' | 'example'> } = {}) => arrange(all, { query, sort: { by, down }, open })
const names = (all: readonly Line[]) => all.map(({ name }) => name)

describe('a line', () => {
  it('says first why it cannot run, then that its maze is not as its file has it, then its problems, and else what it does', () => {
    const outdated = maze('T', { isOutdated: true })
    expect(lines([
      entry('a', { problem: 'There is no maze X. Import it, or put it into its folder.', errors: 2, maze: outdated }), entry('b', { errors: 2, maze: outdated }), entry('c', { errors: 2 }), entry('d', { errors: 1 }), entry('e'), entry('f', { maze: null, problem: 'It names no maze' })
    ]).map(({ words, tone, place }) => [words, tone, place])).toEqual([
      ['There is no maze X', 'bad', 'T'], ['the file of its maze has changed', 'warned', 'T'], ['2 problems in S', 'warned', 'S'], ['1 problem in S', 'warned', 'S'], ['What e does', '', 'S'], ['It names no maze', 'bad', 'none']
    ])
    // Of the advice behind it nothing, and of what stands there alone no full stop
    expect(lines(['It cannot be read.', 'Image no. 3 is not there. Import it again.'].map(problem => entry('a', { problem }))).map(({ words }) => words)).toEqual(['It cannot be read', 'Image no. 3 is not there'])
  })

  it('of an experiment of v1 has its world, or how many it has, and what the checker says of its file', () => {
    expect(lines([design('a', ['room']), design('b', ['grey', 'red', 'blue']), design('c', [], { problem: 'Its file is not there: D:\\c.experiment.json' }), design('d', ['room'], { problem: '/worlds/a: there is no floor. Add one.' })])
      .map(({ kind, place, words, tone, maze }) => [kind, place, words, tone, maze])).toEqual([
      ['experiment', 'room', 'What a does', '', null], ['experiment', '3 worlds', 'What b does', '', null], ['experiment', 'none', 'Its file is not there: D:\\c.experiment.json', 'bad', null], ['experiment', 'room', '/worlds/a: there is no floor', 'bad', null]
    ])
  })

  it('has when the experiment was rehearsed, also one of v1, and says it if it has changed since', () => {
    const rehearsed = (more: Partial<Entry>) => lines([entry('a', more), design('b', ['room'], more)]).map((line) => { const { text, isWord, isWarned } = rehearsedOf(line, NOW); return [text, isWord, isWarned] })
    const both = (figure: unknown[]) => [figure, figure]
    expect(rehearsed({})).toEqual(both(['not yet', true, undefined]))
    expect(rehearsed({ lastRehearsal: ran(0) })).toEqual(both(['24 Dec', undefined, undefined]))
    expect(rehearsed({ lastRehearsal: ran(2), changedSince: 'The experiment has changed' })).toEqual(both(['changed since', true, true]))
    expect(rehearsedOf(lines([entry('a', { maze: null })])[0]!, NOW)).toEqual({ text: '' }) // that cannot be rehearsed
  })

  it('of a maze has its size in one piece, and what is wrong with its file', () => {
    expect(lines([], [maze('Z'), maze('Y', { problem: 'It cannot be read' }), maze('X', { isOutdated: true, floor: '' })], [{ id: 'scene1', name: 'Physics', description: 'Old' }]).map(({ kind, id, place, words, tone }) => [kind, id, place, words, tone])).toEqual([
      ['maze', 'Z', '40\u202f\u00d7\u202f200 cm', 'About Z', ''], ['maze', 'Y', '40\u202f\u00d7\u202f200 cm', 'It cannot be read', 'bad'], ['maze', 'X', '', 'its file has changed since the import', 'warned'], ['example', 'scene1', 'in code', 'Old', '']
    ])
    expect(floorInWords({ floor: '' })).toBe('')
  })
})

describe('the order', () => {
  const all = lines([
    entry('run2', { lastRun: ran(3, 50), maze: maze('A') }), entry('run10', { lastRun: ran(1, 90), lastRehearsal: ran(9), maze: maze('B') }), entry('never', { maze: null, about: 'A first one' }), entry('broken', { problem: 'Broken', lastRehearsal: ran(2) }), entry('odd', { errors: 1 })
  ])

  it('is that of the column, with what has run from the newest down at first', () => {
    const by = (by: By, down = beginsDown(by)) => names(shown(all, { by, down }).experiments)
    expect(by('name')).toEqual(['broken', 'never', 'odd', 'run2', 'run10'])
    expect(by('name', true)).toEqual(['run10', 'run2', 'odd', 'never', 'broken'])
    expect(by('last')).toEqual(['run10', 'run2', 'never', 'broken', 'odd'])
    expect(by('trials')).toEqual(['run10', 'run2', 'never', 'broken', 'odd'])
    expect(by('rehearsed')).toEqual(['broken', 'run10', 'run2', 'never', 'odd'])
    // Without a maze: at the end. What is wrong: at the top
    expect(by('maze')).toEqual(['run2', 'run10', 'broken', 'odd', 'never'])
    expect(by('about').slice(0, 3)).toEqual(['broken', 'odd', 'never'])
  })

  it('has those of v1 among the others, by their worlds and by the animals of their last sessions', () => {
    const both = lines([entry('old', { maze: maze('M') }), entry('lost', { maze: null }), design('rooms', ['a', 'b'], { lastRun: ran(1, 5, 'm12') }), design('track', ['Track'], { lastRun: ran(2, 5, 'm2') }), design('tried', ['z'], { lastRun: ran(3) })])
    const by = (by: By, down = beginsDown(by)) => names(shown(both, { by, down }).experiments)
    expect([by('maze'), by('animal'), by('last')]).toEqual([['rooms', 'old', 'track', 'tried', 'lost'], ['track', 'rooms', 'old', 'lost', 'tried'], ['rooms', 'track', 'tried', 'old', 'lost']])
    expect(both.map(animalOf)).toEqual(['', '', 'm12', 'm2', ''])
  })

  it('has the new version of an experiment behind the old one, by their names and as long as neither has run', () => {
    const shipped = { isShipped: true, worlds: ['hallway'] } as Entry['design'], of = (name: string, more: Partial<Entry> = {}) => design(name, [], { id: `new ${name}`, design: shipped, ...more })
    const make = (more: Partial<Entry> = {}, newer: Partial<Entry> = {}) => lines([
      entry('hallway04', more), entry('l_corridor'), entry('hallway01'), entry('hallway01', { id: 'pair', isPair: true }), of('hallway01'), of('Arena'), of('l-corridor', { name: 'l_corridor' }), of('hallway04', newer)
    ])
    const by = (all: Line[], by: By, down = beginsDown(by), query = '') => shown(all, { by, down, query }).experiments.map(({ id }) => id).join(), all = make()
    expect(by(all, 'name')).toBe('new Arena,hallway01,new hallway01,pair,hallway04,new hallway04,l_corridor,new l-corridor')
    expect(by(all, 'name', true)).toBe('l_corridor,new l-corridor,hallway04,new hallway04,hallway01,new hallway01,pair,new Arena')
    expect(by(all, 'last')).toBe('hallway04,new hallway04,l_corridor,new l-corridor,hallway01,new hallway01,pair,new Arena')
    // What has run stands by the time of that
    expect(by(make({ lastRun: ran(1) }), 'last')).toMatch(/^hallway04,l_corridor,.*,new hallway04$/)
    expect(by(make({}, { lastRun: ran(1) }), 'last')).toMatch(/^new hallway04,hallway04,/)
    // A search can find one alone, and the other columns have an order of their own
    expect(by(all, 'name', false, 'l-corr')).toBe('new l-corridor')
    expect(by(all, 'about').split(',')).toHaveLength(8)
  })

  it('leaves the mazes and the examples at the end, by their names where the list goes by what has run', () => {
    const more = [...all, ...lines([], [maze('Z10'), maze('Z2')], [{ id: 'e', name: 'Physics', description: '' }])]
    const { groups, visible } = shown(more, { by: 'last', down: true, open: ['maze'] })
    expect(groups.map(({ label, isOpen, lines: its }) => [label, isOpen, names(its)])).toEqual([['Mazes without an experiment', true, ['Z2', 'Z10']], ['Examples', false, ['Physics']]])
    expect(names(visible).slice(-3)).toEqual(['odd', 'Z2', 'Z10'])
    expect(shown(more, { by: 'name', down: true, open: ['maze'] }).groups[0]!.lines.map(({ name }) => name)).toEqual(['Z10', 'Z2'])
    expect(shown(all).groups).toEqual([])
  })
})

it('a search looks for each word in the name, the maze and the words, and opens the groups in which it finds something', () => {
  const all = lines([entry('hallway04', { maze: maze('Hallway04') }), entry('arena_forage', { maze: maze('SquareArena'), about: 'Water at random places' }), entry('gone', { problem: 'Broken' })], [maze('SquareArena2')], [{ id: 'e', name: 'Physics', description: '' }])
  const found = (query: string) => shown(all, { query }).visible.map(({ name }) => name)
  expect(found('arena')).toEqual(['arena_forage', 'SquareArena2'])
  expect(found('  WATER arena ')).toEqual(['arena_forage'])
  expect(found('squarearena')).toEqual(['arena_forage', 'SquareArena2'])
  expect(found('broken')).toEqual(['gone'])
  expect([found('nothing'), shown(all, { query: 'nothing' }).groups]).toEqual([[], []])
  // Of v1 also each of its worlds, and the animal that ran last in it
  const rooms = lines([design('rooms', ['grey', 'dusk'], { lastRun: ran(1, 5, 'm12') }), design('other', ['grey'])])
  expect([['dusk'], ['M12 grey']].map(([query]) => names(shown(rooms, { query: query! }).experiments))).toEqual([['rooms'], ['rooms']])
  expect(found(' ')).toEqual(['arena_forage', 'gone', 'hallway04'])
})

it('the figures of a line are dates, or words that say that there is none', () => {
  const [plain, changed, unsure, none, without, unused] = lines([
    entry('a', { lastRun: ran(1), lastRehearsal: ran(2) }), entry('b', { lastRehearsal: ran(2), changedSince: 'The maze has changed' }), entry('c', { lastRehearsal: ran(2), changedSince: 'Nobody knows whether the experiment or the maze has changed' }), entry('d'), entry('e', { maze: null })
  ], [maze('Z')])
  expect([plain, changed, unsure, none, without, unused].map(line => rehearsedOf(line!, NOW))).toEqual([
    { text: '22 Dec' }, { text: 'changed since', isWord: true, isWarned: true }, { text: 'perhaps changed', isWord: true, isWarned: true }, { text: 'not yet', isWord: true }, { text: '' }, { text: '' }
  ])
  expect([plain, none, unused].map(line => lastRunOf(line!, NOW))).toEqual([{ text: 'yesterday 21:30' }, { text: 'never', isWord: true }, { text: '' }])
})

describe('a past session', () => {
  const record = (more: Partial<SessionRecord> = {}) => ({ sessionId: 's', experiment: 'a_experiment.py', entry: 'serial_custom_experiment_a_experiment.py', maze: 'S', isRehearsal: false, sawEnd: true, endedBy: 'operator', mark: null, ...more }) as SessionRecord

  it('that nobody has ended does not look like one that somebody has', () => {
    expect([record(), record({ endedBy: 'window' }), record({ endedBy: null }), record({ sawEnd: false }), record({ endedBy: undefined })].map(markOf)).toEqual([
      null, { tone: 'bad', text: 'ended by itself' }, { tone: 'bad', text: 'backend lost' }, { tone: 'warned', text: 'end not seen' }, null
    ])
    // The backend has no part in one of v1
    expect([null, 'task', 'program', 'window'].map(endedBy => markOf(record({ experiment: 'rooms.experiment.json', endedBy: endedBy as SessionRecord['endedBy'] })))).toEqual([{ tone: 'bad', text: 'ended by itself' }, null, null, { tone: 'bad', text: 'ended by itself' }])
    // Who has seen it knows better
    expect(markOf(record({ endedBy: 'window', mark: { tone: 'warned', text: 'stimulus 6 % too slow' } }))).toEqual({ tone: 'warned', text: 'stimulus 6 % too slow' })
    // Its results say the same: of a lost backend by the mark, and of the others with words of its own
    expect([record({ endedBy: null }), record({ endedBy: 'window' }), record({ sawEnd: false, endedBy: null }), record()].map(one => withMark(one).mark)).toEqual([{ tone: 'bad', text: 'backend lost' }, null, null, null])
  })

  it('names the maze of a pair, and is found by it, by its experiment and by what went wrong', () => {
    const all = [record(), record({ sessionId: 'pair', entry: 'serial_custom_1766500000000', maze: 'T' }), record({ sessionId: 'lost', endedBy: 'window' }), record({ sessionId: 'try', isRehearsal: true }), record({ sessionId: 'old', entry: '' })]
    expect(all.map(otherMazeOf)).toEqual(['', 'T', '', '', ''])
    const nameOf = ({ experiment }: { experiment: string }) => experiment.replace('_experiment.py', '')
    const found = (query: string) => sessionsFound(all, query, nameOf).map(({ sessionId }) => sessionId)
    expect([found('t itself'), found('in'), found('rehearsal a'), found('')]).toEqual([['lost'], [], ['try'], all.map(({ sessionId }) => sessionId)])
    expect(sessionsFound(all, 'T', nameOf).map(({ sessionId }) => sessionId)).toContain('pair')
    expect(sessionsFound([...all, record({ sessionId: 'mouse', animal: 'M/0417' })], 'm/04', nameOf).map(({ sessionId }) => sessionId)).toEqual(['mouse'])
    // And by what somebody has said of it since: by both names of its animal, and by the words of a note
    const said = [...all, record({ sessionId: 'said', animal: 'M0417', animalAtStart: 'M0471', note: 'Spout dry on the left' })]
    for (const query of ['m0417', 'm0471', 'left spout', 'M0417 dry a']) expect(sessionsFound(said, query, nameOf).map(({ sessionId }) => sessionId), query).toEqual(['said'])
  })

  it('of v0.3 has a mark, since the name of an experiment of v1 can be nearly the same', () => {
    expect(['a_experiment.py', 'A.PY', 'a.experiment.json', 'rooms'].map(experiment => isPython(record({ experiment })))).toEqual([true, true, false, false])
  })
})

describe('the new version of an experiment of v0.3', () => {
  const ROOT = path.resolve(import.meta.dirname, '..', '..', '..'), shipped = (file: string) => entry(file, { file, design: { isShipped: true } as Entry['design'] })

  it('is there for each that comes with the program', () => {
    const files = fs.readdirSync(path.join(ROOT, 'experiments')).filter(file => file.endsWith('_experiment.py'))
    expect(Object.keys(NEW_VERSIONS).sort()).toEqual(files.sort())
    for (const file of Object.values(NEW_VERSIONS)) {
      const { meta } = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'experiments', file.replace('.experiment.json', ''), file), 'utf8'))
      expect(meta.title).toMatch(/hallway|corridor/i)
    }
  })

  it('is the one that comes with the program too, and not of an experiment in another maze', () => {
    const old = entry('hallway01'), its = shipped('hallway01.experiment.json'), own = design('hallway01', ['a'])
    expect([newVersionOf(old, [old, own, its]), newVersionOf(old, [old, own]), newVersionOf(null, [its])]).toEqual([its, null, null])
    expect([entry('hallway01', { isPair: true }), its, entry('hallway01', { file: 'hallway01_long_experiment.py' })].map(one => newVersionOf(one, [old, its]))).toEqual([null, null, null])
  })
})
