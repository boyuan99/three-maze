// What the ready-made designs share: the colours they are kept in, the looks of a world with its images
// and its sky, cue panels, and the pieces most tasks are made of. The mazes themselves come from the
// generators (src/designer/generators) or from the generators' own building blocks
// (generators/scene.ts: floors, walls, zones, spawns), which a design uses directly. The walker that
// runs a finished design is in ./animal.ts, what a design is checked for in ./check.ts.
import fs from 'node:fs'
import { EXPERIMENT_FORMAT } from '../../src/experiment/types.ts'
import type {
  Action, AssetPath, Color, ExperimentFile, GuardRef, Id, Material, NumberOperand, PlaneNode,
  RendererSettings, Skybox, State, Task, Texture, Transition, Vec2, World,
} from '../../src/experiment/types.ts'
import { lightOf, mixDisplay } from '../../src/designer/generators/color.ts'
import type { Rgb } from '../../src/designer/generators/color.ts'
import {
  checkParameters, encodePng, generatedAssets, generatedWorld, generatorById, patternFile,
} from '../../src/designer/generators/index.ts'
import type { ParameterValues, PatternSpec } from '../../src/designer/generators/index.ts'
import { createPalette, outward, tidy } from '../../src/designer/generators/scene.ts'
import { cueSkyExr } from '../../src/designer/skies/index.ts'
import type { CueSky } from '../../src/designer/skies/index.ts'
import { actionLists } from '../../src/designer/task/parts.ts'
import { REWARD } from '../../src/designer/task/settings.ts'
import type { Built, Design } from './types.ts'

// ---- colours ----

/**
 * The greys of the gallery, warm like paper and card, from the lightest to the darkest. A design keeps to
 * them and takes one accent, or two, for what matters in it.
 */
export const GREY = {
  chalk: '#ece9e2', bone: '#d6d2c8', stone: '#b4b0a6', ash: '#8f8c84', slate: '#615f5a',
  graphite: '#3c3b38', ink: '#1e1d1b',
} as const satisfies Record<string, Color>

/**
 * The accents: earth and mineral colours, none at full strength. On a display a mouse tells them apart by how
 * light they are to it, and by nothing else: its cones respond to about 360 and 510 nm, and a display gives no
 * light near the first (./light.ts). A red looks dark to it.
 */
export const ACCENT = {
  /** Where the reward is, in every design that marks the place: the blue of the lab's own hallway, calmer. */
  reward: '#2f5f8f',
  /** Beside it, for a pattern in the reward's colour. */
  rewardLight: '#8fb0cc',
  teal: '#2f6b68', moss: '#66794b', ochre: '#c08c36', clay: '#a5583a', plum: '#6a4a63', sand: '#cdb38b',
} as const satisfies Record<string, Color>

/**
 * A floor with small pale specks, evenly strewn: the ground goes by under the animal as it runs, and no
 * place of it is like a landmark. But they lie in the same order on every tile, and so show which way is which.
 * Where a floor must not tell that, take specksAllRound() (./worlds.ts).
 */
export const speckled = (ground: Color, specks: Color): PatternSpec =>
  ({ kind: 'dots', period: 20, diameter: 0.7, coverage: 0.18, seed: 3, colors: [ground, specks] })

// ---- looks ----

/** A picture of a few colours, drawn point by point: a cue of its own, where no pattern will do. */
export interface Drawing {
  /** Pixels; powers of two, so that the smaller copies of the texture are even. */
  width: number
  height: number
  colors: readonly Color[]
  /** Which of the colours a point has; both coordinates from 0 to 1, from the lower left corner. */
  at(x: number, y: number): number
}

export interface Looks {
  readonly materials: Record<Id, Material>
  readonly textures: Record<Id, Texture>
  /** What has to be written beside the experiment. Several worlds may share one of these. */
  readonly images: Record<AssetPath, Uint8Array>
  /** Defines a material by a pattern or a plain colour and gives its id; `more` is added to it. */
  material(id: Id, look: PatternSpec, more?: Partial<Material>): Id
  /** Defines a material with a drawn picture, shown once on every face or, with a period, as tiles. */
  drawing(id: Id, drawing: Drawing, more?: Partial<Material> & { period?: Vec2 }): Id
  /** The sky with this name in public/skies, or a drawn one under this name. */
  sky(name: string, drawn?: CueSky): Skybox
}

const SKIES = new URL('../../public/skies/', import.meta.url)

/** An empty set of looks for one world; `images` of another world to share its folder. */
export function createLooks(images: Record<AssetPath, Uint8Array> = {}): Looks {
  const palette = createPalette()
  const { materials, textures, patterns } = palette.looks
  return {
    materials, textures, images,
    material(id, look, more) {
      palette.material(id, look)
      if (more) Object.assign(materials[id]!, more)
      for (const [path, pattern] of Object.entries(patterns)) images[path] ??= patternFile(pattern).bytes
      return id
    },
    drawing(id, drawing, { period, ...more } = {}) {
      const image = `assets/${kebab(id)}.png`
      images[image] = encodePng(paint(drawing))
      textures[id] = { image, ...(period ? { period } : {}) }
      materials[id] = { ...more, texture: id }
      return id
    },
    sky(name, drawn) {
      const image = `assets/${name}.exr`
      const read = () => new Uint8Array(fs.readFileSync(new URL(`${name}.exr`, SKIES)))
      images[image] ??= drawn ? cueSkyExr(drawn) : read()
      return { image }
    },
  }
}

const kebab = (id: string) => id.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()

/** Points looked at per pixel and side: sixteen steps between two colours. */
const FINE = 4

/** The drawing as an image with a palette, its edges softened in linear light. */
function paint({ width, height, colors, at }: Drawing): Parameters<typeof encodePng>[0] {
  const lights = colors.map(lightOf), palette: Rgb[] = [], known = new Map<string, number>()
  const pixels = new Uint8Array(width * height)
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const counts = colors.map(() => 0)
      for (let j = 0; j < FINE; j++) {
        for (let i = 0; i < FINE; i++) {
          counts[at((column + (i + 0.5) / FINE) / width, 1 - (row + (j + 0.5) / FINE) / height)]!++
        }
      }
      const key = counts.join()
      let index = known.get(key)
      if (index === undefined) {
        const light = [0, 1, 2].map(c =>
          lights.reduce((sum, l, k) => sum + l[c]! * counts[k]!, 0) / FINE ** 2) as Rgb
        known.set(key, index = palette.length)
        palette.push(mixDisplay(light, light, 0))
      }
      pixels[row * width + column] = index
    }
  }
  if (palette.length > 256) {
    throw new RangeError(`the drawing has ${palette.length} mixed colours; 256 fit into a palette`)
  }
  return { width, height, palette, pixels }
}

// ---- worlds ----

/**
 * A maze from a generator, as a world to go on with, and its images. The values must be right as they
 * are: a design says what it has, not what it nearly has.
 */
export function generated(id: string, values: ParameterValues): {
  world: World, images: Record<AssetPath, Uint8Array>, task: Task | null,
} {
  const generator = generatorById(id), { messages } = checkParameters(generator, values)
  if (messages.length) throw new RangeError(messages.map(m => `${m.key}: ${m.message}`).join('\n'))
  const scene = generator.build(values)
  return {
    world: generatedWorld(scene), task: scene.task,
    images: Object.fromEntries(generatedAssets(scene).map(({ path, bytes }) => [path, bytes])),
  }
}

/** How far a cue panel hangs before its wall, cm: enough that the two never flicker. */
const PANEL_GAP = 0.1

/**
 * A cue panel on the face of a wall. `at` is the point of the face, on the floor plan, before which its
 * middle hangs; `heading` is that of an animal looking straight at it.
 */
export function panel(id: Id, at: Vec2, heading: number, size: Vec2, base: number, material: Id): PlaneNode {
  // Off the wall is towards the animal: the way opposite to its heading
  const [dx, dz] = outward(heading, -PANEL_GAP)
  return {
    type: 'plane', id, size, position: [tidy(at[0] + dx), tidy(base + size[1] / 2), tidy(at[1] + dz)],
    ...(heading === 0 ? {} : { yaw: heading }), material,
  }
}

// ---- tasks ----

export const reward = (durationMs: number): Action => ({ reward: { durationMs } })
export const startTrial: Action = { trial: 'start' }
export const endTrial = (outcome: Id): Action => ({ trial: { end: outcome } })
export const startTimer = (timer: Id, duration: NumberOperand): Action => ({ timer: { start: timer, duration } })
export const cancelTimer = (timer: Id): Action => ({ timer: { cancel: timer } })
export const set = (values: Extract<Action, { set: unknown }>['set']): Action => ({ set: values })

/** A transition to a state, with what is done on the way. */
export const go = (goto: Id, ...actions: Action[]): Transition =>
  ({ ...(actions.length ? { do: actions } : {}), goto })
/** The same under a guard. */
export const when = (guard: GuardRef, goto: Id, ...actions: Action[]): Transition =>
  ({ if: guard, ...go(goto, ...actions) })

export interface PauseOptions {
  /** Seconds, or where to read them: a factor, a block parameter. */
  seconds: NumberOperand
  /** The state after it. */
  next: Id
  /** Where the animal is put meanwhile; without it, it stays where it is. */
  at?: Id
  /** Done first. */
  first?: Action[]
  /** Done at the end, before the world is seen again. */
  last?: Action[]
  timer?: Id
}

/**
 * The usual interval between two trials: the display is black and running has no effect, while the
 * animal is put back; then the world is there again.
 */
export function pause(options: PauseOptions): State {
  const { seconds, next, at, first = [], last = [], timer = 'interval' } = options
  return {
    entry: [
      ...first, { display: 'blank' }, { freeze: true }, ...(at === undefined ? [] : [{ teleport: at }]),
      startTimer(timer, seconds),
    ],
    on: { [`timer:${timer}`]: [go(next, ...last, { display: 'on' }, { freeze: false })] },
  }
}

// ---- designs ----

/** What the build function of a design gives; title and description come from the design itself. */
export interface Parts {
  worlds: Record<Id, World>
  /** Default: the first one. */
  initialWorld?: Id
  task?: Task
  renderer?: RendererSettings
  images: Record<AssetPath, Uint8Array>
  /** Default '1.0'; a file that uses what a later version added needs that one (ADR-0005 F6). */
  version?: ExperimentFile['version']
}

/**
 * The same task with its reward as a setting, so that whoever runs it can give a light animal more without a change of
 * the file, as in v0.3: every reward reads its size from the variable `rewardMs`. Not where a task gives rewards of
 * several sizes, or reads them from somewhere already: those differ for a reason.
 */
function offeringReward(design: Task): Task {
  const task = structuredClone(design)
  const rewards = [...actionLists(task)].flatMap(({ actions }) => actions).filter(action => 'reward' in action)
  const [size, ...others] = new Set(rewards.map(({ reward }) => 'durationMs' in reward ? reward.durationMs : null))
  if (typeof size !== 'number' || others.length) return design
  for (const action of rewards) action.reward = { durationMs: { var: 'rewardMs' } }
  task.variables = { ...task.variables, rewardMs: { initial: size, setting: { ...REWARD } } }
  return task
}

/** A design whose experiment file is put together from its worlds and its task. */
export function defineDesign(design: Omit<Design, 'build'> & { build(): Parts }): Design {
  return {
    ...design,
    build(): Built {
      const { worlds, initialWorld, task: asked, renderer, images, version = '1.0' } = design.build()
      const task = asked && offeringReward(asked)
      return {
        file: {
          format: EXPERIMENT_FORMAT, version: task === asked ? version : '1.1',
          meta: { title: design.title, description: `${design.lead} ${design.about}` },
          units: { length: 'cm' },
          // Along a corridor walls and floor are seen at a flat angle, where patterns blur without it
          renderer: { anisotropy: 8, ...renderer },
          worlds, initialWorld: initialWorld ?? Object.keys(worlds)[0]!, ...(task ? { task } : {}),
        },
        images,
      }
    },
  }
}
