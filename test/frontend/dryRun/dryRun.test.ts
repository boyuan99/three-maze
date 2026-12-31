// The dry run of an experiment (tools/dry-run), as somebody runs it from a folder of their own: what it says of a
// ready-made design, of a file that cannot run and of a task that does not come to an end; what can be expected of
// a run, and how it says whether that holds; and its exit codes.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { cp } from 'node:fs/promises' // cpSync of some versions of Node 22 cannot write into a folder with a Chinese name
import { tmpdir } from 'node:os'
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_RIG } from '../../../src/designer/analysis/index.ts'
import { runFacts } from '../../../src/designer/ui/walk/figures.ts'
import type { TrialMark } from '../../../src/designer/walk/session.ts'
import { createTrialRun } from '../../../src/designer/walk/trialRun.ts'
import type { TrialRunSummary } from '../../../src/designer/walk/trialRun.ts'
import type { ExperimentFile, State, Task, World } from '../../../src/experiment/types.ts'
import { dryRun } from '../../../tools/dry-run/dryRun.ts'
import { readExpectation } from '../../../tools/dry-run/expect.ts'
import { compiled, waysOf } from '../../../tools/gallery/animal.ts'
import { handClock } from '../designer/app/fakes.ts'
import { createDesk, png } from '../designer/files/desk.ts'
import { box, hall, wall } from '../designer/walk/fixture.ts'
import { REPO_ROOT } from '../repositoryFiles.ts'

const folder = mkdtempSync(path.join(tmpdir(), '小鼠 maze '))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
beforeEach(() => { vi.stubEnv('INIT_CWD', folder) })
afterEach(() => vi.unstubAllEnvs())

/** What it says, line by line, and its exit code. */
async function run(...args: string[]): Promise<{ code: number, lines: string[] }> {
  const lines: string[] = []
  return { code: await dryRun(args, line => lines.push(...line.split('\n'))), lines }
}
/** A script of package.json as npm runs it, but for npm. */
function npmRun(script: string, ...args: string[]) {
  const [, ...command] = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).scripts[script].split(' ')
  return spawnSync(process.execPath, [...command, ...args], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true })
}
/** Writes a file into the folder and gives its name. */
function saved(name: string, content: string | Uint8Array | object): string {
  const isRaw = typeof content === 'string' || content instanceof Uint8Array
  writeFileSync(path.join(folder, name), isRaw ? content : JSON.stringify(content, null, 2))
  return name
}

const REWARD = { reward: { durationMs: 50 } }
const GOAL = box([0, 5, -20], [20, 10, 8])
/** An experiment of one hall with a goal; a trial begins in the state `run`, and `on` says how it goes on. */
const having = (on: State['on'], { states = {}, ...task }: Partial<Task> & { states?: Record<string, State> } = {}, world: Partial<World> = {}) =>
  hall({ zones: { goal: GOAL }, ...world }, { ...task, stateMachine: { initial: 'run', states: { run: { entry: [{ trial: 'start' }], on }, ...states } } })
/** A reward in every trial, and back to the start. */
const paid = (more: Partial<Task> = {}, world: Partial<World> = {}): ExperimentFile =>
  having({ 'enter:goal': [{ do: [REWARD, { trial: { end: 'found' } }, { teleport: 'start' }], goto: 'run' }] }, more, world)

describe('npm run dry-run', () => {
  it('says what the window "Many trials at once" says of a ready-made design, and every time the same', async () => {
    const id = 'context-a-b-a', args = [id, '--trials', '17', '--mistakes', '20', '--pace', '62.5', '--seed', '3']
    const { status, stdout, stderr } = npmRun('dry-run', ...args)
    const file = JSON.parse(readFileSync(path.join(REPO_ROOT, 'public', 'experiments', id, `${id}.experiment.json`), 'utf8'))
    const result = await compiled(file), walker = { pace: 62.5, mistakes: 0.2, seed: 3 }
    const facts = runFacts(createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), walker, trials: 17 }).advance()!)
    expect(facts.at(-1)).toEqual(['Worlds', 'contextA 15 trials, contextB 2 trials; 1 change'])
    const said = [
      'context-a-b-a: no problems', 'The walker: 62.5 cm/s, mistakes 20 %, seed 3', 'What came of it: 17 trials',
      '  rewarded                 17   100 %', ...facts.map(([label, value]) => `  ${label.padEnd(20)}  ${value}`),
      'Where it could not get on: nowhere',
    ]
    expect({ status, stdout, stderr }).toEqual({ status: 0, stdout: `${said.join('\n')}\n`, stderr: '' })
    expect(await run(...args)).toEqual({ code: 0, lines: said })
  })

  it('takes a file from any folder, with its images', async () => {
    await cp(path.join(REPO_ROOT, 'public', 'experiments', 'linear-track'), path.join(folder, '我的 track'), { recursive: true })
    const file = path.join('我的 track', 'linear-track.experiment.json')
    const { status, stdout } = npmRun('dry-run', file, '--trials', '2')
    expect([status, ...stdout.split('\n').slice(0, 3)])
      .toEqual([0, `${file}: no problems`, 'The walker: 30 cm/s, mistakes 0 %, seed 1', 'What came of it: 2 trials'])
  })

  it('ends with 1 if an expectation does not hold, and with 2 if the command cannot be read', () => {
    const file = saved('paid.json', paid())
    const kept = npmRun('dry-run', file, '--trials', '3', '--expect', '100 % found', '--expect', '3 trials')
    expect([kept.status, ...kept.stdout.split('\n').slice(-4)])
      .toEqual([0, 'What was expected of it:', '  holds          100 % found: 100 %', '  holds          3 trials: 3 trials', ''])
    const broken = npmRun('dry-run', file, '--trials', '3', '--expect', '100 % found', '--expect', 'at least 4 trials')
    expect([broken.status, ...broken.stdout.split('\n').slice(-3)])
      .toEqual([1, '  holds          100 % found: 100 %', '  does not hold  at least 4 trials: 3 trials', ''])
    const { status, stdout, stderr } = npmRun('dry-run', file, '--expct', '3 trials')
    expect([status, stdout]).toEqual([2, ''])
    expect(stderr).toMatch(/^dry-run: Unknown option '--expct'\nusage: npm(\.cmd)? run dry-run -- <experiment file, .*\nExpectations are written like these:\n {2}"at least 80 % correct"\n/)
  })

  it('runs through a link to its folder, too: a check that said nothing would look like one that holds', () => {
    symlinkSync(path.join(REPO_ROOT, 'tools', 'dry-run'), path.join(folder, 'link'), 'junction')
    const command = ['--experimental-strip-types', path.join(folder, 'link', 'dryRun.ts'), saved('linked.json', paid())]
    const { status, stdout } = spawnSync(process.execPath, [...command, '--trials', '1', '--expect', '2 trials'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true })
    expect([status, stdout.split('\n').at(-2)]).toEqual([1, '  does not hold  2 trials: 1 trial'])
  })
})

describe('a file that cannot run', () => {
  /** The code, and what it says after the name of the file. */
  const sayings = async (name: string) => {
    const { code, lines: [first, ...lines] } = await run(name)
    return { code, first: first!.replace(`${name}: `, ''), lines }
  }

  it('is not there, or is a folder', async () => {
    const { code, lines } = await run('nowhere.json')
    expect([code, lines.length]).toEqual([1, 1])
    expect(lines[0]).toContain(`There is no file ${path.join(folder, 'nowhere.json')}, and no ready-made design nowhere.json. `
      + 'The designs are context-a-b-a, context-random, ')
    mkdirSync(path.join(folder, 'lab'))
    expect(await run('lab')).toEqual({ code: 1, lines: [`${path.join(folder, 'lab')} is a folder. The command takes the experiment file in it.`] })
  })

  it('is no text, or no JSON', async () => {
    expect(await sayings(saved('latin.json', Buffer.from('{ "caf\u00e9": 1 }', 'latin1')))).toMatchObject({
      code: 1, first: expect.stringMatching(/^latin\.json cannot be read: it is no text in UTF-8 or UTF-16\. Save it as UTF-8 .*\.$/),
    })
    expect(await sayings(saved('comma.json', '{\n  "format": "three-maze-experiment",\n}'))).toEqual({
      code: 1, first: '1 problem',
      lines: ['  error, the file', '    Line 2, column 36: there is a comma too many (a trailing comma) before the closing }; remove it.'],
    })
  })

  it('is a maze of v0.3; and the command that is given then makes an experiment of it, which has no task', async () => {
    copyFileSync(path.join(REPO_ROOT, 'public', 'mazes', 'Hallway_fog', 'Hallway_fog.json'), path.join(folder, 'fog.json'))
    const { code, first, lines } = await sayings('fog.json')
    expect([code, first, lines.length]).toEqual([1, '1 problem', 3])
    expect(lines[1]).toBe('    This is a maze of v0.3, not an experiment file; it has to be migrated first.')
    const [, script, at, ...options] = /npm(?:\.cmd)? run ([\w:]+) -- "(.*)" (--units) (cm)$/.exec(lines[2]!)!
    expect(npmRun(script!, at!, ...options).status).toBe(0)
    await cp(path.join(REPO_ROOT, 'public', 'mazes', 'Hallway_fog', 'assets'), path.join(folder, 'assets'), { recursive: true })
    const made = await run('fog.experiment.json')
    expect([made.code, made.lines.at(-1)]).toEqual([1,
      'It has no task, so there is nothing to run. The Task workspace of the scene designer has some to begin with.'])
  })

  it('lacks an image, or has one that is cut off', async () => {
    const image = 'bars.png', name = saved('image.json', paid({}, { textures: { bars: { image } }, materials: { wall: { texture: 'bars' } } }))
    const says = (why: string) => expect.arrayContaining([
      expect.stringMatching(/^ {2}error, line \d+, \/worlds\/hall\/textures\/bars\/image$/),
      `    The image bars.png cannot be read: ${why}.`, 'The images belong to the experiment: copy their folder along with the file.',
    ])
    expect(await sayings(name)).toMatchObject({ code: 1, lines: says('it is not in the folder of the experiment') })
    const { bytes } = png(9)
    saved(image, bytes.subarray(0, 60))
    expect(await sayings(name)).toMatchObject({ code: 1, lines: says('the file is cut off') })
    saved(image, bytes)
    expect(await run(name, '--trials', '1')).toMatchObject({ code: 0 })
    // What the computer refuses to read is a sentence, too
    rmSync(path.join(folder, image))
    mkdirSync(path.join(folder, image))
    expect(await sayings(name)).toMatchObject({ code: 1, lines: says('EISDIR: illegal operation on a directory, read') })
  })

  it('has problems: those of the designer\'s list, in its order and words, each with its place', async () => {
    // Of every kind: of the compiler, of the images, of the checks of a world, and one that both worlds share. The
    // designer reads the same folder as in the program (desk.ts): it takes no image from beside it, for example
    const room = hall({ objects: [wall('back', [-30, 25], [30, 25])], zones: { goal: GOAL }, materials: { left: {} } }).worlds.hall!
    const images = ['assets/no.png', '../beside.png', './assets/bars.png', 'assets/bars.bmp', 'assets/cut.png', 'assets/bars.png']
    const textures = Object.fromEntries(images.map((image, i) => [`image${i}`, { image }]))
    const file: ExperimentFile = {
      ...paid(), version: '1.1', units: { length: 'mm' }, initialWorld: 'a',
      worlds: { b: { ...room, spawns: { begin: { position: [0, 0, 0] } } }, a: { ...room, textures } },
    }
    const desk = createDesk(), clock = handClock(), name = desk.at('lab', 'problems.json'), text = JSON.stringify(file, null, 2)
    onTestFinished(() => desk.clear())
    desk.write('lab/problems.json', text)
    for (const image of ['beside.png', 'lab/assets/bars.png', 'lab/assets/bars.bmp']) desk.write(image, png(9).bytes)
    desk.write('lab/assets/cut.png', png(9).bytes.subarray(0, 60))
    const model = desk.designer({ after: clock.after })
    model.open(await desk.files.openPath(name))
    clock.pass(1000)
    await vi.waitFor(() => expect(model.checking).toBe(false), { timeout: 60_000 })
    expect(new Set(model.problems.map(({ code }) => code))).toEqual(new Set(['TM203', 'TM307', 'TM411', 'TM503', 'TM601', 'TM701']))
    expect(model.problems.filter(({ code }) => code === 'TM601').length).toBe(images.length - 1)

    const { code, first, lines } = await sayings(name)
    expect([code, first]).toEqual([1, `${model.problems.length} problems`])
    const rows = text.split('\n')
    for (const { severity, pointer, message, fix } of model.problems) {
      const [, how, line, place] = /^ {2}(error|warning|note), (?:line (\d+), )?(.*)$/.exec(lines.shift()!)!
      expect([how === 'note' ? 'info' : how, place]).toEqual([severity, pointer])
      // The line has the key that the place ends with
      if (/\/[a-z]+$/.test(pointer)) expect(rows[Number(line) - 1]).toContain(`"${pointer.split('/').at(-1)}": `)
      const words = [`    ${message}`, ...fix ? [`    Repair: ${fix.label}`] : []]
      expect(lines.splice(0, words.length)).toEqual(words)
    }
    expect(lines).toEqual(['The images belong to the experiment: copy their folder along with the file.'])
  })
})

describe('a task', () => {
  it('that ends by itself is told as the window tells it, and nothing is wrong with that', async () => {
    // Its trials end with the start of the next one, without a name for it
    const nameless = having({ 'enter:goal': [{ do: [{ teleport: 'start' }], goto: 'run' }] }, { end: { maxTrials: 5 } })
    const { code, lines } = await run(saved('five.json', nameless))
    expect([code, ...lines.slice(2, 4)]).toEqual([0, 'What came of it: Ended after 5 trials: its 5 trials are done', '  no outcome                5   100 %'])
    expect(lines).toContain('  Rewards               none')
  })

  it('whose trial never ends is given up, whatever holds of the trials before', async () => {
    // After the first trial two states take turns for ever
    const wait = (timer: string, goto: string): State => ({ entry: [{ timer: { start: timer, duration: 5 } }], on: { [`timer:${timer}`]: [{ goto }] } })
    const round = having({ 'enter:goal': [{ do: [{ trial: { end: 'found' } }, { trial: 'start' }], goto: 'tick' }] },
      { states: { tick: wait('tick', 'tock'), tock: wait('tock', 'tick') } })
    const { code, lines } = await run(saved('round.json', round), '--expect', '100 % found')
    expect([code, lines.at(-1)]).toEqual([1, '  holds          100 % found: 100 %'])
    expect(lines).toContain('What came of it: Ended in trial 2: a trial had not ended after 15 minutes')
  })

  it('that the walker cannot do is given up, and it says where', async () => {
    const objects = [wall('front', [-30, -10], [30, -10])]
    const { code, lines } = await run(saved('shut.json', paid({}, { objects })))
    expect(code).toBe(1)
    expect(lines).toContain('What came of it: Ended in trial 1: the walker cannot get on')
    expect(lines.at(-2)).toBe('Where it could not get on:')
    expect(lines.at(-1)).toMatch(/^ {2}It finds no way to goal: x \S+, z \u22128\.\d cm in hall$/)
  })

  it('with a fault stops with it', async () => {
    const timer = { start: 't', duration: { var: 'wait' } }
    const faulty = having({ 'enter:goal': [{ do: [{ set: { wait: -1 } }, { timer }] }], 'timer:t': [{ goto: 'run' }] }, { variables: { wait: { initial: 1 } } })
    const { code, lines } = await run(saved('fault.json', faulty))
    expect(code).toBe(1)
    expect(lines[lines.indexOf('What came of it: Ended in trial 1: the task cannot go on') + 1]).toContain('"t" cannot run for -1')
  })

  it('is run by habit as well: to one zone in every trial, or by chance', async () => {
    const shares = async (...args: string[]) => {
      const { lines } = await run('t-maze-alternation', '--pace', '100', ...args)
      return [lines[1]!.split('seed 1')[1], ...lines.slice(3, 5).map(line => line.trim().replace(/ +/g, ' '))]
    }
    // Ten trials in which either side is right; after them the other one always is
    expect(await shares('--habit', 'goalLeft')).toEqual([', goes to goalLeft by habit', 'error 90 90 %', 'correct 10 10 %'])
    const { code, lines } = await run('t-maze-alternation', '--pace', '100', '--habit', 'chance', '--expect', '40 to 65 % correct')
    expect([code, lines[1]]).toEqual([0, 'The walker: 100 cm/s, mistakes 0 %, seed 1, goes anywhere by chance'])
    await expect(run('t-maze-alternation', '--habit', 'left')).rejects
      .toThrow('--habit: the experiment has no zone left. It has goalLeft and goalRight')
  })
})

describe('what is expected', () => {
  const mark = (outcome: string, rewards: number, seconds: number, world: string): TrialMark => ({ trial: 1, outcome, rewards, seconds, tone: 'plain', world, values: {} })
  const trials = [mark('correct', 1, 4.04, 'day'), mark('correct', 0, 5, 'night'), mark('error', 0, 31.26, 'night')]
  const judge = (words: string, ran = trials) =>
    readExpectation(words, ['correct', 'error'], ['day', 'night'])({ trials: ran, seconds: 2724 } as unknown as TrialRunSummary)

  it.each([
    ['at least 60 % correct', true, '66.7 %'], ['at least 67% correct', false, '66.7 %'],
    ['at most 33.3 % error', true, '33.3 %'], ['0 % error', false, '33.3 %'], ['2 trials correct', true, '2 trials'],
    ['33.3 % with a reward', true, '33.3 %'], ['100 percent with a reward', false, '33.3 %'],
    ['3 trials', true, '3 trials'], ['at least 4 trials', false, '3 trials'],
    ['1 trial in day', true, '1 trial'], ['at most 1 trial in night', false, '2 trials'], ['50 to 66.7 % in night', true, '66.7 %'],
    ['40 to 50 min', true, '45.4 min'], ['at most 45 minutes', false, '45.4 min'], ['2724 s', true, '2724 s'],
    ['at most 31.3 s a trial', true, '4 to 31.3 s'], ['at most 30 seconds a trial', false, '4 to 31.3 s'],
    ['at least 5 s a trial', false, '4 to 31.3 s'], ['at most 1 minute a trial', true, '0.1 to 0.5 min'],
    [' At least  60 % correct ', true, '66.7 %'],
  ])('%s: %s, with %s', (words, holds, found) => expect(judge(words)).toEqual({ holds, found }))

  it('is of all trials with 100 %, and of none with 0 %, however many there are', () => {
    const thousands = [...Array<TrialMark>(2999).fill(trials[0]!), trials[2]!]
    expect(['100 % correct', 'at least 100 % with a reward', 'at least 99.9 % correct'].map(words => judge(words, thousands)))
      .toEqual([{ holds: false, found: '99.97 %' }, { holds: false, found: '99.97 %' }, { holds: true, found: '99.97 %' }])
    expect(judge('at most 0 % error', thousands)).toEqual({ holds: false, found: '0.03 %' })
  })

  it('does not hold of trials that there are none of', () => {
    for (const words of ['0 % error', 'at most 30 s a trial']) expect(judge(words, [])).toEqual({ holds: false, found: 'no trial was over' })
    expect(judge('at most 3 trials', [])).toEqual({ holds: true, found: '0 trials' })
  })

  it.each(['correct 80', '80 %', 'at least 80', 'at least 40 to 60 % correct', '60 to 40 % correct', '10 minutes in night', '80 % of the trials correct', ''])(
    'is not read into "%s", and it says how one is written', (words) => {
      expect(() => judge(words)).toThrow(`"${words}": this cannot be read. Expectations are written like these:\n  "at least 80 % correct"\n`)
    })

  it('is no more than all of them', () => {
    for (const words of ['at most 120 % correct', '90 to 101 % in day']) expect(() => judge(words)).toThrow(`"${words}": there are no more than 100 %. `)
  })

  it('is written as it says itself', () => {
    let ways: string[] = []
    try { judge('?') } catch (error) { ways = [...(error as Error).message.matchAll(/^ {2}"(.*)"$/gm)].map(([, way]) => way!) }
    expect(ways.length).toBeGreaterThan(5)
    for (const way of ways) expect(judge(way).found, way).toMatch(/\d/)
  })

  it('names an outcome or a world that there is', async () => {
    expect(() => judge('80 % rewarded')).toThrow('"80 % rewarded": the experiment has no outcome rewarded. It has correct and error. '
      + 'Expectations are written like these:\n  "at least 80 % correct"\n  "100 % with a reward"\n')
    expect(() => judge('3 trials in nite')).toThrow('"3 trials in nite": the experiment has no world nite. It has day and night. ')
    expect(() => readExpectation('80 % correct', [], ['day'])).toThrow('no outcome correct. It has none')
    await expect(run('linear-track', '--expect', '80 % corect')).rejects.toThrow('the experiment has no outcome corect. It has rewarded')
  })
})

describe('a command that cannot be read', () => {
  it.each([
    [[], 'it takes one experiment\nusage: npm'], [['a.json', 'b.json'], 'it takes one experiment\nusage: npm'],
    [['a.json', '--expect'], "Option '--expect <value>' argument missing\nusage: npm"],
    [['a.json', '--trials', '0'], '--trials takes a whole number from 1 to 10000, not "0"'],
    [['a.json', '--mistakes', '101'], '--mistakes takes a whole number from 0 to 100, not "101"'],
    [['a.json', '--mistakes', '10%'], '--mistakes takes a whole number from 0 to 100, not "10%"'],
    [['a.json', '--pace', '142'], '--pace takes a number from 1 to 141, not "142"'],
    [['a.json', '--seed', '1.5'], '--seed takes a whole number from 0 to 999999, not "1.5"'],
    [['a.json', '--seed', ''], '--seed takes a whole number from 0 to 999999, not ""'],
  ])('%j', async (args, why) => { await expect(run(...args)).rejects.toThrow(why) })

  it('is one whose options npm has kept', async () => {
    vi.stubEnv('npm_config_expect', '100 % found')
    await expect(run('linear-track')).rejects.toThrow('npm has kept --expect for itself. ')
  })
})
