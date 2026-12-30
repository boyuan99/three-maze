// What the control window shows of an experiment file beside the v1 scene itself (src/scenes/v1/experimentScene.ts), in a
// window of the live view's size: the live view (src/console/liveView.ts), the look round (src/console/look.ts) and the
// preview (src/console/preview.ts). This page plays the motion worker: it puts the animal somewhere, takes it from world
// to world, reads the pixels of the stimulus, tells the view the same and compares its picture. The clock of the page
// stands still meanwhile, so that both draw the same moment of a fade. liveViewPage.ts opens it for ?design=<name>.
import { createV0Renderer } from '../../src/compat/v0/index.ts'
import type { CompiledSwitch, CompiledWorldTransition } from '../../src/compiler/ir.ts'
import { compiledOf, worldOf } from '../../src/console/design.ts'
import type { Design } from '../../src/console/design.ts'
import { createLiveView } from '../../src/console/liveView.ts'
import { createLook } from '../../src/console/look.ts'
import type { Standing } from '../../src/console/mazeView.ts'
import { previewDesign } from '../../src/console/preview.ts'
import type { ToRenderHost, WorkerExperimentInit, WorkerStatus } from '../../src/motion/port.ts'
import type { MotionWorkerHandle } from '../../src/scenes/v1/experimentScene.ts'
import { startExperimentScene } from '../../src/scenes/v1/experimentScene.ts'
import { actionsOf } from '../../src/task/actions.ts'
import { compare, pixelsOf, readRenderer, sleep } from './pixels.ts'
import type { Comparison } from './pixels.ts'

export interface DesignViewResult {
  maze: string
  error?: string
  size?: [number, number]
  /** In every world where the animal begins, and in its first zones */
  places?: Array<Comparison & { where: string }>
  /** At moments of the ways from one world to another */
  changes?: Array<Comparison & { where: string }>
  /** The look at the start of every world, the same with the images in the file, and the preview */
  looks?: Array<Comparison & { where: string }>
  words?: string
  /** What the view's graphics card has when it is opened and when it has seen every world: shaders that were linked, programs and textures */
  opened?: { linked: number, programs: number, textures: number }
  atTheEnd?: { linked: number, programs: number, textures: number }
  isReleased?: boolean
  lookIsReleased?: boolean
  /** With ?pictures: the pictures as PNG data URLs, by name */
  pictures?: Record<string, string>
}

const EYE = 3.7
/** At these parts of a transition the pictures are compared */
const PARTS = [0.1, 0.4, 0.5, 0.6, 0.9, 1.1]
/** The runtime hears of a change so long after the sample at which it happened, ms */
const HEARD = 30
/** The time that the rest of the program sees while an experiment file is compared, ms */
let clock = Date.UTC(2026, 11, 25)

/** An experiment that comes with the app, or one that lies beside its pages (three-tracks) */
async function designOf(name: string): Promise<{ design: Design, path: string }> {
  const folder = `experiments/${name}/`, path = `${folder}${name}.experiment.json`, answer = await fetch(`/${path}`)
  if (answer.ok && !answer.headers.get('content-type')?.startsWith('text/html')) return { design: { content: await answer.text(), basePath: folder }, path }
  return { design: { content: await (await fetch(`/${name}.experiment.json`)).text(), basePath: '' }, path: `${name}.experiment.json` }
}

/** The scene of a session, with this page as its motion worker */
async function openStimulus(path: string) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%'
  document.getElementById('stimulus')!.append(canvas)
  let init: WorkerExperimentInit | null = null
  const worker: MotionWorkerHandle = {
    postMessage(message) { if (message.type === 'init') init = message as WorkerExperimentInit },
    onmessage: null, onerror: null, terminate() {}
  }
  const scene = await startExperimentScene({
    canvas, config: { experiment: path, link: 'ws://127.0.0.1:1', session: 'pixels', eyeHeight: EYE, displayMode: 'latest' },
    width: innerWidth, height: innerHeight, pixelRatio: 1, onStatus: ({ state, reason }) => { if (state === 'fault') throw new Error(reason) },
    scheduler: { request: callback => requestAnimationFrame(callback), cancel: handle => cancelAnimationFrame(handle) },
    createWorker: () => worker
  })
  const { port, experiment: { initialWorld } } = init!
  const running: WorkerStatus = {
    type: 'status', state: 'running', world: initialWorld,
    device: { profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 50_000 }
  }
  worker.onmessage!({ data: running } as MessageEvent)
  await scene.ready
  const gl = canvas.getContext('webgl2')!
  let seq = -1, epoch = 0, last: Standing & { time: number }
  const post = (message: ToRenderHost) => port.postMessage(message)
  const pose = (at: Standing, time: number) => {
    last = { ...at, time }
    post({ type: 'pose', pose: { seq: ++seq, epoch, t_dev_us: 1000 * time, x: at.x, feetY: at.y, z: at.z, yaw: at.heading } })
  }
  return {
    canvas,
    /** What is seen at a time from a place */
    async at(at: Standing, time: number): Promise<Uint8Array> {
      pose(at, time)
      for (let tries = 0; tries < 200; tries++) {
        await sleep(2) // the pose comes through the port
        // By its time: while a fade covers the old world, the pose is still the last one there
        if (scene.host!.renderFrame().tDevUs === 1000 * time) return pixelsOf(canvas, gl)
      }
      throw new Error(`the stimulus did not draw sample ${seq}; it refused ${scene.refused}`)
    },
    /** The task takes the animal to another world, at the time of the last pose, or changes the world around it */
    go(world: string, transition: CompiledWorldTransition, isInPlace = false) {
      post({ type: 'render_state', change: { seq, epoch: ++epoch, t_dev_us: 1000 * last.time, world, transition, ...isInPlace && { kept: true } } })
    },
    /** The transition is over: the motion worker says so */
    end(world: string) { post({ type: 'render_state', change: { seq, epoch, t_dev_us: 1000 * last.time, world, transition: null } }) }
  }
}

/** The live view; its pictures are those of the moment at which the clock stands */
function openView(design: Design) {
  let last: Uint8Array | null = null, renderer: { info: { programs: unknown[] | null, memory: { textures: number } } } | null = null, linked = 0
  const Read = readRenderer((pixels, made) => {
    last = pixels
    if (renderer) return
    renderer = made
    const gl = made.getContext(), { linkProgram } = gl
    gl.linkProgram = (program) => {
      linked++
      linkProgram.call(gl, program)
    }
  })
  const view = createLiveView(document.getElementById('view')!, { design, aspect: innerWidth / innerHeight, eyeHeight: EYE, WebGLRenderer: Read })
  const canvas = document.querySelector<HTMLCanvasElement>('#view .live-view:last-child canvas')!
  return {
    view, canvas,
    counts: () => ({ linked, programs: renderer!.info.programs!.length, textures: renderer!.info.memory.textures }),
    /** Its picture of a time */
    async at(time: number): Promise<Uint8Array> {
      while (view.state.words === 'Loading the maze') await sleep(20) // the warm-up draws, too
      await sleep(60) // what it was drawing is done
      last = null
      clock = time + 200
      for (let tries = 0; tries < 500; tries++) {
        await sleep(20)
        if (last) return last
      }
      throw new Error(`the view drew nothing; it says '${view.state.words}'`)
    }
  }
}

async function look(design: Design, world: string, from: 'start' | 'outside'): Promise<{ pixels: Uint8Array, png: string, isReleased: boolean }> {
  let pixels: Uint8Array = new Uint8Array()
  const place = document.getElementById('look')!, one = createLook(place, {
    design, world, aspect: innerWidth / innerHeight, from, eyeHeight: EYE, WebGLRenderer: readRenderer(drawn => { pixels = drawn })
  })
  const canvas = place.querySelector('canvas')!, gl = canvas.getContext('webgl2')!
  for (let tries = 0; one.state.words || pixels.length !== 4 * canvas.width * canvas.height; tries++) { // the warm-up draws, too
    if (tries > 1000) throw new Error(`the look at ${world} drew nothing; it says '${one.state.words}'`)
    await sleep(10)
  }
  const png = pngOf(pixels, canvas)
  one.close()
  await sleep(50)
  return { pixels, png, isReleased: gl.isContextLost() }
}

/** The pixels of WebGL, which begins at the bottom, as a picture */
function pngOf(pixels: Uint8Array, { width, height }: { width: number, height: number }): string {
  const canvas = Object.assign(document.createElement('canvas'), { width, height }), image = new ImageData(width, height)
  for (let y = 0; y < height; y++) image.data.set(pixels.subarray(4 * width * y, 4 * width * (y + 1)), 4 * width * (height - 1 - y))
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255
  canvas.getContext('2d')!.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

async function pixelsOfPng(url: string): Promise<Uint8Array> {
  const image = await createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none' }), { width, height } = image
  const context = new OffscreenCanvas(width, height).getContext('2d')!
  context.drawImage(image, 0, 0)
  const { data } = context.getImageData(0, 0, width, height), pixels = new Uint8Array(data.length)
  for (let y = 0; y < height; y++) pixels.set(data.subarray(4 * width * y, 4 * width * (y + 1)), 4 * width * (height - 1 - y))
  return pixels
}

/** The same design with its images in it, as a maze that was imported has them */
async function builtIn(design: Design): Promise<Design> {
  const { ir } = compiledOf(design), images: Record<string, string> = {}
  for (const { textures, environment } of Object.values(ir.worlds)) {
    for (const path of [...Object.values(textures).map(({ image }) => image), ...environment.skybox ? [environment.skybox.image] : []]) {
      const bytes = new Uint8Array(await (await fetch(`/${design.basePath as string}${path}`)).arrayBuffer())
      images[path] = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    }
  }
  return { ...design, basePath: images }
}

export async function run(name: string): Promise<DesignViewResult> {
  Date.now = () => clock
  const { design, path } = await designOf(name), { ir } = compiledOf(design), worlds = [ir.initialWorld, ...Object.keys(ir.worlds).filter(id => id !== ir.initialWorld)]
  const wantsPictures = new URLSearchParams(location.search).has('pictures'), pictures: Record<string, string> = {}
  const keep = (what: string, png: () => string) => { if (wantsPictures) pictures[what] = png() }
  const stimulus = await openStimulus(path), size = { width: innerWidth, height: innerHeight }
  const startOf = (world: string): Standing => {
    const { position: [x, y, z], yaw } = worldOf(design, world).world.spawns.start!
    return { x, y, z, heading: yaw }
  }
  /** Where it begins, a little turned, and on the floor of the first zones */
  const placesIn = (world: string): Array<[string, Standing]> => {
    const start = startOf(world), zones = Object.entries(worldOf(design, world).world.zones).slice(0, 2)
    return [['start', start], ['turned', { ...start, heading: start.heading + 0.6 }],
      ...zones.map(([id, { position: [x, y, z], size }], i): [string, Standing] => [id, { x, y: y - size[1] / 2, z, heading: 2.5 * i - 1 }])]
  }
  const { view, canvas, at, counts } = openView(design)
  const places: DesignViewResult['places'] = [], changes: DesignViewResult['changes'] = [], looks: DesignViewResult['looks'] = []
  let lookIsReleased = true, opened: DesignViewResult['opened']
  /** Where the animal was put last */
  let stands = startOf(worlds[0]!)

  /** The animal stands somewhere: in the stimulus and in the view, at the same time */
  async function both(where: string, into: Array<Comparison & { where: string }>, there: Standing, world: string, time: number): Promise<Uint8Array> {
    stands = there
    const pixels = await stimulus.at(there, time)
    view.addPositions([[time, there.x, there.z, there.y, there.heading, 1]], world)
    into.push({ where, ...compare(pixels, await at(time)) })
    return pixels
  }

  let time = clock
  for (const [i, world] of worlds.entries()) {
    if (i) {
      stimulus.go(world, { type: 'cut' })
      view.addEvents([{ t: time + HEARD, kind: 'world_switch', to: world, spawn: 'start', transition: { type: 'cut' } }])
    }
    for (const [name, there] of placesIn(world)) {
      time += 1000
      const pixels = await both(`${world}, ${name}`, places, there, world, time)
      opened ??= counts()
      if (name !== 'start') continue
      const start = await look(design, world, 'start')
      looks.push({ where: `${world}, at the start`, ...compare(pixels, start.pixels) })
      lookIsReleased &&= start.isReleased
      if (!i || wantsPictures) {
        const renderer = createV0Renderer({ canvas: document.createElement('canvas'), ...size, updateStyle: false })
        const { png, keep: isWhole } = await previewDesign(design, renderer, size.width, size.height, { world, eyeHeight: EYE })
        if (!isWhole) throw new Error(`the preview of ${world} lacks an image`)
        looks.push({ where: `${world}, preview`, ...compare(pixels, await pixelsOfPng(png)) })
        renderer.dispose()
        renderer.forceContextLoss()
        keep(`${world}.preview`, () => png)
      }
      keep(`${world}.stimulus`, () => pngOf(pixels, size))
      if (wantsPictures) pictures[`${world}.outside`] = (await look(design, world, 'outside')).png
    }
  }
  if (Object.keys(ir.worlds).length < 5) looks.push({ where: 'with the images in the file', ...compare((await look(design, worlds[0]!, 'start')).pixels, (await look(await builtIn(design), worlds[0]!, 'start')).pixels) })

  // From the last world to the first, back, and into the same again, by each kind of transition, and around the animal,
  // which runs on meanwhile: as an event tells it; without one, where the task has one way only; and out of a world at which
  // nobody looked, because the view was off
  const usual = new Map((ir.task ? actionsOf(ir.task) : []).flatMap((action) => {
    if (!('switchWorld' in action)) return []
    const { keep, transition } = action.switchWorld, way = { keep, transition }
    return [[JSON.stringify(way), way]]
  }))
  interface Way extends Pick<CompiledSwitch, 'keep' | 'transition'> { to: string, how: 'told' | 'untold' | 'unseen' }
  const ways: Way[] = [
    { to: worlds[0]!, transition: { type: 'fade', duration: 2, color: '#d04020', motion: 'freeze' }, how: 'told' },
    { to: worlds.at(-1)!, transition: { type: 'blank', duration: 1.5, color: '#3070d0', motion: 'freeze' }, how: 'told' },
    { to: worlds.at(-1)!, transition: { type: 'fade', duration: 3, color: '#000000', motion: 'continue' }, how: 'told' },
    { to: worlds[0]!, keep: 'pose', transition: { type: 'fade', duration: 2, color: '#206040', motion: 'continue' }, how: 'told' },
    { to: worlds.at(-1)!, keep: 'pose', transition: { type: 'cut' }, how: 'told' },
    ...worlds.length > 1 && usual.size === 1 ? [{ to: worlds[0]!, ...[...usual.values()][0]!, how: 'untold' as const }] : [],
    ...worlds.length > 1 ? [{ to: worlds.at(-1)!, transition: { type: 'fade', duration: 2, color: '#ffffff', motion: 'freeze' }, how: 'unseen' } as const] : []
  ]
  const tell = (to: string, transition: CompiledWorldTransition, isInPlace = false) => view.addEvents([{
    t: time + HEARD, kind: 'world_switch', to, ...isInPlace ? {} : { spawn: 'start' },
    transition: transition.type === 'cut' ? transition : { type: transition.type, duration_us: 1e6 * transition.duration, color: transition.color }
  }])
  for (const { to, keep: kept, transition, how } of ways) {
    if (how === 'unseen') {
      const by = worlds.at(-2)!, there = startOf(by)
      view.setOn(false)
      stimulus.go(by, { type: 'cut' })
      tell(by, { type: 'cut' })
      time += 1000
      await stimulus.at(there, time)
      view.addPositions([[time, there.x, there.z, there.y, there.heading, 1]], by)
      clock = time + 200
      await sleep(100)
      view.setOn(true)
    }
    const left = time, seconds = transition.type === 'cut' ? 0.2 : transition.duration, isInPlace = kept === 'pose'
    const begins = isInPlace ? stands : startOf(to), way = `${transition.type}${isInPlace ? ' around it' : ''}`
    stimulus.go(to, transition, isInPlace)
    if (how !== 'untold') tell(to, transition, isInPlace)
    /** In its place it runs on */
    const thereAt = (part: number): Standing => isInPlace
      ? { ...begins, x: begins.x - 3 * part * Math.sin(begins.heading), z: begins.z - 3 * part * Math.cos(begins.heading) } : begins
    for (const part of transition.type === 'cut' ? [0.5] : PARTS) {
      time = Math.round(left + 1000 * part * seconds)
      const pixels = await both(`to ${to} by ${way}${how === 'told' ? '' : `, ${how}`}, ${part}`, changes, thereAt(part), to, time)
      if (part === 1.1 && transition.type !== 'cut') stimulus.end(to)
      if (part === 0.4) keep(`change.${way.replaceAll(' ', '-')}.${to}`, () => pngOf(pixels, size))
    }
    time += 1000
    const there = thereAt(1.1)
    await both(`in ${to} after a ${way}`, changes, { ...there, heading: there.heading - 0.4 }, to, time)
  }

  const { words } = view.state, gl = canvas.getContext('webgl2')!, atTheEnd = counts(), its: [number, number] = [canvas.width, canvas.height]
  view.close()
  await sleep(100)
  return { maze: name, size: its, places, changes, looks, words, opened: opened!, atTheEnd, isReleased: gl.isContextLost(), lookIsReleased, ...wantsPictures && { pictures } }
}
