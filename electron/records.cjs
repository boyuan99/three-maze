'use strict'
// The records of past sessions and rehearsals: one file for each month in the user-data folder, sessions/2026-12.json.
// A session that runs writes its record every minute, and that costs no more after ten years than on the first day; a
// file that is damaged costs its month alone. None goes by itself, however many there are: only discard.cjs takes one off.
//
// A record is what the program has written of a session. What a person has said of it since stands in it under `added`:
//
//   note         some words
//   animal       its right name, where the one that was said at the start was wrong. That one stays in the record
//   isArchived   it is put away from the list
//
// Each of the two has a function of its own, and neither changes what the other has written: the record of a session that
// goes on is made anew every minute, by a page that may know nothing of a note.
//
// No side effects on require: electron/stores.cjs hands in the folder and what makes a file.
const fs = require('fs')
const path = require('path')

const FOLDER = 'sessions'
/** The year 10000, ms since 1970: no session begins later */
const NEVER = 253_402_300_800_000
const isRecord = (one) => typeof one?.sessionId === 'string' && Number.isFinite(one.startedAt) && one.startedAt >= 0 && one.startedAt < NEVER
const newestFirst = (a, b) => b.startedAt - a.startedAt
/** '2026-12': the month in Greenwich, so that it stays the same on a journey */
const monthOf = ({ startedAt }) => new Date(startedAt).toISOString().slice(0, 7)

/** What of `added` says something; undefined if nothing does */
function said (added) {
  const those = Object.entries(added).filter(([, value]) => value)
  return those.length ? Object.fromEntries(those) : undefined
}

/**
 *   folder                    the user-data folder
 *   store(file, name, empty)  makes a file of it (electron/stores.cjs)
 */
function createRecords ({ folder, store }) {
  const files = new Map()
  const month = (name) => {
    if (!files.has(name)) files.set(name, store(path.join(FOLDER, `${name}.json`), `The list of the sessions of ${name}`, []))
    return files.get(name)
  }
  /** In which month each record lies, by its session */
  const places = new Map()
  /** Those that were taken off since the program started: a page that still hears of such a session must not bring it back */
  const gone = new Set()

  // ---- the file of an earlier version ----

  const former = store('sessions.json', 'The list of past sessions', [])
  const taken = store(path.join(FOLDER, 'taken-over.json'), 'The note of the sessions that were taken over', [])
  /**
   * An earlier version has the last 200 in one file, and goes on with it if somebody starts it once more. So that stays as
   * it is. What was not in it the last time is taken over, and nothing twice: a rehearsal that was deleted here is still there
   */
  async function takeOver () {
    const [all, known] = await Promise.all([former.read(), taken.read()]), theirs = all.filter(isRecord), months = new Map()
    for (const one of theirs) if (!known.includes(one.sessionId)) months.set(monthOf(one), [...months.get(monthOf(one)) ?? [], one])
    if (!months.size) return
    const isKept = []
    for (const [name, news] of months) {
      isKept.push(await month(name).change((kept) => {
        const its = kept.filter(isRecord)
        return [...its, ...news.filter(one => !its.some(({ sessionId }) => sessionId === one.sessionId))].sort(newestFirst)
      }))
    }
    if (!isKept.every(Boolean) || !await taken.change(() => theirs.map(({ sessionId }) => sessionId))) {
      throw new Error('the disk does not take what an earlier version has kept of them')
    }
  }
  let ready = null
  /** Once for each start of the program, before anything else; if it fails, with the next question once more */
  const isReady = () => {
    ready ??= takeOver().catch((error) => {
      ready = null
      throw error
    })
    return ready
  }

  // ---- reading ----

  async function readAll () {
    await isReady()
    const names = await fs.promises.readdir(path.join(folder, FOLDER)).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    const all = []
    // One after the other, so that the main process has its other work done between two of them
    for (const name of names.flatMap(file => /^\d{4}-\d\d(?=\.json$)/.exec(file)?.[0] ?? [])) {
      const its = (await month(name).read()).filter(isRecord)
      for (const { sessionId } of its) places.set(sessionId, name)
      all.push(...its)
    }
    isRead = true
    return all.sort(newestFirst)
  }
  let reading = null, isRead = false
  /** All of them, the newest first. Fails if one of the files cannot be read now: some would be missing, and nobody knew */
  const read = () => {
    reading ??= readAll().finally(() => { reading = null })
    return reading
  }

  return {
    isRecord,
    read,
    /** Reads them, unless that has been done since the program started: then it is known which files were damaged */
    once: async () => { if (!isRead) await read() },

    /**
     * What the program has written of a session, in the place of what it has written before. Tells whether it is on the
     * disk, or null of one that was deleted meanwhile
     */
    async keep (record) {
      await isReady()
      const { sessionId } = record, name = places.get(sessionId) ?? monthOf(record)
      let isGone = false
      const isKept = await month(name).change((kept) => {
        isGone = gone.has(sessionId)
        if (isGone) return kept
        const before = kept.find(one => one?.sessionId === sessionId)
        return [{ ...record, added: before?.added }, ...kept.filter(one => isRecord(one) && one !== before)].sort(newestFirst)
      })
      if (isKept && !isGone) places.set(sessionId, name)
      return isGone ? null : isKept
    },

    /** What a person says of some of them, `what` as above; '' and false take it back. Tells whether all of it is on the disk, with its records */
    async add (ids, what) {
      if (ids.some(id => !places.has(id))) await read()
      if (ids.some(id => !places.has(id))) return false
      const those = new Set(ids), found = new Set()
      const isKept = await Promise.all([...new Set(ids.map(id => places.get(id)))].map(name => month(name).change(kept => kept.map((one) => {
        if (!those.has(one?.sessionId)) return one
        found.add(one.sessionId)
        return { ...one, added: said({ ...one.added, ...what }) }
      }))))
      return isKept.every(Boolean) && found.size === those.size
    },

    /** Takes one off, for ever. Tells whether that is on the disk */
    async remove (id) {
      const isDone = await month(places.get(id)).change((kept) => {
        gone.add(id)
        return kept.filter(one => one?.sessionId !== id)
      })
      if (isDone) places.delete(id)
      else gone.delete(id)
      return isDone
    }
  }
}

module.exports = { createRecords }
