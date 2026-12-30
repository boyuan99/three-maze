'use strict'
// The scene designer's side of Electron's main process (docs/scene-designer.md): its window, and the
// file handlers behind window.electron.designer (electron/preload.cjs). electron/main.js uses both;
// the visual harness (test/designer/shoot-main.cjs) uses the handlers with scripted dialogs, so what
// the harness exercises is what the app runs.
//
// Its own window, not a page of the control window: both are used side by side, and each has its own work to
// lose. A scene window (full screen on the stimulus display, tracked so that no thumbnail is drawn meanwhile) is
// something else again.
//
// What the page may do with files, and no more:
// - read and write experiment files (*.json) and their sidecars (*.designer.json) by absolute paths;
// - read and write image files inside such a file's folder, by relative paths (ADR-0005 F9): never
//   above it, never another kind of file. A link in the folder is followed: a person put it there;
// - write a v0 maze folder or a plan drawing where a save dialog points.
// The page asks only for files that a person chose in a dialog, dropped on the window or finds in the
// list of recent ones. Nothing here checks that: the page is the program's own, it shows no foreign
// page and cannot go to one (createDesignerWindow), and it has no Node.
//
// Files are written to a temporary name and renamed, so that a crash leaves the old file, not half of
// the new one. A file changed on disk since it was read is not overwritten without asking.
//
// The page can die, hang or be loaded anew while it holds work that is not saved. Its drafts are on
// disk by then (src/designer/app/model.ts); here it is made sure that the window can still be closed
// and the program quit, whatever the page does.
//
// No side effects on require.
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.exr': 'image/x-exr' }
const MAX_TEXT_BYTES = 32 * 1024 * 1024
const MAX_IMAGE_BYTES = 128 * 1024 * 1024
const MAX_RECENT = 12
const MAX_CHOSEN = 50
/** How long a drive may take to say whether a file is there, ms */
const ANSWER_MS = 700
/** A page that has not answered for so long hangs, ms */
const HANGS_MS = 2000
const MAX_DRAFT_BYTES = 64 * 1024 * 1024

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
const sidecarPath = (file) => `${file.replace(/(\.experiment)?\.json$/i, '')}.designer.json`

/** An asset path of an experiment file (ADR-0005 F9) resolved in its folder; throws if it leads out of it */
function assetFile (folder, relative) {
  if (typeof relative !== 'string' || relative === '' || relative.length > 500) throw new Error('not an asset path')
  if (/[\\:*?"<>|\u0000-\u001f]/.test(relative) || path.posix.isAbsolute(relative)) {
    throw new Error(`"${relative}" is not a relative path with forward slashes`)
  }
  if (relative.split('/').some(part => part === '..' || part === '.' || part === '')) {
    throw new Error(`"${relative}" leads out of the experiment's folder`)
  }
  const type = IMAGE_TYPES[path.extname(relative).toLowerCase()]
  if (!type) throw new Error(`"${relative}" is not a PNG, JPEG, WebP or EXR image`)
  return { file: path.join(folder, ...relative.split('/')), type }
}

/** Refuses anything that is not the absolute path of a .json file */
function experimentFile (file) {
  const refuse = () => { throw new Error('not the path of an experiment file (*.json)') }
  if (typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json') refuse()
  const target = path.normalize(file)
  // On Windows neither a device (\\.\pipe\x.json) nor a hidden stream of another file (notes.txt:x.json)
  if (path.sep === '\\' && (/^\\\\[.?]\\/.test(target) || target.slice(path.parse(target).root.length).includes(':'))) refuse()
  return target
}

const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

/** What went wrong with a file, in words: a system error's own text names calls and temporary files */
const SYSTEM_ERRORS = {
  ENOENT: 'the file or its folder is not there',
  EACCES: 'access was denied. The file or its folder may be protected, or in use by another program',
  EPERM: 'access was denied. The file or its folder may be protected, or in use by another program',
  EBUSY: 'another program is using the file',
  ENOSPC: 'the disk is full',
  EROFS: 'the disk is write-protected',
  EISDIR: 'that is a folder, not a file',
  ENAMETOOLONG: 'the name is too long',
  EIO: 'the disk or the network does not answer',
  UNKNOWN: 'the disk or the network does not answer' // a Windows error that Node has no name for
}
const inWords = (error) => SYSTEM_ERRORS[error?.code] ?? (error?.message || String(error))

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** Whether a file is there. The program goes on meanwhile: a share that is away takes half a minute to answer */
const exists = (file) => fs.promises.access(file).then(() => true, () => false)

/**
 * Puts a finished file in the place of another. On Windows that fails while a virus scanner or a
 * program that keeps folders in step (OneDrive) has the old one open, which takes moments.
 */
async function replace (temporary, file) {
  for (let wait = 10; ; wait *= 2) {
    try {
      return await fs.promises.rename(temporary, file)
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || wait > 640) throw error
      await sleep(wait)
    }
  }
}

let written = 0

/** Writes a file under a temporary name and renames it into place */
async function writeWhole (file, data) {
  // What a link leads to is written, or the link would become a file of its own and the other stay as it was
  const isLink = await fs.promises.lstat(file).then(stats => stats.isSymbolicLink(), () => false)
  if (isLink) file = await fs.promises.realpath(file).catch(() => file)
  const folder = path.dirname(file)
  await fs.promises.mkdir(folder, { recursive: true })
  // A short name of its own: the file's may already be as long as names can be
  const temporary = path.join(folder, `~${process.pid}-${++written}.tmp`)
  try {
    // On the disk before it takes the old one's place, or a power cut could leave an empty file there
    await fs.promises.writeFile(temporary, data, { flush: true })
    await replace(temporary, file)
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** The bytes of a file, or null if there is none */
async function readIfThere (file) {
  try {
    return await fs.promises.readFile(file)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** A file name made of what every file system takes */
const safeName = (text, fallback) =>
  String(text ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 100) || fallback

/**
 * Registers the handlers. Everything of Electron is passed in: ipcMain, app, dialog and BrowserWindow,
 * with the folder the open dialog starts in; onSaved(file) hears of every experiment that was saved. Returns
 * what electron/main.js needs of it.
 */
function registerDesignerIpc ({ ipcMain, app, dialog, BrowserWindow, projectRoot, onSaved = () => {} }) {
  const userData = app.getPath('userData')
  const recentFile = path.join(userData, 'designerRecent.json')
  const draftsDir = path.join(userData, 'designerDrafts')
  /** Windows names no Documents folder that is not there, for example because it lies on a drive that is away */
  const documents = () => { try { return app.getPath('documents') } catch { return app.getPath('home') } }
  const startFolder = () => {
    const mazes = path.join(projectRoot, 'public', 'mazes')
    return fs.existsSync(mazes) ? mazes : documents()
  }
  const windowOf = (event) => BrowserWindow.fromWebContents(event.sender)
  // The page learns of a failure from a value, not from Electron's wrapped exception text
  const handle = (channel, work) => ipcMain.handle(channel, async (event, ...args) => {
    try {
      return { ok: true, value: await work(event, ...args) }
    } catch (error) {
      return { ok: false, error: inWords(error) }
    }
  })

  const placeOf = (file) => ({ path: file, name: path.basename(file), folder: path.dirname(file) })
  /** What ships with the program stays as it is: whoever saves it is asked where to */
  const shipped = path.join(projectRoot, 'public', 'experiments') + path.sep
  const isShipped = (file) => samePath(file.slice(0, shipped.length), shipped)

  async function readExperiment (file) {
    const target = experimentFile(file)
    const { size } = await fs.promises.stat(target)
    if (size > MAX_TEXT_BYTES) throw new Error(`the file is ${Math.round(size / 1048576)} MB: too large for an experiment file`)
    // As bytes: the page knows which of them are text (src/designer/files/text.ts)
    const bytes = await fs.promises.readFile(target)
    // Without its sidecar an experiment is whole: one that cannot be read is no reason not to open it
    const sidecar = await readIfThere(sidecarPath(target)).catch(() => null)
    return { ...placeOf(target), bytes, sha256: sha256(bytes), sidecar, isShipped: isShipped(target) }
  }

  let lastDone = Promise.resolve()
  /**
   * What is done with the list of recent files and with the drafts is done one after the other. Of two changes of the
   * list none is lost; and a draft that is removed while its writing waits for another program (replace()) is gone.
   */
  function inTurn (work) {
    const own = lastDone.then(work)
    lastDone = own.catch(() => {})
    return own
  }

  // ---- recent files ----

  async function readRecent () {
    try {
      const list = JSON.parse(await fs.promises.readFile(recentFile, 'utf8'))
      return Array.isArray(list) ? list.filter(entry => entry && typeof entry.path === 'string') : []
    } catch {
      return []
    }
  }

  /** What each drive or share was asked last: it answers one question after the other, on one thread */
  const asked = new Map()
  /** Whether a file is there; null if its drive does not say so soon: nobody waits for one that is away */
  function isThere (file) {
    const { root } = path.parse(file)
    const answer = (asked.get(root) ?? Promise.resolve()).then(() => exists(file))
    asked.set(root, answer)
    return Promise.race([answer, sleep(ANSWER_MS).then(() => null)])
  }

  /** `missing` is null where the drive has not answered: it may only be slow to wake up */
  async function listRecent () {
    return Promise.all((await readRecent()).map(async (entry) => {
      const there = await isThere(entry.path)
      return { ...entry, missing: there === null ? null : !there }
    }))
  }

  const changeRecent = (edit) => inTurn(async () => writeWhole(recentFile, JSON.stringify(edit(await readRecent()), null, 2)))

  /** Where a person's experiments are: beside the last one that is still there */
  async function workFolder (otherwise) {
    const last = (await listRecent()).find(entry => entry.missing === false)
    return last ? path.dirname(last.path) : otherwise
  }

  handle('designer:recent', () => listRecent())
  /** Puts a file at the top of the list; plan is a small drawing of the maze (SVG text) */
  handle('designer:recent-add', async (event, { path: file, title, plan }) => {
    const target = experimentFile(file)
    const entry = {
      path: target, title: String(title ?? '').slice(0, 200), openedAt: new Date().toISOString(),
      plan: typeof plan === 'string' && plan.length < 200000 ? plan : null
    }
    await changeRecent(list => [entry, ...list.filter(other => !samePath(other.path, target))].slice(0, MAX_RECENT))
  })
  handle('designer:recent-remove', (event, file) => changeRecent(list => list.filter(entry => entry.path !== file)))

  // ---- opening and saving ----

  handle('designer:open', async (event) => {
    const result = await dialog.showOpenDialog(windowOf(event), {
      title: 'Open an experiment or a v0 maze', defaultPath: await workFolder(startFolder()), properties: ['openFile'],
      filters: [{ name: 'Experiments and v0 mazes', extensions: ['json'] }]
    })
    return result.canceled || !result.filePaths.length ? null : readExperiment(result.filePaths[0])
  })
  handle('designer:open-path', (event, file) => readExperiment(file))

  /**
   * Which images the file needs in its folder and does not have there: `write` holds bytes, `copy` paths
   * under `from`, with the size of what the page shows of each. Nothing is written yet. `taken` has a free
   * name for each whose place another picture has: another experiment of the folder shows that one, and must
   * go on showing it. `changed`: those that are not what the page shows, because another program has written them.
   */
  async function planAssets (folder, { write = {}, copy = {}, from = null } = {}) {
    // A path written by hand that no image here can have is missing like any other: it keeps nobody from saving
    const imageAt = (at, relative) => {
      try {
        return assetFile(at, relative).file
      } catch {
        return null
      }
    }
    const names = new Set([...Object.keys(write), ...Object.keys(copy)].map(name => name.toLowerCase()))
    const place = [], missing = [], changed = [], taken = {}
    const plan = async (relative, bytes) => {
      const target = assetFile(folder, relative).file, there = await readIfThere(target)
      if (there?.equals(bytes)) return
      if (!there) {
        place.push([target, bytes])
        return
      }
      const { dir, name, ext } = path.posix.parse(relative)
      for (let n = 2; !taken[relative]; n++) {
        const free = path.posix.join(dir, `${name}-${n}${ext}`)
        if (names.has(free.toLowerCase())) continue
        // An earlier save may have brought this picture here already, under the name it was given then
        const other = await readIfThere(assetFile(folder, free).file)
        if (other && !other.equals(bytes)) continue
        names.add(free.toLowerCase())
        taken[relative] = free
      }
    }
    for (const [relative, bytes] of Object.entries(write)) {
      if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`"${relative}" is larger than ${MAX_IMAGE_BYTES / 1048576} MB`)
      await plan(relative, Buffer.from(bytes))
    }
    const isElsewhere = from && path.resolve(from) !== path.resolve(folder)
    for (const [relative, shown] of Object.entries(copy)) {
      const source = imageAt(isElsewhere ? from : folder, relative)
      const size = source && await fs.promises.stat(source).then(stats => stats.size, () => null)
      if (size === null) {
        missing.push(relative)
        continue
      }
      if (shown !== null && shown !== size) changed.push(relative)
      if (isElsewhere) await plan(relative, await fs.promises.readFile(source))
    }
    return { place, missing, changed, taken }
  }

  async function mayReplace (event, file) {
    const { response } = await dialog.showMessageBox(windowOf(event), {
      type: 'question', buttons: ['Cancel', 'Replace'], defaultId: 0, cancelId: 0, title: 'Replace the file?',
      message: `${path.basename(file)} is already in ${path.dirname(file)}.`, detail: 'Replacing it cannot be undone.'
    })
    return response === 1
  }

  /**
   * Writes the experiment, or nothing at all if some of its images have to be called otherwise: { taken, path }.
   * With the last of its unsaved work (isAll) the draft of the page goes, too: the page may die before it
   * takes that away itself, and what is saved must not be offered as work that is not.
   */
  async function save (event, target, { text, sidecar, assets, isAll }) {
    if (typeof text !== 'string') throw new Error('nothing to save')
    const { place, missing, changed, taken } = await planAssets(path.dirname(target), assets)
    if (Object.keys(taken).length) return { taken, path: target }
    for (const [file, bytes] of place) await writeWhole(file, bytes)
    await writeWhole(target, text)
    // The experiment is whole without its sidecar, and saved: the page says what is not
    const notBeside = await writeWhole(sidecarPath(target), sidecar).then(() => null, inWords)
    if (isAll && !notBeside) await dropDraft(event.sender.id)
    onSaved(target)
    return { ...placeOf(target), sha256: sha256(text), missing, changed, notBeside }
  }

  /** known: the SHA-256 of what the page last read or wrote; a different one on disk is a conflict */
  handle('designer:save', async (event, { path: file, known, ...content }) => {
    const target = experimentFile(file)
    const now = await readIfThere(target)
    if (now !== null && known && sha256(now) !== known) return { conflict: true }
    return save(event, target, content)
  })
  /** `path`: where a person has chosen to save already, when the page asks again with other names for images */
  handle('designer:save-as', async (event, { suggested, folder, path: before, ...content }) => {
    if (before) return save(event, experimentFile(before), content)
    const name = `${safeName(suggested, 'experiment').replace(/(\.experiment)?\.json$/i, '')}.experiment.json`
    const start = folder && await isThere(folder) ? folder : await workFolder(documents())
    const result = await dialog.showSaveDialog(windowOf(event), {
      title: 'Save the experiment', defaultPath: path.join(start, name),
      // The whole ending: Windows adds it to a name that is typed, and asks before that file is replaced
      filters: [{ name: 'Experiment', extensions: ['experiment.json'] }]
    })
    if (result.canceled || !result.filePath) return null
    if (/\.json$/i.test(result.filePath)) return save(event, experimentFile(result.filePath), content)
    // The dialog has asked about the name as it was typed, not about this one
    const file = `${result.filePath}.experiment.json`
    if (await exists(file) && !(await mayReplace(event, file))) return null
    return save(event, experimentFile(file), content)
  })

  // ---- images ----

  handle('designer:asset-read', async (event, file, relative) => {
    const { file: target, type } = assetFile(path.dirname(experimentFile(file)), relative)
    const { size } = await fs.promises.stat(target).catch((error) => {
      throw error.code === 'ENOENT' ? new Error('it is not in the folder of the experiment') : error
    })
    if (size > MAX_IMAGE_BYTES) throw new Error(`it is larger than ${MAX_IMAGE_BYTES / 1048576} MB`)
    return { bytes: await fs.promises.readFile(target), type }
  })
  /** Lets a person choose images; returns their names and bytes for the page to place */
  handle('designer:asset-choose', async (event, { sky = false } = {}) => {
    const result = await dialog.showOpenDialog(windowOf(event), {
      title: sky ? 'Choose a sky (equirectangular EXR)' : 'Choose images', properties: sky ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [sky ? { name: 'EXR image', extensions: ['exr'] } : { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (result.canceled) return []
    if (result.filePaths.length > MAX_CHOSEN) throw new Error(`more than ${MAX_CHOSEN} images cannot be added at once`)
    return Promise.all(result.filePaths.map(async (file) => {
      const type = IMAGE_TYPES[path.extname(file).toLowerCase()]
      if (!type) throw new Error(`${path.basename(file)} is not a PNG, JPEG, WebP or EXR image`)
      const { size } = await fs.promises.stat(file)
      if (size > MAX_IMAGE_BYTES) throw new Error(`${path.basename(file)} is larger than ${MAX_IMAGE_BYTES / 1048576} MB`)
      return { name: path.basename(file), type, bytes: await fs.promises.readFile(file) }
    }))
  })

  // ---- exports ----

  /** A v0 maze as its own folder: <chosen folder>/<name>/<name>.json with its images */
  handle('designer:export-v0', async (event, { name, text, assets }) => {
    const result = await dialog.showOpenDialog(windowOf(event), {
      title: 'Choose a folder for the v0 maze', defaultPath: startFolder(), properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths.length) return null
    const base = safeName(name, 'maze').replace(/\s+/g, '_')
    const folder = path.join(result.filePaths[0], base)
    const file = path.join(folder, `${base}.json`)
    const { place, taken } = await planAssets(folder, assets)
    // Other pictures of the same names belong to what is replaced, or to something else that lies there
    const others = Object.keys(taken).map(name => [assetFile(folder, name).file, Buffer.from(assets.write[name])])
    const old = await exists(file) ? file : others[0]?.[0]
    if (old && !(await mayReplace(event, old))) return null
    for (const [target, bytes] of [...place, ...others]) await writeWhole(target, bytes)
    await writeWhole(file, text)
    return { path: file }
  })
  handle('designer:save-drawing', async (event, { name, svg, png }) => {
    const result = await dialog.showSaveDialog(windowOf(event), {
      title: 'Save the plan drawing', defaultPath: path.join(documents(), `${safeName(name, 'plan')}.svg`),
      filters: [{ name: 'SVG drawing', extensions: ['svg'] }, { name: 'PNG image', extensions: ['png'] }]
    })
    if (result.canceled || !result.filePath) return null
    const asPng = /\.png$/i.test(result.filePath)
    await writeWhole(result.filePath, asPng ? Buffer.from(png) : svg)
    return { path: result.filePath }
  })

  // ---- drafts: what was not saved when the window or the computer went away ----

  /** The draft of each window's page, and the windows that close with their work saved or given up: it needs none */
  const draftOf = new Map()
  const closing = new Set()
  const removeDraft = (file) => inTurn(() => fs.promises.rm(file, { force: true }))
  /** Takes the draft of a page away; one that is held by another program is offered once more, which does no harm */
  async function dropDraft (id) {
    const file = draftOf.get(id)
    draftOf.delete(id)
    if (file) await removeDraft(file).catch(() => {})
  }
  const draftFile = (id) => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{8,64}$/.test(id)) throw new Error('not a draft id')
    return path.join(draftsDir, `${id}.json`)
  }
  handle('designer:draft-write', async (event, id, draft) => {
    const file = draftFile(id)
    const data = JSON.stringify(draft)
    if (data.length > MAX_DRAFT_BYTES) throw new Error('the draft is too large')
    if (closing.has(event.sender.id)) return
    draftOf.set(event.sender.id, file)
    await inTurn(() => writeWhole(file, data))
  })
  handle('designer:draft-remove', async (event, id) => {
    const file = draftFile(id)
    if (draftOf.get(event.sender.id) === file) draftOf.delete(event.sender.id)
    await removeDraft(file)
  })
  handle('designer:draft-list', () => inTurn(async () => {
    const drafts = []
    for (const name of await fs.promises.readdir(draftsDir).catch(() => [])) {
      if (!/^[a-z0-9-]{8,64}\.json$/.test(name)) continue
      try {
        drafts.push({ id: name.slice(0, -5), ...JSON.parse(await fs.promises.readFile(path.join(draftsDir, name), 'utf8')) })
      } catch {
        // half-written or damaged: nothing to recover from it
      }
    }
    return drafts
  }))

  // ---- the size of the interface ----

  /** The size that each page has asked for, by the id of the page */
  const wanted = new Map()
  /**
   * 1 is 100 %. A window that is too narrow for the size asked for has the one it has room for, or the list
   * and the data sheet would leave nothing of the drawing between them. The window buttons over the title
   * bar grow with it.
   */
  function applyScale (page) {
    const window = BrowserWindow.fromWebContents(page)
    const scale = Math.min(wanted.get(page.id), Math.max(1, window.getContentBounds().width / LEAST_WIDTH))
    page.setZoomFactor(scale)
    try {
      window.setTitleBarOverlay({ height: Math.floor(BAR_HEIGHT * scale) })
    } catch {
      // a window with an ordinary title bar (the harness, macOS)
    }
  }
  handle('designer:scale', (event, factor) => {
    const page = event.sender
    if (!wanted.has(page.id)) windowOf(event).on('resize', () => { if (!page.isDestroyed()) applyScale(page) })
    wanted.set(page.id, Math.min(2, Math.max(0.75, Number(factor) || 1)))
    applyScale(page)
  })

  // ---- closing ----

  // What each designer window last said about itself: whether it holds unsaved changes, the title of the
  // experiment, and whether that has a file
  const states = new Map()
  handle('designer:state', (event, { dirty, hasFile, title }) => {
    states.set(event.sender.id, { dirty: !!dirty, hasFile: !!hasFile, title: String(title).slice(0, 200) })
  })

  /**
   * Asks something of a page (`send` does) and gives its answer, or true if it has none to give; undefined if none
   * comes within `wait` ms or, without that, before the page dies, hangs or is loaded anew.
   */
  function answerOf (page, send, reply, wait) {
    return new Promise((resolve) => {
      if (page.isDestroyed() || page.isCrashed()) return resolve()
      const silent = wait ? [] : ['render-process-gone', 'unresponsive', 'did-navigate', 'destroyed']
      const answered = (event, answer) => { if (event.sender.id === page.id) end(answer ?? true) }
      const none = () => end()
      const end = (answer) => {
        clearTimeout(late)
        ipcMain.removeListener(reply, answered)
        for (const event of silent) page.removeListener(event, none)
        resolve(answer)
      }
      const late = wait && setTimeout(none, wait)
      ipcMain.on(reply, answered)
      for (const event of silent) page.on(event, none)
      send()
    })
  }

  /** Has the page leave the field in which somebody types; undefined if it does not answer */
  const settle = (page, wait) => answerOf(page, () => page.send('designer:settle'), 'designer:settled', wait)

  async function ask (window) {
    const page = window.webContents
    // One that has not said anything yet, or is gone, holds nothing
    if (!states.has(page.id)) return true
    // What is being typed in a field belongs to the experiment as soon as the field is left. Closing leaves
    // it, and the page says anew what is unsaved; one that does not answer soon is taken at its last word
    await settle(page, ANSWER_MS)
    const { dirty, title, hasFile } = states.get(page.id) ?? {}
    if (!dirty || window.isDestroyed()) return true
    if (window.isMinimized()) window.restore()
    window.focus()
    const [message, detail] = hasFile
      ? [`Save the changes to ${title}?`, "If you don't save, the changes since the last save are lost."]
      : [`Save ${title}?`, "It is in no file yet. If you don't save it, all of it is lost."]
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true, title: 'Unsaved changes',
      message, detail
    })
    // The page may open the save dialog for a new file, and that takes as long as it takes
    const may = response === 0
      ? await answerOf(page, () => page.send('designer:save-for-closing'), 'designer:saved-for-closing') : response === 1
    if (!may) return false
    closing.add(page.id)
    // Saved, or given up on purpose: the start screen must not offer it again. But a page that hangs cannot save:
    // to close it was the only way out, and its draft stays
    if (response === 0 || await settle(page, HANGS_MS)) await dropDraft(page.id)
    return true
  }

  /** The question that is open in each window: whoever asks meanwhile gets the same answer */
  const questions = new Map()

  /** Asks about unsaved changes; true if the window may go */
  function mayClose (window) {
    if (window.isDestroyed()) return Promise.resolve(true)
    const { id } = window.webContents
    if (!questions.has(id)) questions.set(id, ask(window).finally(() => questions.delete(id)))
    return questions.get(id)
  }

  /**
   * The page of a window is gone, with everything it knew. Gives what became of its unsaved work: 'kept'
   * as a draft, 'lost', or 'none' if there was none. That it was closing stays: a draft may still be on its
   * way to the disk.
   */
  function forget (id) {
    const work = !states.get(id)?.dirty ? 'none' : draftOf.has(id) ? 'kept' : 'lost'
    states.delete(id)
    draftOf.delete(id)
    return work
  }

  const AFTER_A_CRASH = {
    kept: 'What was not saved is kept, up to the last few seconds: when the designer is open again, '
      + '"Not saved yet" on its first page brings it back.',
    lost: 'The changes since the last save are lost: there was no copy of them yet.',
    none: 'Everything was saved.'
  }
  /** Says that the page has died, and what became of the work in it (forget()); whether to load it again */
  async function askAfterCrash (window, work) {
    const away = new AbortController() // the window can go meanwhile, when the program quits
    const close = () => away.abort()
    window.once('closed', close)
    const { response } = await dialog.showMessageBox(window, {
      signal: away.signal, type: 'error', buttons: ['Open it again', 'Close'], defaultId: 0, cancelId: 1, noLink: true, title: 'Scene designer',
      message: 'The scene designer has stopped working.', detail: AFTER_A_CRASH[work]
    })
    window.removeListener('closed', close)
    return response === 0
  }

  return { mayClose, forget, askAfterCrash }
}

/** The page's title bar without its rule, CSS pixels (--bar in src/designer/ui/tokens.css) */
const BAR_HEIGHT = 43
/** The width the interface needs, CSS pixels: the list, the data sheet and a drawing between them */
const LEAST_WIDTH = 860
/** The page's own colour, --page in src/designer/ui/tokens.css */
const pageColor = (dark) => dark ? '#131211' : '#FBFBFA'
/**
 * The ground and the signs of the window buttons. The page shows through under them, whatever it has there;
 * walk mode, whose picture reaches up to them, draws them a ground (src/designer/ui/walk/WalkScreen.vue).
 */
const overlayColors = (dark) => ({ color: '#00000000', symbolColor: dark ? '#EDEBE6' : '#2F3437' })

/** The window is shown when its page is there, but no later than this, ms: a page that fails is seen, too */
const SHOW_AFTER_MS = 1000
/**
 * Resolves in the page when it is laid out in its own fonts: laying it out asks for them, and what
 * comes with the first answers of the server (the ready-made designs) asks for more. No animation
 * frames: a window that has not been shown yet stops drawing them after a few.
 */
const LAID_OUT = `(async () => {
  for (let round = 0; round < 3; round++) {
    await new Promise(resolve => setTimeout(resolve, 20))
    document.body.getBoundingClientRect()
    await document.fonts.ready
  }
})()`

/** Shortcuts of the program's hidden menu that would throw away what is not saved, or zoom past the page's own sizes */
const RELOAD_OR_ZOOM = /^(?:r|KeyR|0|Digit0|Numpad0|\+|=|Equal|NumpadAdd|-|_|Minus|NumpadSubtract)$/i

/**
 * The designer's window. The title bar is the page's own top bar; Windows draws the window buttons
 * over its right end (titleBarOverlay), in the page's colours.
 */
function createDesignerWindow ({ BrowserWindow, url, preload, files, screen, isDark }) {
  // On the display of the window it is opened from
  const from = BrowserWindow.getFocusedWindow()
  const { workArea: area } = from ? screen.getDisplayMatching(from.getBounds()) : screen.getPrimaryDisplay()
  const width = Math.min(1600, Math.round(area.width * 0.92))
  const height = Math.min(1000, Math.round(area.height * 0.92))
  const window = new BrowserWindow({
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Scene designer',
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { ...overlayColors(isDark), height: BAR_HEIGHT } }),
    backgroundColor: pageColor(isDark),
    // Chromium zooms every page of one origin together: the size of this interface must not reach the
    // control window, and above all not the stimulus
    webPreferences: { nodeIntegration: false, contextIsolation: true, preload, zoomMode: 'isolated' }
  })
  window.setMenuBarVisibility(false)
  const page = window.webContents
  const id = page.id

  // The program's page is empty until the designer's part of it is there. So the window waits; if that takes too
  // long, it comes empty in the designer's colour
  page.on('did-navigate', () => {
    page.insertCSS(`html, body { background: ${pageColor(false)} !important }
      @media (prefers-color-scheme: dark) { html, body { background: ${pageColor(true)} !important } }`).catch(() => {})
  })
  const show = () => {
    clearTimeout(late)
    if (!window.isDestroyed() && !window.isVisible()) window.show()
  }
  const late = setTimeout(show, SHOW_AFTER_MS)
  page.once('ipc-message', () => { page.executeJavaScript(LAID_OUT).then(show, show) }) // the designer's first word
  page.once('did-fail-load', show)

  // Nothing leads out of the designer: no link, no window of its own
  page.setWindowOpenHandler(() => ({ action: 'deny' }))
  const withoutHash = (address) => address.split('#')[0]
  page.on('will-navigate', (event) => { if (withoutHash(event.url) !== withoutHash(page.getURL())) event.preventDefault() })
  page.on('before-input-event', (event, { control, meta, key, code }) => {
    page.setIgnoreMenuShortcuts((control || meta) && (RELOAD_OR_ZOOM.test(key) || RELOAD_OR_ZOOM.test(code)))
  })

  /** The work in it is saved, or given up: it closes without asking again */
  let agreed = false
  const mayClose = async () => {
    agreed ||= window.isDestroyed() || await files.mayClose(window)
    return agreed
  }
  window.on('close', (event) => {
    if (agreed) return
    event.preventDefault()
    // One whose question failed stays, and can be asked again
    mayClose().then((may) => { if (may && !window.isDestroyed()) window.close() }, () => {})
  })
  window.on('closed', () => {
    clearTimeout(late)
    files.forget(id)
  })
  page.on('render-process-gone', (event, { reason }) => {
    const work = files.forget(id)
    if (reason === 'clean-exit' || agreed || window.isDestroyed()) return
    console.error(`Scene designer: its page has stopped (${reason})`)
    show()
    files.askAfterCrash(window, work).then((again) => {
      if (window.isDestroyed()) return
      if (again) return load(`${withoutHash(url)}#/designer`)
      agreed = true
      window.close()
    }).catch(error => console.error('Scene designer:', error))
  })
  /** The page listens from its first word on: what is asked of it before is lost */
  let listens
  const load = (address) => {
    listens = new Promise(resolve => page.once('ipc-message', resolve))
    return window.loadURL(address).catch(error => console.error('Scene designer: the page did not load:', error))
  }
  load(url)
  return {
    window,
    /**
     * Opens another file in the window that is there; the page asks first if something in it is not saved.
     * walk: goes on into walk mode
     */
    open (file, walk = false) {
      listens.then(() => { if (!window.isDestroyed()) page.send('designer:open-file', file, { walk }) })
    },
    /** Asks as closing would */
    mayClose,
    setTheme (dark) {
      if (window.isDestroyed()) return
      window.setBackgroundColor(pageColor(dark)) // seen while the window grows
      if (process.platform !== 'darwin') window.setTitleBarOverlay(overlayColors(dark))
    }
  }
}

module.exports = { registerDesignerIpc, createDesignerWindow }
