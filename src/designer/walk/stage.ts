// The picture of a walk: what the animal sees, drawn by the render host of a session (src/render) with
// its own pipeline, its own presentation of the poses, its own blanking and its own change of worlds, so
// that nothing about the stimulus is worked out here. The stage gives the host what a session's link would
// give it, for every sample a pose and what changed with it, and draws a frame for a moment of the walk's
// own time (./clock.ts), so that the picture stands still in a pause and runs slowly in slow motion.
//
// Every world is loaded and warmed up before the clock starts, so a change of world costs nothing then. The
// first is drawn while the others are still being read; if the task leaves it with its very first sample,
// the host hears of that when the others are there.
//
// The host's time cannot run backwards, but a walk that is begun again numbers its samples and epochs from 0:
// so the stage counts on.
import { sceneOf } from '../../compiler/ir.ts'
import type { CompiledExperiment, CompiledWorld, Vec3 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { capital } from '../../experiment/words.ts'
import { createAssetLoaders, createRenderHost, disposeContent, loadSceneContent } from '../../render/index.ts'
import type {
  AssetLoaders, FrameInfo, RenderContent, RenderHost, RenderHostOptions, RenderStateChange,
} from '../../render/index.ts'
import type { Step } from './session.ts'
import { createZoneLayer } from './zoneLayer.ts'
import type { ZoneInk, ZoneLabel } from './zoneLayer.ts'

export interface StageOptions {
  canvas: RenderHostOptions['canvas']
  /** CSS pixels, and device pixels per CSS pixel. */
  width: number
  height: number
  pixelRatio: number
  experiment: CompiledExperiment
  rig: { eyeHeight: number, samplePeriodS: number }
  /** A URL that fetch() can load for an image of the experiment; rejects if there is none. */
  url(path: string): Promise<string>
  /** An image is being read, or is there. */
  onImage?(path: string, done: boolean): void
  /** Tests pass their own. */
  loaders?: AssetLoaders
  WebGLRenderer?: RenderHostOptions['WebGLRenderer']
}

export interface MissingImage {
  path: string
  reason: string
}

/** Images of a world that could not be read: a session would refuse to start without them. */
export class MissingImages extends Error {
  readonly images: readonly MissingImage[]

  constructor(images: readonly MissingImage[]) {
    super(images.map(({ path, reason }) => `${path}: ${reason}`).join('; '))
    this.name = 'MissingImages'
    this.images = images
  }
}

/**
 * What a frame shows, as the host says it: the world and the pose, whether the world was drawn, a colour
 * alone or black (`outcome`), and how much of the colour of a passage lies over it (`colorShare`). The same
 * object every frame: copy what must be kept.
 */
export type ShownFrame = Readonly<FrameInfo>

export interface Stage {
  readonly host: RenderHost
  /**
   * Loads a world, unless it is there already; ready() is to follow. Rejects with MissingImages, unless
   * `without` allows what is missing to be left out: the plain colour is drawn then.
   */
  prepare(world: Id, options?: { without?: boolean }): Promise<void>
  /**
   * Gets the worlds loaded so far ready to be drawn without a hitch; the picture so far stays. The animal is in
   * the one that was loaded first, until a sample says otherwise.
   */
  ready(): Promise<void>
  /** A sample of the walk; the first one of a session (sample 0) begins another walk. */
  show(step: Step): void
  /** Draws the moment `ms` of the stage's time: sample n of the stage came at n sample periods. */
  frame(ms: number): ShownFrame
  /** The time of the last sample, ms. */
  readonly latestMs: number
  /** How far the picture is behind the samples, ms, as on a rig (src/motion/poseHistory.ts). */
  readonly delayMs: number
  resize(width: number, height: number, pixelRatio: number): void
  /** The zones as fine lines in the picture, for the author; off, the picture is the stimulus and nothing else. */
  setZones(ink: ZoneInk | null): void
  /** All worlds as they are now, if a setting may have moved the side of a zone; those that have not changed are the same objects. */
  moveZones(worlds: Readonly<Record<Id, CompiledWorld>>): void
  /**
   * Where the names of a world's zones go in the last frame, in a picture of so many CSS pixels, if the zones
   * are shown; `sees` says whether nothing solid stands between two points.
   */
  zoneLabels(world: Id, width: number, height: number, sees: (from: Vec3, to: Vec3) => boolean): ZoneLabel[]
  dispose(): void
}

/** Why an image could not be read, as a sentence for people. */
function plainReason(reason: string): string {
  if (/ENOENT|HTTP 404|not there|no such file|not in the folder/i.test(reason)) return 'It is not in the folder of the experiment.'
  if (/decode|not an image|EXR|magic/i.test(reason)) return 'The file is there, but it holds no image that can be read.'
  const words = reason.trim() || 'it could not be read'
  return capital(words) + (/[.!?]$/.test(words) ? '' : '.')
}

export function createStage(options: StageOptions): Stage {
  const { experiment, rig, onImage } = options
  const periodUs = Math.round(rig.samplePeriodS * 1e6), periodMs = periodUs / 1000
  const { canvas, width, height, pixelRatio, WebGLRenderer } = options
  const host = createRenderHost({
    canvas, width, height, pixelRatio, WebGLRenderer, eyeHeight: rig.eyeHeight, settings: experiment.renderer,
    presentation: { mode: 'smooth', samplePeriodUs: periodUs },
  })
  // One set for all worlds: what they have in common is read once and is on the GPU once
  const loaders = options.loaders ?? createAssetLoaders()
  const contents = new Map<Id, RenderContent>()
  /** The host has every world of the experiment; until then the changes of world wait here, and all that comes behind one. */
  let complete = false
  const waiting: RenderStateChange[] = []
  /** Of the last sample, as the stage counts; and by how much its epochs are ahead of the walk's own. */
  let seq = -1, epoch = -1, ahead = 0
  let disposed = false
  const zones = createZoneLayer(host.camera)
  let zoneInk: ZoneInk | null = null
  /** The worlds with their zones as they stand now. */
  let now: Readonly<Record<Id, CompiledWorld>> = experiment.worlds

  const showZones = () =>
    zones.show([...contents].map(([id, { scene }]) => ({ scene, world: now[id]! })), zoneInk)

  /** Loads a world's images and builds its scene; what could not be read is listed in its assets. */
  async function load(world: Id): Promise<RenderContent> {
    const ir = sceneOf(experiment, world)
    const { textures, environment } = ir.world
    const sky = environment.skybox ? [environment.skybox.image] : []
    const paths = [...new Set([...Object.values(textures).map(t => t.image), ...sky])]
    const urls = new Map<string, string | Error>()
    await Promise.all(paths.map(async (path) => {
      onImage?.(path, false)
      const url = options.url(path)
      urls.set(path, await url.catch((error: unknown) => (error instanceof Error ? error : new Error(String(error)))))
    }))
    const pathOf = new Map([...urls].map(([path, url]) => [url, path]))
    const told = async <T>(url: string, loading: Promise<T>): Promise<T> => {
      const loaded = await loading
      onImage?.(pathOf.get(url)!, true)
      return loaded
    }
    const telling: AssetLoaders = {
      texture: url => told(url, loaders.texture(url)), skybox: url => told(url, loaders.skybox(url)),
      loads: () => loaders.loads(),
    }
    return loadSceneContent(ir, telling, (path) => {
      const url = urls.get(path)!
      if (typeof url === 'string') return url
      throw url
    })
  }

  function missingOf(world: Id, { assets }: RenderContent): MissingImage[] {
    const { textures, environment } = experiment.worlds[world]!
    return assets.filter(asset => !asset.loaded).map(({ pointer, error }) => {
      const id = /\/textures\/([^/]+)\/image$/.exec(pointer)?.[1]
      return { path: (id === undefined ? environment.skybox! : textures[id]!).image, reason: plainReason(error ?? '') }
    })
  }

  return {
    host,
    async prepare(id, { without = false } = {}) {
      if (contents.has(id)) return
      const loaded = await load(id)
      if (disposed) return disposeContent(loaded)
      const missing = missingOf(id, loaded)
      if (missing.length && !without) {
        disposeContent(loaded)
        throw new MissingImages(missing)
      }
      loaded.assets = loaded.assets.filter(asset => asset.loaded)
      contents.set(id, loaded)
    },
    async ready() {
      if (host.ready && host.info().worlds.length === contents.size) return
      const [first] = contents.keys()
      host.setWorlds(Object.fromEntries(contents), first!)
      complete = contents.size === Object.keys(experiment.worlds).length
      if (complete) for (const change of waiting.splice(0)) host.setRenderState(change)
      showZones()
      await host.warmUp()
      // Warming up draws into the canvas: the picture so far is drawn again before the page shows anything
      if (!disposed && seq >= 0) host.renderFrame(seq * periodMs)
    },
    show({ pose, changes }) {
      if (pose.seq === 0) ahead = epoch + 1
      seq++
      epoch = pose.epoch + ahead
      const t_dev_us = seq * periodUs
      host.setPose({ ...pose, seq, epoch, t_dev_us }, seq * periodMs)
      for (const what of changes) {
        // Those with a number belong to this very sample, the others came between it and the one before
        const change = { ...what, epoch: what.epoch! + ahead, ...what.seq !== undefined && { seq, t_dev_us } }
        const isOfWorlds = what.world !== undefined || what.transition !== undefined
        if (complete || !(isOfWorlds || waiting.length)) host.setRenderState(change)
        else waiting.push(change)
      }
    },
    frame: ms => host.renderFrame(ms),
    get latestMs() { return Math.max(0, seq) * periodMs },
    delayMs: host.info().presentation.delay_us / 1000,
    resize: (width, height, pixelRatio) => host.resize(width, height, pixelRatio),
    setZones(ink) {
      zoneInk = ink
      showZones()
    },
    moveZones(worlds) {
      if (Object.keys(now).every(id => worlds[id] === now[id])) return
      now = worlds
      showZones()
    },
    zoneLabels: (id, width, height, sees) => (zoneInk ? zones.labels(now[id]!, width, height, sees) : []),
    dispose() {
      if (disposed) return
      disposed = true
      zones.dispose()
      const given = new Set(host.info().worlds)
      host.dispose()
      // The host frees what it was given; of a walk that never began there may be more
      for (const [id, content] of contents) if (!given.has(id)) disposeContent(content)
      contents.clear()
    },
  }
}
