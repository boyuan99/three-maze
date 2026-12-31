'use strict'
// The experiments of v1 in the list: files that the scene designer writes (docs/scene-designer.md). Those of
// public/experiments ship with the program, others a person has added from anywhere on the disk. There is no copy of
// any: every look at the list and every start read the file as it is then, and a session gets the very bytes that were
// checked at its start.
//
// What is wrong with a file say the strict parser and the compiler that the stimulus window uses, too (src/experiment/,
// src/compiler/): what is an error for them is one here, in the same words. Electron's Node runs these files as they
// are. A packaged app has neither them nor the rig runtime, so it lists no experiment of v1.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const fs = require('fs')
const path = require('path')
const { firstSentence, reasonOf, sha256, spelt, textOf } = require('./experiments.cjs')
const { dependencies } = require('../package.json')

const ENDING = '.experiment.json'
/** A drive in a network that is not there says so after 20 s only, and the list of v0.3 would wait with this one, ms */
const READ_MS = 3000

const loadChecks = async () => ({
  ...await import('../src/experiment/parse.ts'), ...await import('../src/compiler/compileExperiment.ts'), ...await import('../src/compiler/trials.ts')
})

const readInTime = (file) => new Promise((resolve, reject) => {
  const late = setTimeout(reject, READ_MS, new Error('its drive does not answer'))
  fs.promises.readFile(file).then(resolve, reject).finally(() => clearTimeout(late))
})

/**
 *   store       the paths of the added ones (electron/stores.cjs)
 *   baseFor()   the base URL of a folder's images (electron/mazeFiles.cjs)
 *   isDesigner(event)   whether the page of the scene designer asks, which can add the file that it has saved
 *   load()      gives parseExperimentText(), compileExperiment() and needsOwnSeed()
 */
function createDesigns ({ ipcMain, dialog, store, checkout, baseFor, controlWindow, isControlPage, isDesigner, load = loadChecks }) {
  const shipped = path.join(checkout, 'public', 'experiments')
  const isShipped = (file) => spelt(file).startsWith(spelt(shipped + path.sep))
  /** What the checks have said, by the hash of the text, and by the settings if there are any: they take some ms for each file */
  const known = new Map()

  /** { name, about, worlds, initialWorld, images, hasOwnSeed, problem } of the text of a file, for a session that starts with these settings */
  async function examine (text, settings) {
    const { parseExperimentText, compileExperiment, needsOwnSeed } = await load()
    await new Promise(resolve => setImmediate(resolve)) // many files come at once, and the main process has more to do
    const { value, diagnostics: syntax } = parseExperimentText(text)
    // The compiler loads no Rapier, so it is told which build the motion worker runs (ADR-0001 R8)
    const { ir, diagnostics } = value === undefined ? { ir: null, diagnostics: [] }
      : compileExperiment(value, { rapierVersion: dependencies['@dimforge/rapier3d-compat'], variables: settings })
    const [first, ...more] = [...syntax, ...diagnostics].filter(({ severity }) => severity === 'error')
    const worlds = Object.values(ir?.worlds ?? {})
    return {
      name: ir?.title ?? '',
      about: firstSentence((ir?.description ?? '').replace(/\s+/g, ' ')),
      worlds: ir ? Object.keys(value.worlds) : [],
      initialWorld: ir?.initialWorld ?? null,
      images: [...new Set(worlds.flatMap(({ textures, environment: { skybox } }) => [...Object.values(textures), ...skybox ? [skybox] : []].map(({ image }) => image)))],
      hasOwnSeed: !first && needsOwnSeed(value.task?.trials),
      problem: !first ? '' : more.length ? `${first.message} There ${more.length > 1 ? `are ${more.length} more mistakes` : 'is one more mistake'}.` : first.message
    }
  }

  /**
   * A file as it is now: { id, file, path, isShipped, name, about, worlds, initialWorld, hasOwnSeed, hash, look, content,
   * basePath, bytes, settings, problem }. id: what the rig runtime calls the experiment. hasOwnSeed: every session of it
   * draws a seed for its trials. hash: SHA-256 of the bytes; look: another one also when one of its images has changed, for
   * whoever keeps a picture of it. settings: those asked for, with which it is to start. problem: why it cannot run, with
   * them, in words, or ''
   */
  async function open (target, settings = {}) {
    const file = path.basename(target), folder = path.dirname(target), id = file.slice(0, -ENDING.length)
    const design = {
      id, file, path: target, isShipped: isShipped(target), name: id, about: '', worlds: [], initialWorld: null, hasOwnSeed: false, hash: '', look: '', content: null,
      basePath: baseFor(folder), bytes: null, settings, problem: ''
    }
    try {
      design.bytes = await readInTime(target)
    } catch (error) {
      // One that was moved away says so first: in a list there is room for some words only
      return { ...design, problem: `Its file ${error.code === 'ENOENT' ? 'is not there' : `cannot be read, ${reasonOf(error)}`}: ${target}` }
    }
    design.hash = sha256(design.bytes)
    design.content = textOf(design.bytes)
    const key = design.hash + (Object.keys(settings).length ? JSON.stringify(settings) : '')
    try {
      if (!known.has(key)) known.set(key, await examine(design.content, settings))
    } catch (error) {
      return { ...design, problem: `It could not be checked: ${error.message}` }
    }
    const { images, name, problem, ...said } = known.get(key)
    // Without an image the scene does not start. One can come, go and change beside a file that stays the same
    const there = await Promise.all(images.map(image => fs.promises.stat(path.join(folder, image)).then(({ size, mtimeMs }) => `${image} ${size} ${mtimeMs}`, () => null)))
    const image = images[there.indexOf(null)]
    return {
      ...design, ...said, name: name || id, look: sha256([design.hash, ...there].join('\n')),
      problem: problem || (image ? `Its image ${image} is missing in the folder of the file.` : '')
    }
  }

  async function findShipped () {
    const folders = await fs.promises.readdir(shipped, { withFileTypes: true }).catch(() => []) // a packaged app has none
    const files = await Promise.all(folders.filter(entry => entry.isDirectory()).map(async ({ name }) =>
      (await fs.promises.readdir(path.join(shipped, name))).filter(file => file.endsWith(ENDING)).map(file => path.join(shipped, name, file))))
    return files.flat().sort()
  }

  // ---- the added ones ----

  const added = async () => (await store.read()).filter(file => typeof file === 'string')
  /** Tells whether the list is on the disk as it is to be */
  async function change (edit) {
    const isKept = await store.change(list => edit(list.filter(file => typeof file === 'string'))).catch(() => false)
    return isKept ? { isDone: true, why: '' } : { isDone: false, why: 'The list could not be changed: the disk did not take it.' }
  }
  const same = (a) => (b) => spelt(a) === spelt(b)

  async function add (file) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !spelt(file).endsWith(ENDING)) {
      return { isDone: false, why: `An experiment is a file whose name ends in ${ENDING}.` }
    }
    const target = path.normalize(file)
    const { worlds, problem } = await open(target)
    if (!worlds.length) return { isDone: false, why: problem } // it can neither run nor be looked at
    return isShipped(target) ? { isDone: true, why: '' } : change(list => [...list.filter(one => !same(target)(one)), target])
  }

  /** Asks a person for files that are to be on the list; gives their paths, which add() takes one by one */
  ipcMain.handle('choose-designs', async (event) => {
    if (!isControlPage(event)) return null
    const last = (await added().catch(() => [])).at(-1)
    const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow(), {
      title: 'Add experiments of the scene designer',
      ...last && { defaultPath: path.dirname(last) },
      filters: [{ name: 'Experiments', extensions: [ENDING.slice(1)] }],
      properties: ['openFile', 'multiSelections']
    })
    return canceled ? [] : filePaths
  })
  ipcMain.handle('add-design', (event, file) => isControlPage(event) || isDesigner(event) ? add(file) : null)
  ipcMain.handle('remove-design', (event, file) => isControlPage(event) && typeof file === 'string' ? change(list => list.filter(one => !same(path.normalize(file))(one))) : null)

  return {
    open,
    /** All of them for the list, the shipped ones first: as open() gives them, without what only a start needs */
    async read () {
      const files = [...await findShipped(), ...await added()]
      return Promise.all(files.map(async (file) => {
        const { id, bytes, hasOwnSeed, settings, ...design } = await open(file)
        return design
      }))
    }
  }
}

module.exports = { createDesigns }
