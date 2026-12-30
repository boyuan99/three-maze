'use strict'
// What the program keeps in its user-data folder: JSON files that are written whole or not at all, the
// thumbnails, and the way of the pages to them. A JSON file that is damaged all the same is put aside, and a
// page can say so (get-store-problems).
//
// Nothing here blocks the main process, which also drains the backend's output: the backend stands still when
// the pipe between them is full. What is done with one file is done one after the other, so that of two changes
// none is lost.
//
// No side effects on require: electron/main.js hands in the folder and Electron's parts.
const fs = require('fs')
const path = require('path')

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Does something with a file. On Windows that fails while another program holds the file, a virus scanner for
 * example, which takes moments: it is tried again for 1.3 s
 */
async function patiently (work) {
  for (let wait = 10; ; wait *= 2) {
    try {
      return await work()
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || wait > 640) throw error
      await sleep(wait)
    }
  }
}
/** Puts a finished file in the place of another */
const replace = (temporary, file) => patiently(() => fs.promises.rename(temporary, file))

function createStores (folder) {
  const problems = [] // sentences about files that were damaged
  const stores = []
  const running = new Set() // what is being done with any of the files

  /**
   * One of the files. `name` is what a person calls it, `empty` what it holds as long as nothing is kept.
   *   read()        what it holds, as a copy. Fails if the file cannot be read now, for example because another
   *                 program holds it: that is not to be taken for an empty one
   *   change(edit)  edit(kept) changes what it holds, or returns something else. Tells whether it is on the disk
   */
  function store (file, name, empty = {}) {
    const target = path.join(folder, file)
    let last = Promise.resolve()
    const inTurn = (work) => {
      const own = last.then(work)
      const ended = own.catch(() => {}).then(() => { running.delete(ended) })
      running.add(ended)
      last = ended
      return own
    }

    /** Under a name of its own: a file that was put aside earlier may be all that is left of something */
    async function putAside () {
      for (let n = 1; ; n++) {
        const aside = `${target}.broken${n > 1 ? n : ''}`
        if (await fs.promises.access(aside).then(() => true, () => false)) continue
        await replace(target, aside)
        problems.push(`${name} was damaged. A new one was begun; the old one is kept as ${aside}.`)
        console.error(problems.at(-1))
        return
      }
    }

    /** The text of the file, and what it says */
    async function load () {
      let text = null
      try {
        text = await patiently(() => fs.promises.readFile(target, 'utf8'))
        const kept = JSON.parse(text)
        if (kept && typeof kept === 'object' && Array.isArray(kept) === Array.isArray(empty)) return { text, kept }
      } catch (error) {
        if (text === null && error.code !== 'ENOENT') throw error
      }
      if (text !== null) await putAside() // the next change would overwrite it
      return { text: null, kept: structuredClone(empty) }
    }

    const own = {
      read: () => inTurn(async () => (await load()).kept),
      change: (edit) => inTurn(async () => {
        const { text, kept } = await load()
        const now = JSON.stringify(edit(kept) ?? kept, null, 2)
        if (now === text) return true
        try {
          await fs.promises.mkdir(folder, { recursive: true })
          // On the disk before it takes the old one's place: a power cut leaves the old one or the new one
          await fs.promises.writeFile(`${target}.tmp`, now, { flush: true })
          await replace(`${target}.tmp`, target)
          return true
        } catch (error) {
          console.error(`Error saving ${target}:`, error)
          return false
        }
      })
    }
    stores.push(own)
    return own
  }

  /** Until nothing is being read or written any more */
  async function settled () {
    while (running.size) await Promise.all(running)
  }

  return {
    // The scenes loaded from files and the experiments chosen for them, by scene id
    scenes: store('customScenes.json', 'The list of imported mazes'),
    controlFiles: store('controlFiles.json', 'The list of the experiments of imported mazes'),
    // The folders from which the images of imported mazes come (electron/mazeFiles.cjs)
    mazeFolders: store('mazeFolders.json', 'The list of the folders of imported mazes'),
    // The screen that a person has chosen for the stimulus (electron/screens.cjs)
    display: store('displayPreference.json', 'The file with the chosen screen'),
    // Where the control window was, and its theme (electron/controlWindow.cjs)
    controlWindow: store('controlWindow.json', 'The file with the place and the theme of this window'),
    // The rig file that a person has chosen (electron/rig.cjs), and the experiments of v1 that somebody has added to
    // the list, by their paths (electron/designs.cjs)
    rig: store('rigFile.json', 'The note of the chosen rig file'),
    designs: store('designs.json', 'The list of the added experiments', []),
    // The animals that have run, and what is typed of the next one (electron/animals.cjs)
    animals: store('animals.json', 'The list of the animals'),
    // What the control window keeps of every session that has ended
    sessions: store('sessions.json', 'The list of past sessions', []),

    /** What was damaged since the program started, in any of the files: those that nobody has read yet are read now */
    async problems () {
      await Promise.all(stores.map(store => store.read().catch(() => {})))
      return [...problems]
    },
    settled,
    /** Lets the program end only when what is being kept is on the disk. A disk that does not answer holds it for 3 s */
    holdQuit (app) {
      let isHeld = false
      app.on('will-quit', (event) => {
        if (!running.size || isHeld) return
        isHeld = true
        event.preventDefault()
        Promise.race([settled(), sleep(3000)]).then(() => app.quit())
      })
    }
  }
}

const MOST_RECORDS = 200
/** How long the text of a record can be. All of them are read and written with every one, which must stay quick */
const LONGEST_RECORD = 100_000
const isRecord = (one) => typeof one?.sessionId === 'string' && Number.isFinite(one.startedAt)

// The pictures of the list (src/thumbnails.ts): one PNG file per thumbnail, named by its key (a SHA-256 that the
// control window computes from the scene)
const THUMBNAIL_KEY = /^[0-9a-f]{64}$/
const PNG_DATA_URL = 'data:image/png;base64,'
const MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024

/** What the pages can read and keep. `isControlPage(event)`: whether the page of the control window asks */
function registerStoresIpc ({ ipcMain, stores, folder, isControlPage }) {
  const { scenes, controlFiles, sessions } = stores
  const thumbnails = path.join(folder, 'thumbnails')

  ipcMain.handle('store-custom-scene', (event, scene) => scenes.change(kept => ({ ...kept, [scene.id]: scene })))
  ipcMain.handle('get-stored-scenes', () => scenes.read())
  ipcMain.handle('delete-stored-scene', (event, id) => scenes.change(kept => { delete kept[id] }))
  ipcMain.handle('store-control-file', (event, id, file) => controlFiles.change(kept => ({ ...kept, [id]: file })))
  ipcMain.handle('get-stored-control-files', () => controlFiles.read())
  ipcMain.handle('delete-control-file', (event, id) => controlFiles.change(kept => { delete kept[id] }))

  // The records of past sessions, the newest first. What else is in a record is the page's business
  ipcMain.handle('get-session-records', async (event) => isControlPage(event) ? (await sessions.read()).filter(isRecord) : null)
  ipcMain.handle('keep-session-record', (event, text) => {
    if (!isControlPage(event) || typeof text !== 'string' || text.length > LONGEST_RECORD) return false
    const record = JSON.parse(text)
    return isRecord(record) && sessions.change(kept => [record, ...kept.filter(one => isRecord(one) && one.sessionId !== record.sessionId)]
      .sort((a, b) => b.startedAt - a.startedAt).slice(0, MOST_RECORDS)).catch(() => false)
  })

  ipcMain.handle('get-store-problems', (event) => isControlPage(event) ? stores.problems() : null)

  ipcMain.handle('get-thumbnails', async (event, keys) => {
    const found = {}
    for (const key of Array.isArray(keys) ? keys : []) {
      if (typeof key !== 'string' || !THUMBNAIL_KEY.test(key)) continue
      try {
        const png = await fs.promises.readFile(path.join(thumbnails, `${key}.png`))
        found[key] = PNG_DATA_URL + png.toString('base64')
      } catch {
        // not kept yet
      }
    }
    return found
  })

  ipcMain.handle('store-thumbnail', async (event, key, dataUrl) => {
    if (typeof key !== 'string' || !THUMBNAIL_KEY.test(key)) return false
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_DATA_URL)) return false
    const png = Buffer.from(dataUrl.slice(PNG_DATA_URL.length), 'base64')
    if (!png.length || png.length > MAX_THUMBNAIL_BYTES) return false
    try {
      await fs.promises.mkdir(thumbnails, { recursive: true })
      const file = path.join(thumbnails, `${key}.png`)
      await fs.promises.writeFile(`${file}.tmp`, png)
      await fs.promises.rename(`${file}.tmp`, file)
      return true
    } catch (error) {
      console.error('Error storing thumbnail:', error)
      return false
    }
  })
}

module.exports = { createStores, registerStoresIpc }
