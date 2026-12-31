'use strict'
// Deletes rehearsals: the files of each go to the recycle bin of Windows, and then its record goes off the list. A session
// is never deleted here, only put away (electron/records.cjs).
//
// The page says which ones, by their sessions, and nothing else. What it is and where its files lie says its own record. And
// that is not enough, because a mistake costs data that nobody can record again:
//
// - A file has to lie in a folder called rehearsals, where the backend puts those of a rehearsal (backend/src/rehearsal.py):
//   by its path, and where the disk really has it, since a folder can lead elsewhere.
// - A rehearsal of v1 has a folder, which goes as a whole: only one that is called as its session is, right among the rehearsals.
// - It has to belong to this record alone. Somebody may have let a session write into the file of a rehearsal.
// - Nothing is removed for good. What the recycle bin does not take stays, and so does its record, with the reason in words.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const fs = require('fs')
const path = require('path')

/** By this name a file is told apart from those of all other sessions: '...-20261224-213015' */
const HAS_TIME = /\d{8}-\d{6}$/
const isAmongRehearsals = (file) => path.dirname(file).split(/[\\/]/).some(name => name.toLowerCase() === 'rehearsals')
/** Windows makes no difference between capital letters */
const plain = (name) => process.platform === 'win32' ? name.toLowerCase() : name
const filesNamedIn = ({ dataFile, operatorFile }) => [dataFile, operatorFile].filter(file => typeof file === 'string' && file)
/** The folder of a session of v1 (threemaze/record/session_dir.py), if that is a rehearsal */
const isFolderOf = ({ sessionId }, folder) => plain(path.basename(folder)) === plain(sessionId) && path.basename(path.dirname(folder)).toLowerCase() === 'rehearsals'

/** Gives what `work` gives, or null if there is no such file or folder */
async function ifThere (work) {
  try {
    return await work()
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
}
const isThere = async (file) => await ifThere(() => fs.promises.lstat(file)) !== null

/** Whether two paths lead to one file: by other letters, by a folder that leads elsewhere, or by a second name of the file */
async function isSameFile (one, other) {
  if (plain(path.resolve(one)) === plain(path.resolve(other))) return true
  const [a, b] = await Promise.all([one, other].map(file => ifThere(() => fs.promises.stat(file, { bigint: true }))))
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino
}

/** Why something is not deleted, for a person */
class Refused extends Error {}

/**
 *   records              electron/records.cjs
 *   trash(file)          moves a file or a folder to the recycle bin: shell.trashItem of Electron, which refuses a path that is
 *                        not as Windows writes it, with a slash for example
 *   isRunning(record)    whether it is the rehearsal that goes on
 */
function createDiscard ({ ipcMain, records, trash, isRunning, isControlPage }) {
  /** The files of a rehearsal that are there: those that its record names, and what lies beside its data file under the same name. Or its folder */
  async function filesOf (record) {
    const named = filesNamedIn(record)
    for (const file of named) {
      if (!path.isAbsolute(file)) throw new Refused(`Nobody can say where ${file} lies`)
      // Else the files would look as if they were gone, and would be there again tomorrow without a record
      const { root } = path.parse(file)
      if (!await isThere(root)) throw new Refused(`The drive ${root} is not there now`)
    }
    const { dir, name } = path.parse(record.dataFile ?? ''), beside = HAS_TIME.test(name) ? await ifThere(() => fs.promises.readdir(dir)) ?? [] : []
    const own = beside.filter(one => plain(one).startsWith(`${plain(name)}.`)).map(one => path.join(dir, one))
    const all = [...named, ...own].map(file => path.resolve(file)), once = all.filter((file, i) => all.findIndex(one => plain(one) === plain(file)) === i)

    const there = []
    for (const file of once) {
      const what = await ifThere(() => fs.promises.lstat(file))
      if (!what) continue
      const its = [file, await fs.promises.realpath(file)]
      if (!what.isFile() && !(what.isDirectory() && its.every(one => isFolderOf(record, one)))) throw new Refused(`${file} is no file`)
      if (!its.every(isAmongRehearsals)) throw new Refused(`${file} does not lie in a folder of rehearsals`)
      there.push(file)
    }
    return there
  }

  /** The records that have a file, or a folder on the way to one, by its name: [{ record, way }] */
  function byName (all) {
    const names = new Map()
    for (const record of all) {
      for (const file of filesNamedIn(record)) {
        for (let way = path.resolve(file); way !== path.parse(way).root; way = path.dirname(way)) {
          const name = plain(path.basename(way))
          if (!names.has(name)) names.set(name, [])
          names.get(name).push({ record, way })
        }
      }
    }
    return names
  }

  /** Deletes one. `files`: how many of its files went to the recycle bin; `why`: what there is to say of it all the same, or '' */
  async function discard (record, names, gone) {
    if (record.isRehearsal !== true) throw new Refused('Only a rehearsal can be deleted. A session can be archived')
    if (isRunning(record)) throw new Refused('It still runs')
    const files = await filesOf(record)
    let isShared = false
    for (const file of files) {
      for (const other of names.get(plain(path.basename(file))) ?? []) isShared ||= other.record !== record && !gone.has(other.record) && await isSameFile(file, other.way)
    }
    const own = isShared ? [] : files
    for (const [i, file] of own.entries()) {
      await trash(file).catch(error => console.error('A file does not go to the recycle bin:', error))
      if (await isThere(file)) throw new Refused(`${path.basename(file)} could not be moved to the recycle bin. Another program may have it open, or its drive has none${i ? '. The other files of this rehearsal are there already' : ''}`)
    }
    if (!await records.remove(record.sessionId).catch(() => false)) throw new Refused(`The list of the sessions could not be written to the disk${own.length ? '. The files are in the recycle bin' : ''}`)
    return { files: own.length, why: isShared ? 'Its files stay: another record has them, too' : '' }
  }

  /** One after the other: [{ sessionId, isGone, files, why }] */
  async function discardAll (ids) {
    const all = await records.read(), names = byName(all), gone = new Set(), answers = []
    for (const sessionId of new Set(ids)) {
      const record = all.find(one => one.sessionId === sessionId)
      try {
        answers.push({ sessionId, isGone: true, ...record ? await discard(record, names, gone) : { files: 0, why: '' } })
        gone.add(record) // it has no part any more in the files of those that come after it
      } catch (error) {
        if (!(error instanceof Refused)) console.error('A rehearsal is not deleted:', error)
        answers.push({ sessionId, isGone: false, files: 0, why: error instanceof Refused ? error.message : `Its files could not be looked at (${error.code ?? error.message})` })
      }
    }
    return answers
  }
  let last = Promise.resolve()
  ipcMain.handle('discard-rehearsals', (event, ids) => {
    if (!isControlPage(event) || !Array.isArray(ids)) return null
    const own = last.then(() => discardAll(ids))
    last = own.catch(() => {})
    return own
  })
}

module.exports = { createDiscard }
