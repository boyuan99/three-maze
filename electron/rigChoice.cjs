'use strict'
// What a person has chosen for this computer in the place of what the experiments of v0.3 and the rig files of v1 say: the
// folder of the data, the port of the ball, and the output of the card that opens the valve. It is one choice for all
// experiments, kept from one start of the program to the next. null: as in the file.
//
// Whatever opens something of the rig gets it from here, and never from a page: the stimulus window of an experiment of
// v0.3 (electron/sceneWindows.cjs), which hands it to the backend (backend/src/rig_choice.py), and the programs of the rig
// runtime (threemaze/config/rig.py, Chosen): the checker, that of a session, that of a flush and that of a test of the
// valve. So it cannot change while one of them is at work.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const path = require('path')

const DEVICE = '\\\\.\\' // with which Windows calls what is no COM port, and can call one

/** What was typed or chosen, as it is kept: { value }, or { why } if it cannot be that. Whether there is such a thing nobody knows here */
const READ = {
  dataFolder (text) {
    const folder = path.normalize(text)
    // On Windows also a path without its drive is called absolute
    if (!path.isAbsolute(folder) || (process.platform === 'win32' && path.parse(folder).root.length < 3)) return { why: 'The folder of the data needs its whole path, with the drive.' }
    if (folder.split(path.sep).includes('rehearsals')) return { why: 'The data of rehearsals go into a folder of this name. Choose the one above it.' }
    return { value: folder.length > path.parse(folder).root.length ? folder.replace(/[\\/]+$/, '') : folder }
  },
  ballPort (text) {
    const [, com] = /^(?:\\\\\.\\)?(com[1-9]\d{0,2})$/i.exec(text) ?? []
    if (com) return { value: com.toUpperCase() } // as Windows has it in its list
    const isDevice = text.startsWith(DEVICE) && /^[\w#$-]{1,64}$/.test(text.slice(DEVICE.length))
    return isDevice || /^\/dev(?:\/[\w:-][\w.:-]*)+$/.test(text) ? { value: text } : { why: 'This is no name of a port, such as COM12 or /dev/ttyUSB0.' }
  },
  waterOutput (text) {
    const [, card, channel] = /^\/?([\w-]{1,255})\/(ao\d{1,3})$/i.exec(text) ?? []
    return card ? { value: `${card}/${channel.toLowerCase()}` } : { why: 'An output has the name of its card and that of its channel, such as Dev1/ao0.' }
  }
}
const read = (what, text) => typeof text !== 'string' || text.includes('\0') ? { why: 'This is no text.' } : READ[what](text.trim())
/** An output of a card, such as Dev1/ao0, as it is kept, or why it cannot be one: also for a valve that is only tested (electron/valveTest.cjs) */
const readOutput = (text) => read('waterOutput', text)

/**
 *   store        keeps it (electron/stores.cjs): { dataFolder, ballPort, waterOutput }
 *   isBusy()     whether a session, a rehearsal, a flush or a test of the valve is on, or begins
 */
function createRigChoice ({ ipcMain, dialog, store, controlWindow, isControlPage, isBusy }) {
  let chosen = { dataFolder: null, ballPort: null, waterOutput: null }

  /** By the names that an experiment of v0.3 has for them, those that are chosen */
  function constants () {
    const { dataFolder, ballPort, waterOutput } = chosen, [device, channel] = waterOutput?.split('/') ?? []
    return { ...ballPort && { PORT: ballPort }, ...dataFolder && { DATA_DIR: dataFolder }, ...waterOutput && { DAQ_DEVICE: device, DAQ_CHANNEL: channel } }
  }
  const forPage = () => ({ ...chosen, constants: constants() })
  const BUSY = 'This cannot be changed while a session, a rehearsal, a flush or a test of the valve is on.'

  /** null for as in the file. It holds at once: whoever starts a session behind this gets what was chosen */
  async function choose (what, text) {
    const { value = null, why = '' } = text === null ? {} : read(what, text)
    if (why || isBusy()) return { isDone: false, why: why || BUSY, choice: forPage() }
    chosen = { ...chosen, [what]: value }
    const isKept = await store.change(kept => ({ ...kept, [what]: value })).catch(() => false)
    return { isDone: true, why: isKept ? '' : 'It holds until three-maze is closed: the disk did not take it.', choice: forPage() }
  }

  ipcMain.handle('get-rig-choice', (event) => isControlPage(event) ? forPage() : null)
  ipcMain.handle('choose-for-rig', (event, what, text) => isControlPage(event) && Object.hasOwn(READ, what) ? choose(what, text) : null)
  ipcMain.handle('choose-data-folder', async (event) => {
    if (!isControlPage(event)) return null
    if (isBusy()) return { isDone: false, why: BUSY, choice: forPage() }
    // As long as it is open its window takes no press: behind that one it could be forgotten
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow(), {
      title: 'Choose the folder of the data', ...chosen.dataFolder && { defaultPath: chosen.dataFolder }, properties: ['openDirectory', 'createDirectory']
    })
    return canceled || !filePaths.length ? { isDone: false, why: '', choice: forPage() } : choose('dataFolder', filePaths[0])
  })

  return {
    /** Reads what was chosen before. What is none, because another version has written it, or somebody by hand, is as in the file */
    async start () {
      const kept = await store.read().catch(error => { console.error('What was chosen for this computer cannot be read:', error); return {} })
      for (const what of Object.keys(READ)) {
        if (typeof kept[what] !== 'string') continue
        const { value = null, why } = read(what, kept[what])
        if (why) console.error(`${what} ${kept[what]}: ${why}`)
        chosen = { ...chosen, [what]: value }
      }
    },
    constants,
    /** As the options of the programs of the rig runtime. A rig that has nothing of the kind is left as it is there */
    options () {
      const { dataFolder, ballPort, waterOutput } = chosen
      return [...dataFolder ? [`--data-root=${dataFolder}`] : [], ...ballPort ? [`--ball-port=${ballPort}`] : [], ...waterOutput ? [`--water-output=${waterOutput}`] : []]
    }
  }
}

module.exports = { createRigChoice, readOutput }
