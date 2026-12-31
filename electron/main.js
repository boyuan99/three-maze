import { app, BrowserWindow, contentTracing, ipcMain, nativeTheme, protocol, screen, shell, dialog, powerMonitor, powerSaveBlocker } from 'electron'
import { fileURLToPath, pathToFileURL } from 'url'
import { dirname, join } from 'path'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { loadRendererDir, rigRendererPort, serveRendererDir } from './rigRenderer.cjs'
import { createGateRecorder, gateOptions } from './gateMode.cjs'
import { createDesignerWindow, registerDesignerIpc } from './designer.cjs'
import { createMazeFiles, registerMazeScheme } from './mazeFiles.cjs'
import { createLibrary } from './experiments.cjs'
import { createDesigns } from './designs.cjs'
import { createRig } from './rig.cjs'
import { createRigChoice } from './rigChoice.cjs'
import { createValve } from './valve.cjs'
import { createFlush } from './flush.cjs'
import { createValveTest } from './valveTest.cjs'
import { createRigInfo } from './rigInfo.cjs'
import { createAnimals } from './animals.cjs'
import { createHandover } from './handover.cjs'
import { createBlackScreen } from './blackScreen.cjs'
import { startRuntime } from './runtime.cjs'
import { createV1Session } from './v1Session.cjs'
import { createStores, registerStoresIpc } from './stores.cjs'
import { createDiscard } from './discard.cjs'
import { createScreens } from './screens.cjs'
import { createSceneWindows } from './sceneWindows.cjs'
import { createLookWindow } from './lookWindow.cjs'
import { createResultsWindow } from './resultsWindow.cjs'
import { createControlWindow } from './controlWindow.cjs'

const isDevelopment = process.env.NODE_ENV === 'development'
// Where the windows load the renderer from (plan item REN-26):
//   development  NODE_ENV=development (npm run electron:dev): the Vite dev server, with Vue's
//                development build, the HMR client and a file watcher
//   rig          a source checkout without NODE_ENV=development (npm run rig): the checkout's built
//                dist/, served on 127.0.0.1 by this process, as the e2e bench serves it. Evidence
//                sessions (the gate, its re-check, v1.0-rc sessions) run in this mode
//   packaged     an app built by electron-builder: its own dist/ (not used in phase 1)
const runMode = isDevelopment ? 'development' : app.isPackaged ? 'packaged' : 'rig'

// Only one at a time: two would fight for the port of the ball, for the valve and for what is kept. The one that is open
// shows its window instead (below, app.whenReady). In development several checkouts run side by side
if (!isDevelopment && !app.requestSingleInstanceLock()) {
  console.log('three-maze is open already: its window comes to the front')
  app.exit()
}

// Read Vite port from environment variable (set by start script)
const VITE_DEV_SERVER_PORT = process.env.VITE_DEV_SERVER_PORT || '5173'
const VITE_DEV_SERVER_URL = `http://localhost:${VITE_DEV_SERVER_PORT}`
const userDataPath = app.getPath('userData')

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Gate mode (plan item REN-14; electron/gateMode.cjs): --gate on the command line or THREEMAZE_GATE=1
// records the gate bundle (a Chromium trace of the scene window, process events, GPU and rig
// information) into --gate-dir=DIR, THREEMAZE_GATE_DIR or out/gate/gate-<date-time>/. Off by default
const gateMode = gateOptions(process.argv, process.env, path.join(__dirname, '..'))

// What the program keeps from one start to the next (electron/stores.cjs)
const stores = createStores(userDataPath)
stores.holdQuit(app)

// The images of the mazes, also from a person's own folders (electron/mazeFiles.cjs)
registerMazeScheme(protocol)
const mazeFiles = createMazeFiles({ store: stores.mazeFolders })

let pythonProcess = null
let backendStopping = null  // Promise while a graceful backend shutdown is in progress
let detectedWsPort = null  // Dynamically detected WebSocket port
let rigRenderer = null  // rig mode: the built renderer being served (startRigRenderer)
let gate = null  // gate mode's recorder (startGateMode)
let designer = null  // the scene designer's window (openDesignerWindow)

// The address at which the pages of the program lie, in every mode; the route of a page follows behind #/
const rendererUrl = () => isDevelopment ? `${VITE_DEV_SERVER_URL}/`
  : runMode === 'rig' ? `${rigRenderer.url}/` : pathToFileURL(join(__dirname, '..', 'dist', 'index.html')).href
const pageUrl = (route) => `${rendererUrl()}#/${route}`
const preload = join(__dirname, 'preload.cjs')

// Every window has the icon of the program, also if that was not built, and runs in Electron's own exe. macOS has one for
// the whole program
if (process.platform !== 'darwin') {
  const icon = join(__dirname, process.platform === 'win32' ? 'three-maze.ico' : 'three-maze.png')
  app.on('browser-window-created', (event, window) => window.setIcon(icon))
}

// What a session shows and what opens the valve is for the control window's own page only: for no scene window, and
// for no other page that the control window can be led to
const isControlPage = (event) => control.isPage(event)
const controlWindow = () => control.window()

const screens = createScreens({ screen, BrowserWindow, ipcMain, store: stores.display, controlWindow, isControlPage })

// The windows in which a person works: the screen of the animal is never made black over one of them
const black = createBlackScreen({
  BrowserWindow, ipcMain, screen, windows: () => [controlWindow(), designer?.window, look.window(), results.window()].filter(window => window && !window.isDestroyed()), controlWindow, isControlPage
})

const scenes = createSceneWindows({
  BrowserWindow, ipcMain, screen, powerSaveBlocker, screens, controlWindow, isControlPage, pageUrl, preload, isDevelopment,
  gate: () => gate,
  keepScene: async (id, config) => {
    if (!(await stores.scenes.read())[id]) await stores.scenes.change(kept => { kept[id] = { id, config } })
  },
  onBegin: () => { for (const one of [look, results]) one.close() },
  onOver: () => results.comeNow(),
  v1: () => v1Session,
  isFlushing: () => valve.isOn() === 'flush',
  isTesting: () => valve.isOn() === 'test',
  chosenForRig: () => rigChoice.constants(),
  onShown: black.lift,
  onSubject: subject => animals.ran(subject)
})

// The windows beside the control window: the one in which one looks round a maze or a world (electron/lookWindow.cjs), and
// that of the results of a session (electron/resultsWindow.cjs)
const beside = { BrowserWindow, ipcMain, screen, screens, preload, pageUrl, controlWindow, isControlPage, running: scenes.running, onCreated: black.watch }
const look = createLookWindow({ ...beside, store: stores.look })
const results = createResultsWindow({ ...beside, nativeTheme, store: stores.results })

// The sessions of v1 (threemaze/): the rig file, the experiments of the scene designer, and the session itself, which
// has a rig runtime of its own beside the backend of v0.3
const checkout = join(__dirname, '..')
const python = () => getBackendLaunch(getPythonConfig())
// What is chosen for this computer in the place of what the experiments of v0.3 and the rig files say
const rigChoice = createRigChoice({
  ipcMain, dialog, store: stores.rigChoice, controlWindow, isControlPage, isBusy: () => scenes.running() !== null || valve.isOn() !== null
})
const rig = createRig({ ipcMain, dialog, store: stores.rig, checkout, python, options: rigChoice.options, controlWindow, isControlPage, isBusy: scenes.isShown })
const designs = createDesigns({
  ipcMain, dialog, store: stores.designs, checkout, baseFor: mazeFiles.baseFor, controlWindow, isControlPage, isDesigner: event => isDesigner(event)
})
// The valve while no session is on: water through its line before the first animal, and a test of whether it works
const valve = createValve({ app, dialog, powerMonitor, python, checkout })
const byHand = {
  ipcMain, valve, rig, options: rigChoice.options, isBusy: () => scenes.running() !== null, isControlPage,
  tell: news => controlWindow()?.webContents.send('valve-news', news)
}
createFlush(byHand)
createValveTest({ ...byHand, store: stores.valveTest })
const animals = createAnimals({ ipcMain, store: stores.animals, isControlPage })
const rigInfo = createRigInfo({ app, screen }), handover = createHandover(join(userDataPath, 'handover'))
const v1Session = createV1Session({
  app, ipcMain, dialog, powerMonitor, screen, screens, rig, rigOptions: rigChoice.options, designs, start: startRuntime, python, checkout, animals, rigInfo, handover, black,
  openStimulus: scenes.openStimulus, onOver: () => results.comeNow(), setPriority: os.setPriority, pageUrl, controlWindow, isControlPage
})
v1Session.holdQuit()

const control = createControlWindow({
  app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, store: stores.controlWindow, preload, rendererUrl, isDevelopment,
  running: scenes.running, closeStimulus: scenes.closeStimulus, quit: requestQuit, isDesigner: event => isDesigner(event),
  onCreated (window) {
    if (gate) gate.watchWindow(window, 'control')
    screens.watch(window)
    scenes.watchFront(window)
    black.watch(window)
    window.on('closed', () => {
      black.lift() // nobody could give the screen free any more, and the program would not end
      for (const one of [look, results]) one.close()
      valve.leave()
    })
    // Without its page nobody could stop what somebody has begun there
    for (const gone of ['did-navigate', 'render-process-gone']) window.webContents.on(gone, () => valve.leave())
    // Windows shutdown, restart or log off does not emit before-quit: stop the backend here instead
    window.on('session-end', () => {
      v1Session.end('Windows was shut down, or its user has logged off')
      valve.stop()
      stopPythonBackend()
    })
  }
})

registerStoresIpc({ ipcMain, stores, folder: userDataPath, isControlPage })
createDiscard({ ipcMain, records: stores.sessions, trash: file => shell.trashItem(file), isRunning: scenes.isRehearsing, isControlPage })

// Quits, unless the scene designer holds unsaved changes that the person wants to keep. Asked before
// app.quit(), because quitting stops the backend first: a cancel after that would leave the app
// running without it
async function requestQuit() {
  if (designer && !(await designer.mayClose())) return
  app.quit()
}

// The scene designer (electron/designer.cjs, docs/scene-designer.md) in a window of its own: route
// /designer of the same renderer. It is not a scene window: it shows no stimulus, does not go to the
// stimulus display and does not hold back the thumbnails
const designerFiles = registerDesignerIpc({
  ipcMain, app, dialog, BrowserWindow, projectRoot: join(__dirname, '..'),
  // The list of the control window may have it, or somebody may want it there
  onSaved: file => controlWindow()?.webContents.send('design-saved', file)
})
function openDesignerWindow(file, walk) {
  if (designer && !designer.window.isDestroyed()) {
    if (designer.window.isMinimized()) designer.window.restore()
    designer.window.focus()
    if (file) designer.open(file, walk)
    return
  }
  designer = createDesignerWindow({
    BrowserWindow, screen, files: designerFiles, preload,
    url: pageUrl(`designer${file ? `?open=${encodeURIComponent(file)}${walk ? '&walk=1' : ''}` : ''}`),
    isDark: nativeTheme.shouldUseDarkColors
  })
  designer.window.on('closed', () => { designer = null })
  scenes.watchFront(designer.window)
  black.watch(designer.window)
}
const isDesigner = ({ sender }) => Boolean(designer && !designer.window.isDestroyed() && sender === designer.window.webContents)
ipcMain.handle('open-designer', (event, options) => {
  openDesignerWindow(typeof options?.file === 'string' ? options.file : fileIn('mazes', options?.maze), options?.walk === true)
})
ipcMain.on('designer:theme', (event, dark) => { if (isDesigner(event)) designer.setTheme(dark === true) })

// Rig mode (plan item REN-26): read the checkout's built renderer into memory, hash it and serve it
// on 127.0.0.1 before any window opens, on a fixed port so that the windows' origin, and what the
// pages keep in localStorage, stay the same from one start to the next (electron/rigRenderer.cjs).
// The build kind and the dist hash go into this process's environment, which the backend inherits
// (startPythonBackend), so that the v1 runtime records them in session.json (`build`;
// threemaze/record/session.py). The e2e harness runs this function too
async function startRigRenderer(distDir) {
  const renderer = await loadRendererDir(distDir)
  const served = await serveRendererDir(renderer, { port: rigRendererPort(process.env), anyPortIfTaken: true })
  process.env.THREEMAZE_BUILD_KIND = 'rig'
  process.env.THREEMAZE_DIST_SHA256 = renderer.sha256
  process.env.THREEMAZE_BUILD_COMMIT = renderer.commit ?? ''
  if (served.portTaken) {
    console.warn(`Rig mode: port ${served.portTaken.port} is not free (${served.portTaken.code}): serving on ` +
      `${served.port} instead, so the pages do not see what they kept in localStorage at earlier starts ` +
      '(another three-maze running? THREEMAZE_RIG_PORT sets the port)')
  }
  console.log(`Rig mode: serving ${renderer.root} (${renderer.files} files, ${renderer.bytes} bytes, ` +
    `sha256 ${renderer.sha256}) at ${served.url}`)
  return {
    kind: 'rig', root: renderer.root, sha256: renderer.sha256, files: renderer.files, bytes: renderer.bytes,
    url: served.url, port_taken: served.portTaken, requests: served.requests, close: served.close
  }
}

// Gate mode (plan item REN-14): the bundle's recorder, started after the renderer is served and before
// the backend and the windows; it holds the app's quit until the trace is on disk. The e2e harness
// runs this function too
async function startGateMode(options) {
  const recorder = createGateRecorder({ app, contentTracing }, options, { log: message => console.log(message) })
  recorder.watchApp()
  recorder.holdQuit()
  recorder.summary.build = { kind: process.env.THREEMAZE_BUILD_KIND || null, dist_sha256: process.env.THREEMAZE_DIST_SHA256 || null }
  await recorder.writeGpu()
  await recorder.writeRigInfo(process.execPath, path.join(__dirname, '..'))
  console.log(`Gate mode: recording into ${recorder.dir}`)
  return recorder
}

// App initialization
app.whenReady().then(async () => {
  try {
    mazeFiles.serve(protocol)
    await Promise.all([screens.start(), rigChoice.start()])

    if (runMode === 'rig') {
      try {
        rigRenderer = await startRigRenderer(join(__dirname, '..', 'dist'))
      } catch (e) {
        console.error('Rig mode: cannot serve the built renderer:', e)
        dialog.showErrorBox('three-maze cannot start', e.message)
        app.quit()
        return
      }
    } else {
      process.env.THREEMAZE_BUILD_KIND = isDevelopment ? 'dev-server' : 'packaged'
      delete process.env.THREEMAZE_DIST_SHA256
      delete process.env.THREEMAZE_BUILD_COMMIT
    }

    if (gateMode) {
      try {
        gate = await startGateMode(gateMode)
      } catch (e) {
        // For example a folder that already holds a gate bundle, which must not be overwritten
        console.error('Gate mode: cannot record the gate bundle:', e)
        dialog.showErrorBox('three-maze cannot start in gate mode', e.message)
        app.quit()
        return
      }
    }

    // Start Python backend in both dev and production modes
    console.log('Starting Python WebSocket backend...')
    try {
      await startPythonBackend()
    } catch (e) {
      dialog.showErrorBox('three-maze cannot start', e.message)
      app.quit()
      return
    }

    await control.open()
    handover.clear() // of a program that has crashed
    rigInfo.prepare()
    // Not before: until now the backend was not ready, and the window would come by itself
    for (const event of ['second-instance', 'activate']) app.on(event, () => control.toFront())
  } catch (e) {
    console.error('Failed to initialize app:', e)
  }
})

// Ask the backend to stop its experiment (valve to 0 V, files closed) before the app exits.
// Killing the process directly would skip that cleanup on Windows.
function stopPythonBackend(timeoutMs = 4000) {
  if (backendStopping) return backendStopping
  const proc = pythonProcess
  if (!proc || proc.exitCode !== null) {
    pythonProcess = null
    return Promise.resolve()
  }

  backendStopping = new Promise(resolve => {
    const timer = setTimeout(() => {
      console.warn('Python backend did not exit in time; killing it')
      proc.kill()
      resolve()
    }, timeoutMs)
    proc.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    proc.stdin.end('shutdown')
  }).finally(() => {
    pythonProcess = null
    backendStopping = null
  })
  return backendStopping
}

// Hold every quit until the backend has stopped: a second quit while it is still cleaning up
// (closing the last window) must not let Electron exit and kill it midway
app.on('before-quit', (event) => {
  if (!pythonProcess && !backendStopping) return
  event.preventDefault()
  stopPythonBackend().finally(() => app.quit())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()  // before-quit shuts the backend down gracefully
  } else {
    stopPythonBackend()
  }
})

// Expose WebSocket port to renderer
ipcMain.handle('get-ws-port', () => {
  // Return detected port or default
  return detectedWsPort || '8765'
})

// With this the backend knows the control window as that of an operator, who can open the valve and end the session.
// Null while no backend runs
ipcMain.handle('get-operator-token', (event) => (isControlPage(event) && pythonProcess?.operatorToken) || null)

// Shows a file in its folder: one of a session, or that from which a maze was imported. Answers whether it is there. Its
// drive may take long to say so
ipcMain.handle('show-session-file', async (event, file) => {
  if (!(isControlPage(event) || results.isPage(event)) || typeof file !== 'string' || !path.isAbsolute(file)) return false
  if (!(await fs.promises.access(file).then(() => true, () => false))) return false
  shell.showItemInFolder(path.normalize(file))
  return true
})

// The folder of the experiments and that of the mazes, and what lies in them
const FOLDERS = new Map([['experiments', 'experiments'], ['mazes', path.join('public', 'mazes')]])
const folderOf = (which) => path.join(__dirname, '..', FOLDERS.get(which))
/** The file of an experiment by its name, or that of a maze by the name of the maze, which has a folder of its own or lies
 *  beside the others. null if it is not there */
function fileIn(which, name) {
  if (typeof name !== 'string' || !/^[^./\\:][^/\\:]*$/.test(name)) return null
  const names = which === 'mazes' ? [path.join(name, `${name}.json`), `${name}.json`] : [name]
  return names.map(one => path.join(folderOf(which), one)).find(file => fs.existsSync(file)) ?? null
}
// Opens one of the two, with a file in it selected if it is named and there. Answers whether it was opened
ipcMain.handle('open-folder', async (event, which, name) => {
  if (!isControlPage(event) || !FOLDERS.has(which)) return false
  const file = fileIn(which, name)
  if (!file) return await shell.openPath(folderOf(which)) === ''
  shell.showItemInFolder(file)
  return true
})

// The experiments and mazes as their files are now (electron/experiments.cjs): those of the folder that the backend
// runs in (startPythonBackend)
const library = createLibrary({ checkout, baseFor: mazeFiles.baseFor })
ipcMain.handle('get-library', async () => {
  // Those of v0.3 are there whatever becomes of the others
  const [read, all] = await Promise.all([library.read(), designs.read().catch(error => {
    console.error('The experiments of v1 cannot be listed:', error)
    return []
  })])
  return { ...read, designs: all }
})

const getPythonConfig = () => {
  const platform = process.platform
  const venvPath = path.join(__dirname, '../.venv')

  switch (platform) {
    case 'win32':
      return {
        interpreter: path.join(venvPath, 'Scripts', 'python.exe')
      }
    case 'darwin':
      return {
        interpreter: path.join(venvPath, 'bin', 'python3')
      }
    case 'linux':
      return {
        interpreter: path.join(venvPath, 'bin', 'python3')
      }
    default:
      throw new Error(`Unsupported platform: ${platform}`)
  }
}


process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error)
})

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error)
})

if (isDevelopment) {
  app.commandLine.appendSwitch('ignore-certificate-errors')
}
// When its graphics process has died three times, as with a driver that crashes, Chromium gives no page WebGL any more
// until the program is started again: every session would end at once. It takes both to go on after that
for (const limit of ['disable-gpu-process-crash-limit', 'disable-domain-blocking-for-3d-apis']) app.commandLine.appendSwitch(limit)

// How to spawn the backend so that it can still stop the experiment if Electron crashes.
// On Windows a child that is not detached is put in a kill-on-close job and dies the moment Electron
// does. A detached python.exe, however, gets a new, visible console window, so the backend runs
// detached under the venv's pythonw.exe, which has no console. Without pythonw.exe it falls back to
// a python.exe that is not detached. Elsewhere a detached backend simply sees its stdin close.
// Once the pipe breaks, the backend exits on its own within 10 s even if cleanup hangs.
const getBackendLaunch = (config) => {
  if (process.platform !== 'win32') {
    return { interpreter: config.interpreter, detached: true }
  }
  const pythonw = path.join(path.dirname(config.interpreter), 'pythonw.exe')
  if (fs.existsSync(pythonw)) {
    return { interpreter: pythonw, detached: true }
  }
  return { interpreter: config.interpreter, detached: false }
}

const startPythonBackend = async () => {
  try {
    const config = getPythonConfig()
    const scriptPath = path.join(__dirname, '..')

    if (!fs.existsSync(config.interpreter)) {
      throw new Error(`There is no Python environment (${config.interpreter}). "node setup/setup-python.js" creates it.`)
    }

    // Every web page on this computer can open a WebSocket to the backend, so it takes the steps of an operator
    // only from whoever knows this token. It is new for each backend and stands in that one's environment, not
    // in this process's, which the windows and all other programs started here inherit
    const operatorToken = crypto.randomUUID()
    detectedWsPort = null  // a backend that is started again may get another

    // Start the Python WebSocket backend
    const launch = getBackendLaunch(config)
    pythonProcess = spawn(launch.interpreter, ['-m', 'backend.src.main'], {
      cwd: scriptPath,
      // stdin stays open as a control pipe: the backend shuts down gracefully when it reads
      // "shutdown" or when the pipe breaks because Electron died
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: launch.detached,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',  // Disable Python output buffering
        PYTHONIOENCODING: 'utf-8',  // Else Windows gives the pipes its own, and a line in another script is lost
        THREEMAZE_PARENT_PIPE: '1',
        THREEMAZE_OPERATOR_TOKEN: operatorToken
      }
    })
    pythonProcess.operatorToken = operatorToken
    const spawnedProcess = pythonProcess
    spawnedProcess.stdin.on('error', (error) => {
      console.error('Python backend stdin error:', error.message)
    })
    spawnedProcess.once('exit', () => {
      if (pythonProcess === spawnedProcess) pythonProcess = null
    })

    // Wait for the WebSocket server to start and capture the port
    await new Promise((resolve, reject) => {
      let lastLines = []  // of what the backend writes, until it is ready
      const fail = (reason) => reject(new Error([`The Python backend ${reason}.\n`, ...lastLines].join('\n')))

      const onOutput = (data) => {
        const message = data.toString().trim()
        if (!message) return

        // Forward all Python output to console
        console.log('Python:', message)
        if (detectedWsPort) return
        lastLines = [...lastLines, ...message.split(/\r?\n/)].slice(-15)

        // Look for pattern: "WebSocket server ready on port 8765"
        const portMatch = message.match(/WebSocket server ready on port (\d+)/i)
        if (portMatch) {
          const port = parseInt(portMatch[1])
          // Validate port is in reasonable range (8765-8775)
          if (port >= 8765 && port <= 8775) {
            detectedWsPort = port.toString()
            console.log(`Python WebSocket backend ready on port ${detectedWsPort}`)
            resolve()
          }
        }
      }
      pythonProcess.stdout.on('data', onOutput)
      pythonProcess.stderr.on('data', onOutput)

      pythonProcess.on('exit', (code) => {
        console.log(`Python process exited with code ${code}`)
      })
      pythonProcess.on('error', (error) => {
        console.error('Python process error:', error.message)
        fail(`cannot be run: ${error.message}`)
      })
      pythonProcess.on('close', (code) => fail(`exited with code ${code}`))  // after its last output
      setTimeout(() => fail('was not ready after 30 s'), 30000)
    })

    console.log('Python backend started successfully')
    return true
  } catch (error) {
    console.error('Failed to start Python backend:', error)
    throw error
  }
}


// File dialog handlers with default paths
// A source checkout (development and rig mode) takes the working directory as its project root, a
// packaged app its own folder
ipcMain.handle('select-maze-file', async () => {
  const fromCheckout = runMode !== 'packaged'
  const projectRoot = fromCheckout ? process.cwd() : path.join(process.resourcesPath, 'app')
  const defaultPath = fromCheckout
    ? path.join(projectRoot, 'public', 'mazes')
    : path.join(projectRoot, 'mazes')

  // Experiments of the scene designer too: the page makes a maze of each of their worlds
  // (src/services/mazeText.ts). As long as it is open its window takes no press: behind that one it could be forgotten,
  // and the page could begin a session meanwhile
  const result = await dialog.showOpenDialog(controlWindow(), {
    title: 'Select a maze or an experiment',
    defaultPath: defaultPath,
    filters: [
      { name: 'Mazes and experiments (JSON)', extensions: ['json'] }
    ],
    properties: ['openFile']
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const filePath = result.filePaths[0]
  const fileName = path.basename(filePath)
  const content = await fs.promises.readFile(filePath, 'utf8')

  return {
    name: fileName,
    path: filePath,
    // Relative asset paths resolve against the maze's own folder, wherever that is
    basePath: mazeFiles.baseFor(path.dirname(filePath)),
    content: content
  }
})
