import { app, BrowserWindow, contentTracing, ipcMain, screen, dialog, powerSaveBlocker } from 'electron'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { loadRendererDir, rigRendererPort, serveRendererDir } from './rigRenderer.cjs'
import { createGateRecorder, gateOptions } from './gateMode.cjs'

const isDevelopment = process.env.NODE_ENV === 'development'
// Where the windows load the renderer from (plan item REN-26):
//   development  NODE_ENV=development (npm run electron:dev): the Vite dev server, with Vue's
//                development build, the HMR client and a file watcher
//   rig          a source checkout without NODE_ENV=development (npm run rig): the checkout's built
//                dist/, served on 127.0.0.1 by this process, as the e2e bench serves it. Evidence
//                sessions (the gate, its re-check, v1.0-rc sessions) run in this mode
//   packaged     an app built by electron-builder: its own dist/ (not used in phase 1)
const runMode = isDevelopment ? 'development' : app.isPackaged ? 'packaged' : 'rig'
// Read Vite port from environment variable (set by start script)
const VITE_DEV_SERVER_PORT = process.env.VITE_DEV_SERVER_PORT || '5173'
const VITE_DEV_SERVER_URL = `http://localhost:${VITE_DEV_SERVER_PORT}`
const userDataPath = app.getPath('userData')
const customScenesPath = path.join(userDataPath, 'customScenes.json')
const controlFilesPath = path.join(userDataPath, 'controlFiles.json')
const displayPreferencePath = path.join(userDataPath, 'displayPreference.json')
const thumbnailsPath = path.join(userDataPath, 'thumbnails')

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

// Gate mode (plan item REN-14; electron/gateMode.cjs): --gate on the command line or THREEMAZE_GATE=1
// records the gate bundle (a Chromium trace of the scene window, process events, GPU and rig
// information) into --gate-dir=DIR, THREEMAZE_GATE_DIR or out/gate/gate-<date-time>/. Off by default
const gateMode = gateOptions(process.argv, process.env, path.join(__dirname, '..'))

let mainWindow = null
const sceneWindows = new Map()
const sceneConfigs = new Map()
let pythonProcess = null
let backendStopping = null  // Promise while a graceful backend shutdown is in progress
let quitPromptOpen = false  // The ESC quit confirmation is showing
let detectedWsPort = null  // Dynamically detected WebSocket port
let preferredDisplayId = null
let rigRenderer = null  // rig mode: the built renderer being served (startRigRenderer)
let sceneWindowsOpening = 0  // scene windows being created, not yet in sceneWindows
let gate = null  // gate mode's recorder (startGateMode)

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 768,
    titleBarStyle: 'default',
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: join(__dirname, 'preload.cjs')
    },
    backgroundColor: '#1a1a1a'
  })

  mainWindow.setMenuBarVisibility(false)
  if (gate) gate.watchWindow(mainWindow, 'control')

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  try {
    if (isDevelopment) {
      console.log('Loading dev server URL:', VITE_DEV_SERVER_URL)
      await mainWindow.loadURL(VITE_DEV_SERVER_URL)
    } else if (runMode === 'rig') {
      await mainWindow.loadURL(`${rigRenderer.url}/`)
    } else {
      const indexHtml = join(process.resourcesPath, 'app', 'dist', 'index.html')
      console.log('Loading production file:', indexHtml)
      await mainWindow.loadFile(indexHtml)
    }
  } catch (e) {
    console.error('Failed to load main window:', e)
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Windows shutdown, restart or log off does not emit before-quit: stop the backend here instead
  mainWindow.on('session-end', () => {
    stopPythonBackend()
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape' || input.isAutoRepeat) return
    if (quitPromptOpen || backendStopping) return  // already asking, or already quitting

    // Quitting stops any running experiment, so ask first while a scene window is open
    const sceneOpen = [...sceneWindows.values()].some(window => window && !window.isDestroyed())
    if (!sceneOpen) {
      app.quit()
      return
    }
    // Not showMessageBoxSync: blocking the main process stops it from draining the backend's
    // output, and the backend stalls once the pipe is full
    quitPromptOpen = true
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Cancel', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      title: 'Experiment window open',
      message: 'A scene window is still open. Quit three-maze and stop the experiment?'
    }).then(({ response }) => {
      if (response === 1) app.quit()
    }).finally(() => {
      quitPromptOpen = false
    })
  })

  return mainWindow
}

async function createSceneWindow(sceneName) {
  console.log('Main: Creating window for:', sceneName)

  if (sceneWindows.has(sceneName)) {
    const existingWindow = sceneWindows.get(sceneName)
    if (existingWindow && !existingWindow.isDestroyed()) {
      existingWindow.focus()
      return existingWindow
    }
  }

  // Get all displays
  const displays = screen.getAllDisplays()
  const primaryDisplay = screen.getPrimaryDisplay()

  let targetDisplay
  if (preferredDisplayId !== null) {
    targetDisplay = displays.find(display => display.id === preferredDisplayId)
  }
  if (!targetDisplay) {
    targetDisplay = displays.find(display => display.id !== primaryDisplay.id) || primaryDisplay
  }

  const windowOptions = {
    width: 1024,
    height: 768,
    frame: true,
    show: false,
    fullscreen: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: join(__dirname, 'preload.cjs'),
      // Keep rendering (and the closed loop it drives) running when the window is occluded
      backgroundThrottling: false
    },
    backgroundColor: '#1a1a1a',
    titleBarStyle: 'default'
  }

  // Set window position and size for target display
  windowOptions.x = targetDisplay.bounds.x
  windowOptions.y = targetDisplay.bounds.y
  windowOptions.width = targetDisplay.bounds.width
  windowOptions.height = targetDisplay.bounds.height

  const sceneWindow = new BrowserWindow(windowOptions)
  // Gate mode: the trace starts when its page has loaded and stops when it closes
  if (gate) gate.watchWindow(sceneWindow, 'scene')

  sceneWindow.setMenuBarVisibility(false)

  sceneWindow.once('ready-to-show', () => {
    sceneWindow.setFullScreen(true)
    sceneWindow.show()
  })

  try {
    const scenePath = sceneName.startsWith('gallery_custom_') ||
      sceneName.startsWith('physics_custom_') ||
      sceneName.startsWith('serial_custom_')
      ? `scene/custom/${sceneName}`
      : `scene/${sceneName}`

    const url = isDevelopment
      ? `${VITE_DEV_SERVER_URL}/#/${scenePath}`
      : runMode === 'rig'
        ? `${rigRenderer.url}/#/${scenePath}`
        : `file://${join(__dirname, '../dist/index.html')}#/${scenePath}`

    await sceneWindow.loadURL(url)
  } catch (e) {
    console.error('Main: Failed to load scene:', e)
    sceneWindow.close()
    return null
  }

  sceneWindows.set(sceneName, sceneWindow)
  notifySceneWindows()

  // Keep the displays awake while a scene is shown: if the OS turns a monitor off,
  // the stimulus goes dark and Chromium falls back to a ~56.5 Hz timer-driven frame clock
  const displaySleepBlockerId = powerSaveBlocker.start('prevent-display-sleep')

  sceneWindow.on('closed', () => {
    console.log(`Scene window for ${sceneName} has been closed`);
    if (powerSaveBlocker.isStarted(displaySleepBlockerId)) {
      powerSaveBlocker.stop(displaySleepBlockerId)
    }
    sceneWindows.delete(sceneName)
    sceneConfigs.delete(sceneName)
    notifySceneWindows()
  })

  sceneWindow.on('close', () => {
    console.log(`Scene window for ${sceneName} is closing`)
    sceneWindows.delete(sceneName)
    sceneConfigs.delete(sceneName)
    notifySceneWindows()
  })

  return sceneWindow
}

// Whether a scene window is open or being created: the control window draws no thumbnail meanwhile
// (src/thumbnails.ts, plan item REN-7; ADR-0003 1b)
function sceneWindowOpen() {
  return sceneWindowsOpening > 0 || [...sceneWindows.values()].some(window => window && !window.isDestroyed())
}

// Tells the control window when that changes, so that it draws its missing thumbnails afterwards
function notifySceneWindows() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('scene-windows-changed', sceneWindowOpen())
}

function loadStoredScenes() {
  try {
    if (fs.existsSync(customScenesPath)) {
      const data = fs.readFileSync(customScenesPath, 'utf8')
      return JSON.parse(data)
    }
  } catch (error) {
    console.error('Error loading stored scenes:', error)
  }
  return {}
}

function saveStoredScenes(scenes) {
  try {
    fs.writeFileSync(customScenesPath, JSON.stringify(scenes, null, 2))
  } catch (error) {
    console.error('Error saving stored scenes:', error)
  }
}

function loadStoredControlFiles() {
  try {
    if (fs.existsSync(controlFilesPath)) {
      const data = fs.readFileSync(controlFilesPath, 'utf8')
      return JSON.parse(data)
    }
  } catch (error) {
    console.error('Error loading stored control files:', error)
  }
  return {}
}

function saveStoredControlFiles(controlFiles) {
  try {
    fs.writeFileSync(controlFilesPath, JSON.stringify(controlFiles, null, 2))
  } catch (error) {
    console.error('Error saving stored control files:', error)
  }
}

function loadDisplayPreference() {
  try {
    if (fs.existsSync(displayPreferencePath)) {
      const data = fs.readFileSync(displayPreferencePath, 'utf8')
      const preference = JSON.parse(data)
      preferredDisplayId = Number(preference.displayId)
    }
  } catch (error) {
    console.error('Error loading display preference:', error)
  }
}

function saveDisplayPreference(displayId) {
  try {
    const data = JSON.stringify({ displayId: Number(displayId) }, null, 2)
    fs.writeFileSync(displayPreferencePath, data)
  } catch (error) {
    console.error('Error saving display preference:', error)
  }
}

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
    loadDisplayPreference()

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
    await startPythonBackend()

    await createMainWindow()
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
// (ESC again, closing the last window) must not let Electron exit and kill it midway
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

app.on('activate', async () => {
  if (mainWindow === null) {
    await createMainWindow()
  }
})

ipcMain.on('open-scene', async (event, sceneName, sceneData) => {
  console.log('Main: Opening scene:', sceneName)

  if (sceneData) {
    // Store scene data (config and experiment file)
    // console.log('Main: Scene data:', sceneData)  // Too verbose

    // Handle both old format (just config) and new format (config + experimentFile)
    if (sceneData.config || sceneData.experimentFile) {
      // New format with config and experimentFile
      sceneConfigs.set(sceneName, sceneData)
    } else {
      // Old format - just config
      sceneConfigs.set(sceneName, { config: sceneData })
    }

    // Store custom scenes persistently (only the scene config)
    if (sceneName.startsWith('gallery_custom_') || sceneName.startsWith('physics_custom_') || sceneName.startsWith('serial_custom_')) {
      const storedScenes = loadStoredScenes()
      storedScenes[sceneName] = {
        id: sceneName,
        config: sceneData.config || sceneData
      }
      saveStoredScenes(storedScenes)
    }
  }

  // Until it is registered or has failed, the window being created counts as open: no thumbnail is
  // drawn meanwhile (sceneWindowOpen, plan item REN-7)
  sceneWindowsOpening++
  notifySceneWindows()
  try {
    await createSceneWindow(sceneName)
  } finally {
    sceneWindowsOpening--
    notifySceneWindows()
  }
})

// Expose WebSocket port to renderer
ipcMain.handle('get-ws-port', () => {
  // Return detected port or default
  return detectedWsPort || '8765'
})

// Report the display a window is on, so the renderer can check its frame clock against it
ipcMain.handle('get-window-display-info', (event) => {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return null
  const display = screen.getDisplayMatching(window.getBounds())
  const primary = screen.getPrimaryDisplay()
  return {
    id: display.id,
    label: display.label,
    displayFrequency: display.displayFrequency,
    scaleFactor: display.scaleFactor,
    bounds: display.bounds,
    isPrimary: display.id === primary.id,
    primaryDisplayFrequency: primary.displayFrequency,
    displayCount: screen.getAllDisplays().length
  }
})

ipcMain.handle('get-scene-config', async (event) => {
  const windowId = event.sender.id

  for (const [sceneName, window] of sceneWindows.entries()) {
    if (window.webContents.id === windowId) {
      const sceneData = sceneConfigs.get(sceneName)

      // Return the full scene data (config + experimentFile)
      if (sceneData && sceneData.config) {
        return {
          sceneName,
          config: sceneData.config,
          experimentFile: sceneData.experimentFile || null
        }
      } else if (sceneData) {
        // Old format - just config
        return {
          sceneName,
          config: sceneData,
          controlFile: null
        }
      }
    }
  }

  console.log('Main: No config found for window:', windowId)
  return null
})

ipcMain.handle('store-custom-scene', async (event, sceneData) => {
  const storedScenes = loadStoredScenes()
  storedScenes[sceneData.id] = sceneData
  saveStoredScenes(storedScenes)
  return true
})

ipcMain.handle('get-stored-scenes', async () => {
  return loadStoredScenes()
})

ipcMain.handle('delete-stored-scene', async (event, sceneId) => {
  const storedScenes = loadStoredScenes()
  delete storedScenes[sceneId]
  saveStoredScenes(storedScenes)
  return true
})

ipcMain.handle('store-control-file', async (event, sceneId, controlFileData) => {
  try {
    const storedControlFiles = loadStoredControlFiles()
    storedControlFiles[sceneId] = controlFileData
    saveStoredControlFiles(storedControlFiles)
    return true
  } catch (error) {
    console.error('Error storing control file:', error)
    return false
  }
})

ipcMain.handle('get-stored-control-files', async () => {
  return loadStoredControlFiles()
})

ipcMain.handle('delete-control-file', async (event, sceneId) => {
  try {
    const storedControlFiles = loadStoredControlFiles()
    delete storedControlFiles[sceneId]
    saveStoredControlFiles(storedControlFiles)
    return true
  } catch (error) {
    console.error('Error deleting control file:', error)
    return false
  }
})

const getPythonConfig = () => {
  const platform = process.platform
  const venvPath = path.join(__dirname, '../.venv')

  switch (platform) {
    case 'win32':
      return {
        interpreter: path.join(venvPath, 'Scripts', 'python.exe'),
        pip: path.join(venvPath, 'Scripts', 'pip.exe'),
        venvCommand: ['python', '-m', 'venv'],
        requirements: ['pyserial', 'numpy', 'nidaqmx']
      }
    case 'darwin':
      return {
        interpreter: path.join(venvPath, 'bin', 'python3'),
        pip: path.join(venvPath, 'bin', 'pip3'),
        venvCommand: ['python3', '-m', 'venv'],
        requirements: ['pyserial', 'numpy', 'nidaqmx']
      }
    case 'linux':
      return {
        interpreter: path.join(venvPath, 'bin', 'python3'),
        pip: path.join(venvPath, 'bin', 'pip3'),
        venvCommand: ['python3', '-m', 'venv'],
        requirements: ['pyserial', 'numpy', 'nidaqmx']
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
    if (pythonProcess) {
      pythonProcess.kill();
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    const config = getPythonConfig()
    const scriptPath = path.join(__dirname, '..')

    if (!fs.existsSync(config.interpreter)) {
      throw new Error('Python environment not found. Please run setup first.')
    }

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
        THREEMAZE_PARENT_PIPE: '1'
      }
    })
    const spawnedProcess = pythonProcess
    spawnedProcess.stdin.on('error', (error) => {
      console.error('Python backend stdin error:', error.message)
    })
    spawnedProcess.once('exit', () => {
      if (pythonProcess === spawnedProcess) pythonProcess = null
    })

    // Wait for the WebSocket server to start and capture the port
    await new Promise((resolve, reject) => {
      let serverStarted = false;

      pythonProcess.stdout.on('data', (data) => {
        const message = data.toString().trim()

        // Forward all Python stdout to console
        if (message) {
          console.log('Python:', message)
        }

        // Look for pattern: "WebSocket server ready on port 8765"
        const portMatch = message.match(/WebSocket server ready on port (\d+)/i)
        if (portMatch && !detectedWsPort) {
          const port = parseInt(portMatch[1])
          // Validate port is in reasonable range (8765-8775)
          if (port >= 8765 && port <= 8775) {
            detectedWsPort = port.toString()
            serverStarted = true
            console.log(`Python WebSocket backend ready on port ${detectedWsPort}`)
            resolve()
          }
        }

        // Fallback: old-style detection (for compatibility)
        if (message.includes('WebSocket server started') && !serverStarted) {
          detectedWsPort = '8765'  // Default port
          serverStarted = true
          resolve()
        }
      })

      pythonProcess.stderr.on('data', (data) => {
        const message = data.toString().trim()
        // Forward all Python stderr to console
        if (message) {
          console.log('Python:', message)
        }

        // Look for port in stderr too
        const portMatch = message.match(/WebSocket server ready on port (\d+)/i)
        if (portMatch && !detectedWsPort) {
          const port = parseInt(portMatch[1])
          if (port >= 8765 && port <= 8775) {
            detectedWsPort = port.toString()
            serverStarted = true
            console.log(`Python WebSocket backend ready on port ${detectedWsPort}`)
            resolve()
          }
        }
      })

      pythonProcess.on('exit', (code) => {
        console.log(`Python process exited with code ${code}`)
        if (!serverStarted) {
          reject(new Error('Python backend failed to start'))
        }
      })

      // Timeout after 30 seconds
      setTimeout(() => {
        if (!serverStarted) {
          reject(new Error('Python backend startup timeout'))
        }
      }, 30000)
    })

    console.log('Python backend started successfully')
    return true
  } catch (error) {
    console.error('Failed to start Python backend:', error)
    pythonProcess = null
    detectedWsPort = null
    throw error
  }
}


ipcMain.handle('get-displays', () => {
  const displays = screen.getAllDisplays()
  return displays.map(display => ({
    id: display.id,
    isPrimary: display.bounds.x === 0 && display.bounds.y === 0,
    bounds: display.bounds
  }))
})

ipcMain.on('set-preferred-display', (event, displayId) => {
  preferredDisplayId = Number(displayId)
  saveDisplayPreference(preferredDisplayId)

  BrowserWindow.getAllWindows().forEach(window => {
    window.webContents.send('display-changed', preferredDisplayId)
  })
})

ipcMain.handle('get-preferred-display', () => {
  return preferredDisplayId
})

// Scene-list thumbnails (src/thumbnails.ts, plan item REN-7): one PNG file per thumbnail in the
// user-data folder, named by its key (a SHA-256 the control window computes from the scene)
const THUMBNAIL_KEY = /^[0-9a-f]{64}$/
const PNG_DATA_URL = 'data:image/png;base64,'
const MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024

ipcMain.handle('get-thumbnails', async (event, keys) => {
  const found = {}
  for (const key of Array.isArray(keys) ? keys : []) {
    if (typeof key !== 'string' || !THUMBNAIL_KEY.test(key)) continue
    try {
      const png = await fs.promises.readFile(path.join(thumbnailsPath, `${key}.png`))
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
    await fs.promises.mkdir(thumbnailsPath, { recursive: true })
    const file = path.join(thumbnailsPath, `${key}.png`)
    await fs.promises.writeFile(`${file}.tmp`, png)
    await fs.promises.rename(`${file}.tmp`, file)
    return true
  } catch (error) {
    console.error('Error storing thumbnail:', error)
    return false
  }
})

ipcMain.handle('get-scene-window-state', () => ({ open: sceneWindowOpen() }))

// File dialog handlers with default paths
// A source checkout (development and rig mode) takes the working directory as its project root and
// serves public/ (rig mode: its copy in dist/); a packaged app serves its own folder
ipcMain.handle('select-maze-file', async () => {
  const fromCheckout = runMode !== 'packaged'
  const projectRoot = fromCheckout ? process.cwd() : path.join(process.resourcesPath, 'app')
  const defaultPath = fromCheckout
    ? path.join(projectRoot, 'public', 'mazes')
    : path.join(projectRoot, 'mazes')

  const result = await dialog.showOpenDialog({
    title: 'Select Maze JSON File',
    defaultPath: defaultPath,
    filters: [
      { name: 'JSON Files', extensions: ['json'] }
    ],
    properties: ['openFile']
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const filePath = result.filePaths[0]
  const fileName = path.basename(filePath)
  const content = fs.readFileSync(filePath, 'utf8')

  // Derive basePath relative to the served root so relative asset paths resolve correctly
  const servedRoot = fromCheckout
    ? path.join(projectRoot, 'public')
    : projectRoot
  const mazeDir = path.dirname(filePath)
  const relativePath = path.relative(servedRoot, mazeDir)
  const basePath = relativePath.replace(/\\/g, '/') + '/'

  return {
    name: fileName,
    path: filePath,
    basePath: basePath,
    content: content
  }
})

ipcMain.handle('select-experiment-file', async () => {
  const projectRoot = runMode !== 'packaged' ? process.cwd() : path.join(process.resourcesPath, 'app')
  const defaultPath = path.join(projectRoot, 'experiments')

  const result = await dialog.showOpenDialog({
    title: 'Select Python Experiment File',
    defaultPath: defaultPath,
    filters: [
      { name: 'Python Files', extensions: ['py'] }
    ],
    properties: ['openFile']
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const filePath = result.filePaths[0]
  const fileName = path.basename(filePath)
  const content = fs.readFileSync(filePath, 'utf8')

  return {
    name: fileName,
    path: filePath,
    content: content
  }
})


