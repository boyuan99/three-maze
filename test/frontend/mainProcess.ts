// The app's main process without Electron: electron/main.js runs from its own text, with stand-ins for what
// Electron gives it (electronStandIn.ts), for the backend and for the server of the built pages, and
// electron/preload.cjs gives each page its functions. It opens no window and no dialog. The Python of this
// checkout checks a rig file that a test chooses, and runs a session of v1 that a test starts; nothing else starts
// a program.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { electronWith, withNothingElse } from './electronStandIn.ts'
import type { Screen, StandInWindow } from './electronStandIn.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const ELECTRON = path.join(REPO_ROOT, 'electron')
const require = createRequire(import.meta.url)

/** What electron/preload.cjs gives a page: window.electron */
export type PageApi = Record<string, (...args: any[]) => any>
type Handler = (event: object, ...args: unknown[]) => unknown

interface Options {
  /** The folder in which main.js lies as if it were electron/, with its mazes and experiments */
  checkout?: string
  screens?: Screen[]
  /** How it was started */
  mode?: 'development' | 'rig' | 'packaged'
  /** In gate mode, which only notes the windows that it is given to watch */
  gate?: boolean
  /** Another one with the same folder runs already: then this one ends at once, with the error `exit` */
  isSecond?: boolean
  /** Before the program starts */
  before?: (electron: ReturnType<typeof electronWith>) => void
  /** In the place of the rig runtime (electron/runtime.cjs) */
  startRuntime?: (options: any) => object
}

/** The checks of an experiment file, which Electron's Node reads from src/ by itself, and older ones do not */
export const loadChecks = async () => ({
  ...await import('../../src/experiment/parse.ts'), ...await import('../../src/compiler/compileExperiment.ts'), ...await import('../../src/compiler/trials.ts')
})
/** One that shows no page of the program */
const isBlack = ({ url }: StandInWindow) => url.startsWith('data:')
/** Where the pages are in rig mode; nobody serves them */
export const RIG = 'http://127.0.0.1:8785'

/** Starts the program, until its control window is there */
export async function startMain(
  userData: string, { checkout = REPO_ROOT, screens, mode = 'development', gate = false, isSecond = false, before, startRuntime }: Options = {}
) {
  const handlers = new Map<string, Handler>()
  const listen = (channel: string, handler: Handler) => { handlers.set(channel, handler) }
  const answers: Array<string | null> = []
  const buttons: Array<string | Promise<string>> = []
  const asked: Array<{ title: string, message: string, detail?: string, onEnter: string | undefined }> = []
  const opened: string[] = []
  const bin: string[] = [], held = new Set<string>()
  const over: unknown[] = []
  const watched: Array<[StandInWindow, string]> = []
  const told: unknown[] = [] // what the backend was told
  const designer = { mayClose: true, save: (_: string) => {} }
  const priorities: Array<[pid: number, priority: number]> = []
  const stand = electronWith(screens)
  before?.(stand)

  let quits = 0, isReady = false
  const switches: string[] = []
  const app = withNothingElse(Object.assign(new EventEmitter(), {
    getPath: () => userData, getGPUInfo: async () => ({ gpuDevice: [{ vendorId: 0x10de, deviceId: 1, active: true, driverVersion: '32.0' }], auxAttributes: { glRenderer: 'ANGLE', glExtensions: 'GL_A GL_B' } }), getGPUFeatureStatus: () => ({ webgl: 'enabled' }), isPackaged: mode === 'packaged', whenReady: async () => { isReady = true }, quit: () => { quits++ },
    requestSingleInstanceLock: () => !isSecond, exit: () => { throw new Error('exit') },
    commandLine: withNothingElse({ appendSwitch: (name: string) => { switches.push(name) } }),
    getAppMetrics: () => [{ type: 'Browser', pid: 11 }, { type: 'Utility', serviceName: 'network.mojom.NetworkService', pid: 12 }, { type: 'Tab', pid: 13 }]
  }))
  const electron = withNothingElse({
    ...stand,
    screen: new Proxy(stand.screen, {
      get (screen, key) {
        if (!isReady) throw new Error("The 'screen' module can't be used before the app 'ready' event")
        return Reflect.get(screen, key)
      }
    }),
    app,
    dialog: withNothingElse({
      showOpenDialog: async (window: unknown) => {
        over.push(window)
        const file = answers.shift()
        return { canceled: !file, filePaths: file ? [file] : [] }
      },
      showMessageBox: async (_: StandInWindow, options: { title: string, message: string, detail?: string, buttons: string[], defaultId: number, cancelId: number, signal?: AbortSignal }) => {
        asked.push({ title: options.title, message: options.message, detail: options.detail, onEnter: options.buttons[options.defaultId] })
        const taken = new Promise<undefined>(resolve => { options.signal?.addEventListener('abort', () => resolve(undefined)) })
        const button = await Promise.race([buttons.shift(), taken])
        return { response: button === undefined ? options.cancelId : options.buttons.indexOf(button) }
      }
    }),
    shell: withNothingElse({
      openPath: async (folder: string) => { opened.push(folder); return fs.existsSync(folder) ? '' : 'It is not there' },
      showItemInFolder: (file: string) => { opened.push(file) },
      trashItem: async (file: string) => {
        if (file !== path.resolve(file)) throw new Error('Failed to parse path') // Electron takes a path only as Windows writes it
        if (held.has(path.basename(file))) throw new Error('Failed to move item to trash')
        fs.rmSync(file, { recursive: true })
        bin.push(file)
      }
    }),
    ipcMain: { handle: listen, on: listen }
  })
  /** Says at once that it is ready, and ends when it is told anything */
  const backend = () => {
    const child = Object.assign(new EventEmitter(), {
      exitCode: null as number | null, stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), {
        end: (what: unknown) => {
          told.push(what)
          child.exitCode = 0
          child.emit('exit', 0)
        }
      })
    })
    queueMicrotask(() => child.stdout.emit('data', 'WebSocket server ready on port 8765'))
    return child
  }
  const { createDesigns } = require(path.join(ELECTRON, 'designs.cjs'))
  const modules: Record<string, object> = {
    electron,
    './designs.cjs': { createDesigns: (options: object) => createDesigns({ ...options, load: loadChecks }) },
    ...startRuntime && { './runtime.cjs': { startRuntime } },
    child_process: { spawn: backend },
    os: { ...os, setPriority: (pid: number, priority: number) => { priorities.push([pid, priority]) } },
    fs: { ...fs, existsSync: (file: string) => file.includes('.venv') || fs.existsSync(file) },
    './rigRenderer.cjs': { loadRendererDir: async () => ({}), rigRendererPort: () => 8785, serveRendererDir: async () => ({ url: RIG }) },
    './gateMode.cjs': {
      gateOptions: () => gate ? {} : null,
      createGateRecorder: () => withNothingElse({ summary: {}, watchWindow: (window: StandInWindow, role: string) => { watched.push([window, role]) } })
    },
    './designer.cjs': {
      registerDesignerIpc: ({ onSaved }: { onSaved: (file: string) => void }) => { designer.save = onSaved },
      createDesignerWindow: ({ BrowserWindow, url }: { BrowserWindow: new (options: object) => StandInWindow, url: string }) => {
        const window = new BrowserWindow({ width: 1600, height: 1000 })
        window.loadURL(url)
        return { window, mayClose: async () => designer.mayClose }
      }
    }
  }
  const imported = (name: string) => modules[name] ?? require(name.startsWith('.') ? path.join(ELECTRON, name) : name)
  const env = { NODE_ENV: mode === 'development' ? mode : undefined }
  const main = withNothingElse({ env, argv: [], platform: process.platform, cwd: () => checkout, resourcesPath: path.dirname(checkout) })
  const source = fs.readFileSync(path.join(ELECTRON, 'main.js'), 'utf8')
    .replace(/^import ([^]+?) from '(.+)'$/gm, "const $1 = imported('$2')")
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path.join(checkout, 'electron', 'main.js')).href))
    .replace(/^app\.whenReady\(\)/m, 'const started = $&')
  // It gives up on a backend that is not ready after 30 s: nobody waits for that here
  const timer = (work: () => void, ms: number) => setTimeout(work, ms).unref()
  const { started, stores, setBackend } = new Function('imported', 'process', 'console', 'setTimeout', `${source}
    return { started, stores, setBackend: (backend) => { pythonProcess = backend } }`)(imported, main, withNothingElse({}), timer)
  await started
  const [controlWindow] = stand.windows

  /** The functions of the page in a window; without one, of the control window's page */
  function page(window: StandInWindow = controlWindow!, { url }: { url?: string } = {}): PageApi {
    let api: PageApi = {}
    const { webContents } = window
    // As between two processes: what is sent is copied
    const send = (channel: string, args: unknown[]) =>
      handlers.get(channel)!({ sender: webContents, senderFrame: { url: url ?? window.url } }, ...structuredClone(args))
    const heard = new Map<unknown, (channel: string, what: unknown) => void>()
    const ipcRenderer = {
      invoke: async (channel: string, ...args: unknown[]) => structuredClone(await send(channel, args)),
      send: (channel: string, ...args: unknown[]) => { send(channel, args) },
      on: (channel: string, take: (event: object, what: unknown) => void) => {
        heard.set(take, (given, what) => { if (given === channel) take({}, what) })
        webContents.heard.push(heard.get(take))
      },
      removeListener: (_: string, take: unknown) => { webContents.heard = webContents.heard.filter((one: unknown) => one !== heard.get(take)) }
    }
    const contextBridge = { exposeInMainWorld: (_name: string, functions: PageApi) => { api = functions } }
    new Function('require', 'console', fs.readFileSync(path.join(ELECTRON, 'preload.cjs'), 'utf8'))(() => ({ contextBridge, ipcRenderer }), withNothingElse({}))
    return api
  }

  return {
    ...stand,
    /** The files that the next file dialogs give, in order; null: cancelled. And over which windows they were opened */
    answers, over,
    /** The buttons that are pressed in the next message boxes, in order; none is left: closed. And what these have asked */
    buttons, asked,
    /** The folders that were opened, and the files that were shown in theirs */
    opened,
    /** What lies in the recycle bin, and the names of files that it does not take */
    bin, held,
    /** What gate mode watches: [window, role] */
    watched,
    /** What the backend was told */
    told,
    /** Whether the scene designer lets the program quit */
    designer,
    /** It has saved this file */
    saveInDesigner: (file: string) => designer.save(file),
    control: controlWindow!,
    /** The other windows: those of the scenes, and the black one that is there after a session of v1 */
    scenes: () => stand.windows.filter(window => window !== controlWindow && !isBlack(window)),
    black: () => stand.windows.find(window => isBlack(window) && !window.isGone) ?? null,
    page,
    stores,
    app,
    /** What main.js takes for the process of the backend */
    setBackend: setBackend as (backend: object | null) => void,
    /** How often the program was told to quit */
    quits: () => quits,
    /** What Chromium was told on its command line */
    switches,
    /** Whose priority was set, and to what */
    priorities,
    /** Until what is being kept is on the disk */
    settled: () => stores.settled() as Promise<void>
  }
}
export type Main = Awaited<ReturnType<typeof startMain>>
