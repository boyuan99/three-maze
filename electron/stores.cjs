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
const { createRecords } = require('./records.cjs')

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
  const unread = new Set() // the files that nobody has read yet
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
        if (kept && typeof kept === 'object' && Array.isArray(kept) === Array.isArray(empty)) {
          unread.delete(own)
          return { text, kept }
        }
      } catch (error) {
        if (text === null && error.code !== 'ENOENT') throw error
      }
      if (text !== null) await putAside() // the next change would overwrite it
      unread.delete(own)
      return { text: null, kept: structuredClone(empty) }
    }

    const own = {
      read: () => inTurn(async () => (await load()).kept),
      change: (edit) => inTurn(async () => {
        const { text, kept } = await load()
        const now = JSON.stringify(edit(kept) ?? kept, null, 2)
        if (now === text) return true
        try {
          await fs.promises.mkdir(path.dirname(target), { recursive: true })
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
    unread.add(own)
    return own
  }

  /** Until nothing is being read or written any more */
  async function settled () {
    while (running.size) await Promise.all(running)
  }

  // What the control window keeps of every session, and what a person has said of it (electron/records.cjs)
  const sessions = createRecords({ folder, store })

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
    // Where the window of Look was (electron/lookWindow.cjs)
    look: store('lookWindow.json', 'The file with the place of the window of Look'),
    // ... and that of the results (electron/resultsWindow.cjs)
    results: store('resultsWindow.json', 'The file with the place of the window of the results'),
    // The rig file that a person has chosen (electron/rig.cjs), and the experiments of v1 that somebody has added to
    // the list, by their paths (electron/designs.cjs)
    rig: store('rigFile.json', 'The note of the chosen rig file'),
    // The folder of the data, the port of the ball and the output of the valve that are chosen for this computer
    // (electron/rigChoice.cjs)
    rigChoice: store('rigChoice.json', 'The note of the folder, the port and the output that were chosen'),
    // The fields of the page that tests the valve, and what was weighed there (electron/valveTest.cjs)
    valveTest: store('valveTest.json', 'The note of the last test of the valve and of what was weighed'),
    designs: store('designs.json', 'The list of the added experiments', []),
    // The animals that have run, and what is typed of the next one (electron/animals.cjs)
    animals: store('animals.json', 'The list of the animals'),
    sessions,

    /** What was damaged since the program started, in any of the files: those that nobody has read yet are read now */
    async problems () {
      await sessions.once().catch(() => {})
      await Promise.all([...unread].map(store => store.read().catch(() => {})))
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

/** How long the text of a record can be: all of its month are read and written with it, which must stay quick */
const LONGEST_RECORD = 100_000
/** What a person can say of a record, and what counts of it (electron/records.cjs): some sentences, and a name as the form for the animal takes it */
const LONGEST_NOTE = 1000, LONGEST_NAME = 100
const SAID = {
  note: text => typeof text === 'string' && text.length <= LONGEST_NOTE,
  animal: text => typeof text === 'string' && text.length <= LONGEST_NAME,
  isArchived: is => typeof is === 'boolean'
}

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
  ipcMain.handle('get-session-records', (event) => isControlPage(event) ? sessions.read() : null)
  ipcMain.handle('keep-session-record', (event, text) => {
    if (!isControlPage(event) || typeof text !== 'string' || text.length > LONGEST_RECORD) return false
    const record = JSON.parse(text)
    return sessions.isRecord(record) && sessions.keep(record).catch(() => false)
  })
  ipcMain.handle('add-to-session-records', (event, ids, what) => {
    if (!isControlPage(event) || !Array.isArray(ids) || !what || !Object.entries(what).every(([name, value]) => Object.hasOwn(SAID, name) && SAID[name](value))) return false
    return sessions.add(ids, what).catch(() => false)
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
