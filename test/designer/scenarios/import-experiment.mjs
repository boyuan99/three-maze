// Experiments from the scene designer in the stimulus window, imported into the list of the control window: a
// shipped one, a T-maze made and saved here in the designer, the same with a lamp over two lit things, and a
// design with several worlds, all from a folder whose name needs encoding; and the T-maze as the maze file that
// the designer writes for an older program. Each is compared with the picture that the render host draws of the
// same world from the same place, face by face: every floor, wall and cue and the sky must have the same colours
// there. Then a file with errors, which must say what is wrong.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron' // only a path in Node, where the harness reads the options

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const [WIDTH, HEIGHT] = [1200, 750]
export const options = { size: `${WIDTH}x${HEIGHT}`, files: path.join(ROOT, 'public', 'mazes', 'Hallway02'), timeout: 240 }

/** How far the mean colour of a face may be off, in steps of 255 */
const WITHIN = 6

/** In the page: a world as the render host draws it from its start, and a picture that says which face is where. */
async function drawWorld (text, base, world, width, height) {
  const [render, { compileExperiment }, { sceneOf }, { resolveAssetPath }] = await Promise.all([
    import('/src/render/index.ts'), import('/src/compiler/compileExperiment.ts'), import('/src/compiler/ir.ts'), import('/src/utils/resolveAssetPath.js')
  ])
  const ir = sceneOf(compileExperiment(JSON.parse(text), { rapierVersion: '0.14.0' }).ir, world)
  const { position: [x, feetY, z], yaw } = ir.world.spawns.start
  const canvas = document.createElement('canvas'), copy = document.createElement('canvas')
  Object.assign(copy, { width, height })
  const host = render.createRenderHost({ canvas, width, height, pixelRatio: 1, presentation: { mode: 'latest', samplePeriodUs: 50000 }, settings: ir.renderer })
  const picture = async (content) => {
    host.setContent(content)
    await host.warmUp()
    host.setPose({ seq: 1, epoch: 0, t_dev_us: 50000, x, feetY, z, yaw })
    host.renderFrame()
    copy.getContext('2d').drawImage(canvas, 0, 0)
    return copy.toDataURL('image/png')
  }
  const content = await render.loadSceneContent(ir, render.createAssetLoaders(), file => resolveAssetPath(file, base))
  const wanted = await picture(content)

  // The same with a colour of its own on every face: the number of its name
  const { scene } = content, names = ['the sky'], Color = render.createSceneMaterial(null, null).color.constructor
  const flat = (name) => {
    const material = render.createSceneMaterial(null, null)
    material.color.setHex(names.push(name) - 1)
    material.fog = false
    return material
  }
  for (const mesh of scene.children.filter(child => child.isMesh)) {
    const parts = { 6: ['on +x', 'on -x', 'on top', 'below', 'on +z', 'on -z'], 3: ['round', 'on top', 'below'] }[mesh.geometry.groups.length]
    mesh.material = parts ? parts.map(part => flat(`${mesh.name} ${part}`)) : flat(mesh.name)
  }
  scene.background = new Color(0)
  scene.fog = null
  const faces = await picture(content)
  host.dispose()
  return { wanted, faces, names, start: { x, y: feetY + 0.5, z, theta: yaw }, missing: content.assets.filter(asset => !asset.loaded) }
}

/** In the page: what is on the scene's canvas, without what the page lays over it. */
async function takePicture (width, height) {
  const canvas = document.querySelector('.scene-container canvas'), copy = document.createElement('canvas')
  Object.assign(copy, { width, height })
  // Asked for after the scene asked for its frame: the scene has just drawn when this runs
  await new Promise(resolve => requestAnimationFrame(() => { copy.getContext('2d').drawImage(canvas, 0, 0, width, height); resolve() }))
  const small = new Uint32Array(copy.getContext('2d').getImageData(0, height / 2, width, 1).data.buffer)
  return new Set(small).size > 1 ? copy.toDataURL('image/png') : null // black until everything is loaded
}

const pixelsOf = picture => electron.nativeImage.createFromDataURL(picture).toBitmap() // blue, green, red, alpha

/** Face by face: its share of the picture, its mean colour there and here, and how far the pixels are apart on average. */
export function compare ({ wanted, faces, names }, seen, width = WIDTH, height = HEIGHT) {
  const [a, b, f] = [wanted, seen, faces].map(pixelsOf), found = new Map()
  const faceAt = i => f.readUIntLE(4 * i, 3)
  let all = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x, face = faceAt(i)
      // Edges are smoothed: only pixels whose neighbours show the same face
      if ([i - 1, i + 1, i - width, i + width].some(next => faceAt(next) !== face)) continue
      if (!found.has(face)) found.set(face, { n: 0, a: [0, 0, 0], b: [0, 0, 0], off: 0 })
      const sums = found.get(face)
      let off = 0
      for (let c = 0; c < 3; c++) {
        const [p, q] = [a[4 * i + 2 - c], b[4 * i + 2 - c]]
        sums.a[c] += p
        sums.b[c] += q
        off = Math.max(off, Math.abs(p - q))
      }
      sums.n++
      sums.off += off
      all++
    }
  }
  return [...found].map(([face, { n, a, b, off }]) => {
    const [there, here] = [a, b].map(sum => sum.map(v => Math.round(v / n)))
    return { face: names[face], share: n / all, there, here, apart: Math.max(...there.map((v, c) => Math.abs(v - here[c]))), off: off / n }
  }).sort((p, q) => q.share - p.share)
}

/** What a person does with the list of the control window, done with the store behind it (src/stores/library.ts). */
export function hands (page) {
  /** Stands in for the Python backend, which tells the experiment scene where the animal is. */
  const connect = () => page.evaluate(() => {
    window.sockets ??= []
    window.WebSocket = class {
      readyState = 0
      constructor () { window.sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen() }) }
      send (text) {
        const { type, requestId } = JSON.parse(text)
        this.isStarted ||= type === 'experiment_start'
        // The scene shows nothing until the backend has answered `connect`, which carries no requestId
        if (requestId || type === 'connect') setTimeout(() => this.hear({ type: `${type}ed`, requestId, data: {} }))
      }
      close () { this.readyState = 3; this.onclose?.() }
      hear (message) { this.onmessage({ data: JSON.stringify(message) }) }
    }
  })
  /** An address without a page: the program is there, and nothing in its window. */
  const visit = async () => {
    await page.goto('/nothing', { blank: true })
    await connect()
  }
  /** Imports a file: its mazes as the list has them, or why there are none. */
  const load = async (file) => {
    page.answerDialog(file)
    return page.evaluate(async () => {
      const { useLibraryStore } = await import('/src/stores/library.ts')
      const library = useLibraryStore(), [{ mazes, why }] = await library.importMaze()
      return { why, mazes: mazes.map(id => library.mazes.find(maze => maze.id === id)).map(({ id, name, about }) => ({ id, name, about })) }
    })
  }
  /** Gives a maze a Python experiment, and opens it. */
  const open = async ({ id }) => {
    const why = await page.evaluate(async (id) => {
      const { useLibraryStore } = await import('/src/stores/library.ts')
      const library = useLibraryStore(), pair = await library.pair(id, 'hallway02_experiment.py')
      return pair.why || (await library.start(pair.id)).why
    }, id)
    if (why) throw new Error(`the maze did not open: ${why}`)
  }
  /** The picture of the scene once it is drawn, from the start of the experiment. */
  const see = async (start) => {
    await page.waitFor(() => location.hash.includes('_custom_') && !!document.querySelector('.scene-container canvas'), { timeout: 30000, what: 'the scene' })
    await page.waitFor(() => window.sockets.at(-1)?.isStarted, { timeout: 30000, what: 'the experiment to run' })
    await page.evaluate(data => window.sockets.at(-1).hear({ type: 'position_confirm', data }), { action: 'set', ...start })
    await page.sleep(100)
    return page.waitFor(takePicture, { args: [WIDTH, HEIGHT], timeout: 30000, what: 'the scene to be drawn' })
  }
  const forget = () => page.evaluate(async () => {
    for (const id of Object.keys(await window.electron.getStoredScenes())) await window.electron.deleteStoredScene(id)
  })
  /** What the render host makes of an experiment file, world by world, the first one first. */
  const wantedOf = async (file) => {
    const text = fs.readFileSync(path.join(page.filesDir, file), 'utf8'), { worlds, initialWorld, meta } = JSON.parse(text)
    page.answerDialog(file)
    const { basePath } = await page.evaluate(() => window.electron.selectMazeFile())
    const ids = [initialWorld, ...Object.keys(worlds).filter(id => id !== initialWorld).sort()]
    const wanted = []
    for (const id of ids) {
      wanted.push({ id, name: ids.length > 1 ? `${meta.title} - ${id}` : meta?.title ?? id, ...await page.evaluate(drawWorld, text, basePath, id, WIDTH, HEIGHT) })
    }
    return wanted
  }
  return { visit, load, open, see, forget, wantedOf }
}

export default async ({ page, shot, check, log, dir }) => {
  const { visit, load, open, see, forget, wantedOf } = hands(page)
  const folder = '实验室 mazes #1'
  const at = (...parts) => path.join(page.filesDir, folder, ...parts)
  fs.cpSync(options.files, at('Hallway02'), { recursive: true })
  fs.cpSync(path.join(ROOT, 'public', 'experiments', 'three-rooms'), at('three rooms'), { recursive: true })

  // A T-maze of the designer, saved as a person saves it
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas', { timeout: 20000 })
  page.answerDialog(`${folder}/T maze/t-maze.experiment.json`)
  await page.press('Control+S')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(message => message.textContent.includes('Saved')), { what: 'the message "Saved"' })
  await shot('designer')
  page.answerDialog(folder)
  await page.press('Control+K')
  await page.waitFor('.palette')
  await page.type('export for an older program')
  await page.press('Enter')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(message => message.textContent.includes('Exported to')), { what: 'the message "Exported to"' })

  // Its walls are always the same; v0.3 lights everything, so there the lamp must not reach them
  const partly = JSON.parse(fs.readFileSync(at('T maze', 't-maze.experiment.json'), 'utf8')), [maze] = Object.values(partly.worlds)
  const [x, , z] = maze.spawns.start.position
  partly.meta = { ...partly.meta, title: 'T-maze with a lamp' }
  maze.materials.clay = { shading: 'lambert', color: '#c06a48' }
  maze.lights = [{ type: 'point', position: [x, 20, z - 14], intensity: 1200 }]
  maze.objects.push(
    { type: 'sphere', id: 'ball', radius: 1.6, position: [x - 2.2, 3.4, z - 13], material: 'clay' },
    { type: 'box', id: 'block', size: [2.4, 5, 2.4], position: [x + 2.2, 2.5, z - 16], yaw: 20, material: 'clay' })
  fs.writeFileSync(at('T maze', 'lamp.experiment.json'), JSON.stringify(partly))

  for (const [name, file, exported] of [
    ['Hallway02', `${folder}/Hallway02/Hallway02.experiment.json`],
    ['t-maze', `${folder}/T maze/t-maze.experiment.json`],
    ['exported', `${folder}/T maze/t-maze.experiment.json`, `${folder}/t-maze/t-maze.json`],
    ['lamp', `${folder}/T maze/lamp.experiment.json`],
    ['three-rooms', `${folder}/three rooms/three-rooms.experiment.json`]
  ]) {
    await visit()
    const worlds = await wantedOf(file), { mazes } = await load(exported ?? file)
    check(`${name}: the list has each world`, JSON.stringify(mazes.map(maze => maze.name).sort()) === JSON.stringify(worlds.map(world => world.name).sort()), mazes)
    for (const world of worlds) {
      const what = `${name}${worlds.length > 1 ? `-${world.id}` : ''}`, maze = mazes.find(({ name }) => name === world.name)
      // The Python experiment has to know where the animal begins, if not at the origin
      if (!exported) check(`${what}: the list says what it is`, world.start.z ? maze.about.includes(`The start is at x 0, z ${world.start.z}`) : maze.about.length > 20, maze.about)
      await visit()
      await open(maze)
      const seen = await see(world.start)
      const faces = compare(world, seen)
      const wrong = faces.filter(({ share, apart }) => share > 0.004 && apart > WITHIN)
      check(`${what}: every face has its colour`, !world.missing.length && faces.length > 2 && !wrong.length, wrong)
      const off = faces.reduce((sum, face) => sum + face.share * face.off, 0)
      log(`log ${what}: ${off.toFixed(1)} of 255 off on average; ${faces.slice(0, 4).map(({ face, there, here }) => `${face} ${there} > ${here}`).join('; ')}`)
      for (const [by, picture] of [['stimulus', seen], ['designer', world.wanted]]) fs.writeFileSync(path.join(dir, `${what}-${by}.png`), Buffer.from(picture.split(',')[1], 'base64'))
    }
    await forget()
  }

  // An experiment with mistakes says which, in words
  const broken = JSON.parse(fs.readFileSync(at('T maze', 't-maze.experiment.json'), 'utf8'))
  const [world] = Object.values(broken.worlds)
  delete world.materials.floor
  world.spawns = { begin: world.spawns.start }
  fs.writeFileSync(at('T maze', 'broken.experiment.json'), JSON.stringify(broken))
  await visit()
  const { why, mazes } = await load(`${folder}/T maze/broken.experiment.json`)
  check('a file with errors says what is wrong', !mazes.length && /The experiment has \d+ errors\. .*"floor", which does not exist.*The scene designer shows where/.test(why), why)
}
