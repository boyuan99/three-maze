// Deleting rehearsals (electron/discard.cjs), in the main process as the page meets it, with real files in a folder of the test and a stand-in for the
// recycle bin: what goes with a record, and all that must not go. That the real recycle bin takes a file has the scenario `window` of the end-to-end bench.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMain } from './mainProcess.ts'

let dir: string, data: string, main: Awaited<ReturnType<typeof startMain>>, page: ReturnType<typeof main.page>
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-discard-'))
  data = path.join(dir, 'three-maze-data')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  main = await startMain(path.join(dir, 'appdata'))
  page = main.page()
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

const EXPERIMENT = 'hallway04_experiment.py'
let n = 0
/** Writes a file, with all the folders on its way */
function write(...names: string[]): string {
  const file = path.join(data, ...names)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'rows')
  return file
}
/** Keeps a record, and gives its id */
async function keep({ sessionId = `s${n + 1}`, ...more }: { sessionId?: string, [more: string]: unknown }): Promise<string> {
  await page.keepSessionRecord!({ sessionId, startedAt: ++n, experiment: EXPERIMENT, isRehearsal: true, sawEnd: true, dataFile: null, operatorFile: null, ...more })
  return sessionId
}
const discard = async (...ids: string[]) => (await page.discardRehearsals!(ids)).map(({ isGone, why }: { isGone: boolean, why: string }) => isGone ? why || 'gone' : `there: ${why}`)
/** How many files of each went to the recycle bin */
const moved = async (...ids: string[]) => (await page.discardRehearsals!(ids)).map(({ files }: { files: number }) => files)
const left = async () => (await page.getSessionRecords!()).map(({ sessionId }: { sessionId: string }) => sessionId)
const names = () => main.bin.map(file => path.basename(file)).sort()
const isThere = (file: string) => fs.existsSync(file)
const NAME = 'rehearsal_hallway04_experiment-20261224-213015'

describe('a rehearsal that is deleted', () => {
  it('takes along its data, its steps and what lies beside them of the same time, and nothing else', async () => {
    const dataFile = write('rehearsals', `${NAME}.txt`), operatorFile = write('rehearsals', `${NAME}.operator.jsonl`)
    write('rehearsals', `${NAME}.licks.csv`)
    const others = [`${NAME}2.txt`, 'rehearsal_hallway04_experiment-20261224-213016.txt', `${NAME}`].map(name => write('rehearsals', name)), session = write(`${NAME}.txt`)
    const id = await keep({ dataFile, operatorFile })
    expect([await discard(id), names(), others.every(isThere), isThere(session), await left()]).toEqual([['gone'], [`${NAME}.licks.csv`, `${NAME}.operator.jsonl`, `${NAME}.txt`], true, true, []])
  })

  it('whose file has no time in its name takes along only what its record names', async () => {
    const dataFile = write('rehearsals', 'data.txt'), beside = write('rehearsals', 'data.of.others.txt')
    expect([await discard(await keep({ dataFile })), names(), isThere(beside)]).toEqual([['gone'], ['data.txt'], true])
  })

  it('goes also if its files have gone before, or their folder, or if it never had any', async () => {
    const operatorFile = write('rehearsals', `${NAME}.operator.jsonl`)
    const ids = [await keep({ dataFile: path.join(data, 'rehearsals', `${NAME}.txt`), operatorFile }), await keep({ dataFile: path.join(data, 'elsewhere', 'rehearsals', `${NAME}.txt`) }), await keep({})]
    expect([await discard(...ids, 'unknown'), names(), await left()]).toEqual([['gone', 'gone', 'gone', 'gone'], [`${NAME}.operator.jsonl`], []])
  })

  it('stays if the recycle bin does not take a file, until it does', async () => {
    const dataFile = write('rehearsals', `${NAME}.txt`), operatorFile = write('rehearsals', `${NAME}.operator.jsonl`), id = await keep({ dataFile, operatorFile })
    main.held.add(`${NAME}.txt`)
    expect(await discard(id)).toEqual([`there: ${NAME}.txt could not be moved to the recycle bin. Another program may have it open, or its drive has none`])
    // The first one is that of the data: if that is held nothing has gone yet
    expect([main.bin, isThere(dataFile), isThere(operatorFile), await left()]).toEqual([[], true, true, [id]])
    main.held.clear()
    expect([await discard(id), names().length, await left()]).toEqual([['gone'], 2, []])
  })

  it('says of how many files it is, and where the others are if one does not go', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map(letter => `rehearsal_${letter}-20261224-213015`), dataFile = write('rehearsals', `${c}.txt`), operatorFile = write('rehearsals', `${c}.operator.jsonl`)
    write('rehearsals', `${a}.renderer.jsonl`)
    expect(await moved(await keep({ dataFile: write('rehearsals', `${a}.txt`) }), await keep({ dataFile: path.join(data, 'rehearsals', `${b}.txt`) }), await keep({}))).toEqual([2, 0, 0])
    main.held.add(`${c}.operator.jsonl`)
    expect([await discard(await keep({ dataFile, operatorFile })), isThere(dataFile), isThere(operatorFile)]).toEqual([
      [`there: ${c}.operator.jsonl could not be moved to the recycle bin. Another program may have it open, or its drive has none. The other files of this rehearsal are there already`], false, true
    ])
  })

  it('goes also if its record has another way of writing the path', async () => {
    const dataFile = write('rehearsals', `${NAME}.txt`), operatorFile = write('rehearsals', `${NAME}.operator.jsonl`)
    expect([await discard(await keep({ dataFile: dataFile.replaceAll('\\', '/'), operatorFile: path.dirname(operatorFile) + path.sep + path.sep + path.basename(operatorFile) })), names().length]).toEqual([['gone'], 2])
  })

  it('of v1 goes with its folder and all that is in it, unless another record has something there', async () => {
    const id = 'ses-20261225T110000_rig-sim', folder = path.dirname(write('rehearsals', id, 'samples.tsv')), next = path.dirname(write('rehearsals', `${id}-2`, 'samples.tsv'))
    write('rehearsals', id, 'video', 'frames.bin')
    await keep({ sessionId: id, dataFile: `${folder}${path.sep}` })
    const inside = await keep({ isRehearsal: false, dataFile: write('rehearsals', id, 'data', 'mouse.txt') })
    expect([await discard(id), isThere(folder), await left()]).toEqual([['Its files stay: another record has them, too'], true, [inside]])
    // The one of the same second is another one
    await keep({ sessionId: `${id}-2`, dataFile: next })
    expect([await discard(`${id}-2`), isThere(next), isThere(folder), main.bin]).toEqual([['gone'], false, true, [next]])
  })

  it('stays if the disk does not take the list without it, and its files are not lost', async () => {
    const id = await keep({ dataFile: write('rehearsals', `${NAME}.txt`) })
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('ENOSPC'))
    expect([await discard(id), names(), await left()]).toEqual([['there: The list of the sessions could not be written to the disk. The files are in the recycle bin'], [`${NAME}.txt`], [id]])
    expect([await discard(id), await left()]).toEqual([['gone'], []])
    // Nor if the list cannot be read any more after they went
    const other = await keep({ dataFile: write('rehearsals', 'rehearsal_b-20261224-213015.txt') }), read = fs.promises.readFile
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (...given: Parameters<typeof read>) => {
      if (main.bin.length > 1) throw Object.assign(new Error('EIO'), { code: 'EIO' })
      return read(...given)
    }) as typeof read)
    expect(await discard(other)).toEqual(['there: The list of the sessions could not be written to the disk. The files are in the recycle bin'])
  })

  it('does not come back when a page goes on to tell of it', async () => {
    const id = await keep({}), record = { sessionId: id, startedAt: n, isRehearsal: true }
    await discard(id)
    expect([await page.keepSessionRecord!(record), await left()]).toEqual([null, []])
  })
})

describe('what is never deleted', () => {
  it('is a session, wherever its file lies, whatever the page says', async () => {
    const dataFile = write('rehearsals', 'hallway04_experiment-20261224-213015.txt')
    for (const isRehearsal of [false, undefined, 'yes', 1]) {
      const id = await keep({ isRehearsal, dataFile })
      expect(await discard(id)).toEqual(['there: Only a rehearsal can be deleted. A session can be archived'])
      expect(await page.discardRehearsals!([{ sessionId: id, isRehearsal: true, dataFile }])).toMatchObject([{ isGone: true }]) // that is no session
      expect(await left()).toContain(id)
    }
    expect([main.bin, isThere(dataFile)]).toEqual([[], true])
  })

  it('is a file outside of a folder of rehearsals, or a folder that is not its own', async () => {
    const outside = write('hallway04_experiment-20261224-213015.txt'), alike = write('rehearsals of May', 'a-20261224-213015.txt'), folder = path.dirname(write('rehearsals', 'ses-1', 'session.json'))
    const ids = [await keep({ dataFile: outside }), await keep({ dataFile: alike }), await keep({ dataFile: folder }), await keep({ dataFile: 'rehearsals\\a.txt' }), await keep({ dataFile: null, operatorFile: outside })]
    // One of the name of the session has to lie right among the rehearsals, and to be there itself
    const deeper = path.dirname(write('rehearsals', 'mouse', 'ses-2', 'session.json')), real = path.dirname(write('ses-3', 'session.json')), link = path.join(data, 'rehearsals', 'ses-3')
    fs.symlinkSync(real, link, 'junction')
    await keep({ sessionId: 'ses-2', dataFile: deeper })
    await keep({ sessionId: 'ses-3', dataFile: link })
    await keep({ sessionId: 'ses-4', dataFile: path.dirname(write('ses-4', 'session.json')) })
    fs.symlinkSync(path.dirname(path.dirname(write('ses-5', 'session.json'))), path.join(dir, 'rehearsals'), 'junction')
    await keep({ sessionId: 'ses-5', dataFile: path.join(dir, 'rehearsals', 'ses-5') })
    expect(await discard('ses-2', 'ses-3', 'ses-4', 'ses-5')).toEqual([deeper, link, path.join(data, 'ses-4'), path.join(dir, 'rehearsals', 'ses-5')].map(folder => `there: ${folder} is no file`))
    expect(await discard(...ids)).toEqual([
      `there: ${outside} does not lie in a folder of rehearsals`, `there: ${alike} does not lie in a folder of rehearsals`, `there: ${folder} is no file`, 'there: Nobody can say where rehearsals\\a.txt lies', `there: ${outside} does not lie in a folder of rehearsals`
    ])
    expect([main.bin, (await left()).length]).toEqual([[], 9])
  })

  it('is a file in another folder to which that of the rehearsals only leads', async () => {
    const real = write('hallway04_experiment-20261224-213015.txt')
    fs.symlinkSync(data, path.join(dir, 'rehearsals'), 'junction')
    const dataFile = path.join(dir, 'rehearsals', path.basename(real))
    expect([await discard(await keep({ dataFile })), main.bin, isThere(real)]).toEqual([[`there: ${dataFile} does not lie in a folder of rehearsals`], [], true])
    // Nor is one that lies among them, if its record does not say so
    const own = write('rehearsals', `${NAME}.txt`), byAnotherName = path.join(dir, 'other', `${NAME}.txt`)
    fs.symlinkSync(path.dirname(own), path.dirname(byAnotherName), 'junction')
    expect([await discard(await keep({ dataFile: byAnotherName })), isThere(own)]).toEqual([[`there: ${byAnotherName} does not lie in a folder of rehearsals`], true])
    // By a way on which it does the files are those of the rehearsal
    fs.symlinkSync(data, path.join(dir, 'link'), 'junction')
    const other = write('rehearsals', 'rehearsal_b-20261224-213015.txt')
    expect([await discard(await keep({ dataFile: path.join(dir, 'link', 'rehearsals', path.basename(other)) })), isThere(other)]).toEqual([['gone'], false])
  })

  it('is a file that another record has as well, by whatever way', async () => {
    const dataFile = write('rehearsals', `${NAME}.txt`), beside = write('rehearsals', `${NAME}.operator.jsonl`), id = await keep({ dataFile })
    fs.symlinkSync(data, path.join(dir, 'link'), 'junction')
    const other = await keep({ isRehearsal: false, dataFile: path.join(dir, 'link', 'rehearsals', process.platform === 'win32' ? `${NAME}.txt`.toUpperCase() : `${NAME}.txt`) })
    expect(await discard(id)).toEqual(['Its files stay: another record has them, too'])
    expect([main.bin, isThere(dataFile), isThere(beside), await left()]).toEqual([[], true, true, [other]])
    // Of two rehearsals with one file that goes with the second
    const twin = write('rehearsals', 'twin-20261224-213015.txt'), both = [await keep({ dataFile: twin }), await keep({ dataFile: twin })]
    expect([await discard(...both), names()]).toEqual([['Its files stay: another record has them, too', 'gone'], ['twin-20261224-213015.txt']])
  })

  it.runIf(process.platform === 'win32')('is a record whose drive is not there now: its files would come back without it', async () => {
    const letter = [...'QXYZ'].find(one => !fs.existsSync(`${one}:\\`))!
    const id = await keep({ dataFile: `${letter}:\\three-maze-data\\rehearsals\\${NAME}.txt` })
    expect([await discard(id), await left()]).toEqual([[`there: The drive ${letter}:\\ is not there now`], [id]])
  })

  it.runIf(process.platform === 'win32')('Windows makes no difference between capital letters', async () => {
    const dataFile = write('Rehearsals', `${NAME}.txt`)
    write('Rehearsals', `${NAME.toUpperCase()}.OPERATOR.JSONL`)
    expect([await discard(await keep({ dataFile: dataFile.toUpperCase(), operatorFile: dataFile.replace('.txt', '.operator.jsonl') })), main.bin.length]).toEqual([['gone'], 2])
  })

  it('is the rehearsal that goes on', async () => {
    const dataFile = write('rehearsals', `${NAME}.txt`), old = await keep({ dataFile: null })
    await page.openScene!('serial_custom_experiment_a.py', { config: { name: 'A' }, experimentFile: EXPERIMENT, rehearsal: true })
    const id = await keep({ dataFile, startedAt: Date.now() + 5, sawEnd: false })
    expect([await discard(id, old), isThere(dataFile), await left()]).toEqual([['there: It still runs', 'gone'], true, [id]])
    // It is over, and its window is still there for a moment
    const over = await keep({ startedAt: Date.now() + 5 })
    expect(await discard(over)).toEqual(['gone'])
    await page.closeStimulusWindow!(EXPERIMENT)
    expect([await discard(id), isThere(dataFile)]).toEqual([['gone'], false])
  })
})
