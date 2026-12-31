'use strict'
// The rig file (docs/rig-file-v1.md) of the sessions of v1: which one a person has chosen, and what it says. The choice
// is made once and kept, and those before it, so that one can go back without looking for a file. Nothing here judges
// the file or looks into it: that does the rig runtime's own checker (threemaze/config/describe.py), in a process of
// half a second. Only of the folder of the data something is said here, because a disk fills while the file stays the
// same. What is chosen for this computer in the place of something in the file (electron/rigChoice.cjs) the checker is
// told, and all that is said is as it holds then.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { execFile } = require('child_process')
const { randomUUID } = require('crypto')
const fs = require('fs')
const path = require('path')
const { spelt } = require('./experiments.cjs')
const { whyNoPython } = require('./runtime.cjs')

/** A disk that sleeps, or a PC that is busy, may need longer than half a second */
const CHECK_MS = 30_000
/** ... and one that sleeps longer than this to say how much room it has. A drive in a network that is gone takes half a minute */
const FOLDER_MS = 3000
/** So many rig files that were chosen before the last one are offered again */
const MOST_BEFORE = 5

/** The one that ships, without hardware */
const simulatedIn = (checkout) => path.join(checkout, 'rigs', 'sim.json')

/** Windows removes a file as soon as it is closed that was opened with this flag, also if the program ends before */
const O_TEMPORARY = process.platform === 'win32' ? 0x40 : 0

/** Whether a file can be made in a folder, which Windows tells only to whoever makes one. The folder keeps its date */
async function takesFiles (folder) {
  const file = path.join(folder, `${randomUUID()}.tmp`), { O_CREAT, O_EXCL, O_RDWR } = fs.constants
  try {
    const { atimeMs, mtimeMs } = await fs.promises.stat(folder)
    const made = await fs.promises.open(file, O_CREAT | O_EXCL | O_RDWR | O_TEMPORARY)
    await made.close()
    if (!O_TEMPORARY) await fs.promises.rm(file)
    await fs.promises.utimes(folder, atimeMs / 1000, mtimeMs / 1000).catch(() => {})
    return true
  } catch {
    return false
  }
}

/**
 * What there is to say of the folder of the data: { isThere, canWrite, freeBytes }, as the backend says it of an experiment
 * of v0.3 (backend/src/description.py). A start makes one that is not there; whether it can nobody knows before, and
 * canWrite is null, unless there is no such disk, which has no freeBytes, or a file of this name. `said` gets each as
 * soon as it is known
 */
async function look (folder, said) {
  const its = await fs.promises.stat(folder).catch(() => null), isThere = its?.isDirectory() === true
  let freeBytes = null
  for (let place = folder; freeBytes === null; place = path.dirname(place)) {
    freeBytes = await fs.promises.statfs(place).then(({ bavail, bsize }) => bavail * bsize, () => null)
    if (place === path.dirname(place)) break
  }
  Object.assign(said, { isThere, freeBytes })
  said.canWrite = isThere ? freeBytes !== 0 && await takesFiles(folder) : its || freeBytes === null ? false : null
}
/** Those that are being looked at. A second question about a drive that does not answer would hold up one more of the few threads that read files */
const underWay = new Map()
/** What is known of it in time; what is not is null, and onLate is called once it is known */
async function lookInTime (folder, onLate) {
  if (!underWay.has(folder)) {
    const said = { isThere: null, canWrite: null, freeBytes: null }
    underWay.set(folder, { said, done: look(folder, said).finally(() => underWay.delete(folder)) })
  }
  const { said, done } = underWay.get(folder)
  let late
  const isLate = await Promise.race([done, new Promise(resolve => { late = setTimeout(resolve, FOLDER_MS, true) })])
  clearTimeout(late)
  if (isLate) done.then(onLate).catch(error => console.error('The folder of the data cannot be looked at:', error))
  return { ...said }
}

/**
 *   store          keeps the path, and those before it (electron/stores.cjs): { path, before: [path] }
 *   checkout       the folder with threemaze/ and rigs/
 *   python()       { interpreter }: the Python that runs it
 *   options()      what is chosen for this computer, as options of the checker
 *   isBusy()       whether a stimulus is shown. Nothing is checked meanwhile, which would take the processor from it
 */
function createRig ({ ipcMain, dialog, store, checkout, python, options, controlWindow, isControlPage, isBusy }) {
  /** undefined until it has been read, null if none is chosen */
  let chosen
  /** What was said of a file, the state that it was in, and what was chosen in its place: { file, state, given, said } */
  let known = null
  /** What the pages were told last */
  let told

  const check = (file, given) => new Promise(resolve => {
    const { interpreter } = python()
    execFile(interpreter, ['-m', 'threemaze.config.describe', file, ...given], { cwd: checkout, timeout: CHECK_MS, windowsHide: true }, (error, stdout, stderr) => {
      let said
      try {
        said = JSON.parse(stdout)
      } catch {
        const why = error?.killed ? `the checker did not answer within ${CHECK_MS / 1000} s` : whyNoPython(interpreter, error, stderr.trim().split(/\r?\n/).at(-1))
        said = { problems: [`The file could not be checked: ${why}`] }
      }
      resolve({ path: file, name: path.basename(file), isSimulated: false, devices: [], ...said })
    })
  })

  async function lookNow () {
    if (chosen === undefined) {
      const { path: kept } = await store.read()
      chosen = typeof kept === 'string' ? kept : null
    }
    // What somebody chooses in the meantime holds at its end: whoever has asked before must not hear of the last port
    for (let given = null; chosen !== null && given?.join() !== options().join();) {
      const file = chosen
      given = options()
      const state = await fs.promises.stat(file, { bigint: true }).then(({ size, mtimeNs }) => `${size} ${mtimeNs}`, () => '')
      const isKnown = known?.file === file && known.given.join() === given.join()
      // A problem may lie in another file that this one names, and may have been mended there
      const isAsBefore = isKnown && known.state === state && !known.said.problems.length
      if (!isAsBefore && !(isKnown && isBusy())) known = { file, state, given, said: await check(file, given) }
      if (!known.said.problems.length && !isBusy()) known.said = { ...known.said, folder: await lookInTime(known.said.dataRoot, lookAtRig) }
    }
    const said = chosen === null ? null : known.said
    if (told !== undefined && signOf(said) !== signOf(told)) controlWindow()?.webContents.send('rig-changed', said)
    told = said
    return said
  }
  /** How much is free on a disk changes all the time, and is no news */
  const signOf = (said) => JSON.stringify(said, (key, value) => key === 'freeBytes' ? undefined : value)

  let looking = null
  /**
   * What there is to say of the chosen file, or null if none is chosen: { path, name, isSimulated, devices: [{ name,
   * role, what }], dataRoot, folder, picture, water, roomNeeded, canChoose, inFile, problems }: what the checker says,
   * and what Windows says of the folder of the data. With a problem it cannot be used, and only path, name and problems
   * are sure to be there
   */
  const lookAtRig = () => looking ??= lookNow().finally(() => { looking = null })

  // ---- choosing ----

  /**
   * Those that can be chosen without looking for them: the one that is chosen, those before it, and the simulated rig
   * that ships, to try things out at a desk
   */
  async function files () {
    const kept = await store.read().catch(() => ({})), all = pathsIn([chosen ?? kept.path, kept.before, simulatedIn(checkout)])
    const there = await Promise.all(all.map(file => file === chosen || fs.promises.access(file).then(() => true, () => false)))
    return all.filter((_, i) => there[i])
  }
  /** Each once; whatever else stands in the note of an older or a newer version is none */
  const pathsIn = (what) => {
    const all = what.flat().filter(file => typeof file === 'string')
    return all.filter((file, i) => all.findIndex(other => spelt(other) === spelt(file)) === i)
  }
  async function choose (file) {
    await looking
    chosen = file
    await store.change(({ path: last, before }) => ({ path: file, before: pathsIn([file, last, before]).slice(1, 1 + MOST_BEFORE) }))
      .catch(error => console.error('The chosen rig file is not kept:', error))
    return lookAtRig()
  }

  ipcMain.handle('get-rig', (event) => isControlPage(event) ? lookAtRig() : null)
  ipcMain.handle('get-rig-files', (event) => isControlPage(event) ? files() : null)
  ipcMain.handle('choose-rig', async (event, file) => {
    if (!isControlPage(event)) return null
    const before = await lookAtRig().catch(() => null) // whatever is wrong with the last choice, another one can be made
    if (file !== undefined) return (await files()).includes(file) ? choose(file) : before
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow(), {
      title: 'Choose the rig file',
      defaultPath: before ? path.dirname(before.path) : path.join(checkout, 'rigs'),
      filters: [{ name: 'Rig files (JSON)', extensions: ['json'] }],
      properties: ['openFile']
    })
    return canceled || !filePaths.length ? before : choose(filePaths[0])
  })

  return {
    look: lookAtRig,
    /** For a rehearsal without a rig file that can be used: the simulated rig that ships, as look() has it */
    simulated: { path: simulatedIn(checkout), name: 'sim', problems: [] }
  }
}

module.exports = { createRig }
