// How the scene designer is set up at the moment: which workspace and tool are active, what the 3D
// view shows, which panels are open. Nothing of it belongs to the experiment. What a person would
// want to find again next time (theme, snapping, overlays, panel sizes) is remembered between
// sessions; what belongs to the moment (tool, open dialog) is not.
//
// A plain object: the interface makes it reactive (src/designer/ui/context.ts), tests use it as it is.
import { isRecord } from '../../experiment/mend.ts'
import type { Id } from '../../experiment/types.ts'
import { DEFAULT_SNAP, GRID_STEPS } from '../core/snapping.ts'
import type { SnapSettings } from '../core/snapping.ts'

export const WORKSPACES = ['world', 'task', 'file'] as const
export type Workspace = (typeof WORKSPACES)[number]

export type Tool = 'select' | 'box' | 'floor' | 'wall' | 'cylinder' | 'sphere' | 'panel' | 'zone' | 'spawn' | 'light' | 'measure'

export const VIEWS = ['perspective', 'top', 'front', 'back', 'left', 'right'] as const
export type View = (typeof VIEWS)[number]

/** 'stimulus': exactly the materials and lights of the experiment. 'studio': matte, evenly lit, with edges. */
export type Shading = 'studio' | 'stimulus'

export interface Overlays {
  grid: boolean
  zones: boolean
  spawns: boolean
  lights: boolean
  /** Names beside zones and spawns. */
  labels: boolean
  /** Lengths beside the selection. */
  dimensions: boolean
  /** The colliders the motion core will use. */
  colliders: boolean
  /** Where the animal can walk from the start. */
  walkable: boolean
}
export type Overlay = keyof Overlays

const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

/** Sizes of the whole interface, 1 is 100 %. */
export const SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75] as const

export type DialogName =
  | { name: 'new' }
  | { name: 'generator', generator: string, values?: Record<string, unknown>, mode: 'new' | 'world' | 'insert' | 'change' }
  | { name: 'array' }
  | { name: 'pattern', material?: Id }
  /** What the things that wear a material should wear instead, before it goes. */
  | { name: 'delete-material', material: Id }
  /** A rule that switches worlds when something happens. */
  | { name: 'switch', from?: Id, zone?: Id }
  | { name: 'sky' }
  | { name: 'shortcuts' }
  | { name: 'import-notes', notes: Array<{ severity: string, pointer: string, message: string }> }

/** What new shapes are made with, cm. */
export const NEW_SHAPE = { wallHeight: 10, wallThickness: 1, boxHeight: 10, floorThickness: 1 } as const

export interface Workbench {
  /** Whether an experiment is open; without one the start screen shows. */
  screen: 'start' | 'edit' | 'walk'
  workspace: Workspace
  tool: Tool
  view: View
  shading: Shading
  overlays: Overlays
  /** Walls between the camera and the maze are drawn as outlines only. */
  cutaway: boolean
  snap: SnapSettings
  theme: Theme
  /** The 3D view turns and moves so that the eye can follow, even where the system asks for less motion. */
  smooth: boolean
  /** Size of the interface: one of SCALES. */
  scale: number
  panels: { tree: boolean, inspector: boolean, tray: boolean }
  /** Pixels. A column of 0 is as wide as usual, which goes by the window (`widths` in src/designer/ui/context.ts). */
  sizes: { tree: number, inspector: number, tray: number }
  tray: 'problems' | 'materials'
  palette: boolean
  dialog: DialogName | null
  /** The thing whose name is being edited in the tree. */
  renaming: string | null
  /** The search field of the list should get the cursor (asked for by a command; it goes out by itself). */
  finding: boolean
  walkFrom: 'start' | 'view'
  /** The text in the File workspace is no experiment right now; the other workspaces show the last version that was one. */
  unreadable: boolean
}

export const defaultWorkbench = (): Workbench => ({
  screen: 'start',
  workspace: 'world',
  tool: 'select',
  view: 'perspective',
  shading: 'studio',
  overlays: { grid: true, zones: true, spawns: true, lights: true, labels: true, dimensions: true, colliders: false, walkable: false },
  cutaway: true,
  snap: { ...DEFAULT_SNAP },
  theme: 'system',
  smooth: false,
  scale: 1,
  panels: { tree: true, inspector: true, tray: false },
  sizes: { tree: 0, inspector: 0, tray: 208 },
  tray: 'problems',
  palette: false,
  dialog: null,
  renaming: null,
  finding: false,
  walkFrom: 'start',
  unreadable: false,
})

export const WORKBENCH_KEY = 'three-maze-designer-workbench-1'

/** The parts that are kept between sessions. */
export const KEPT = ['shading', 'overlays', 'cutaway', 'snap', 'theme', 'smooth', 'scale', 'panels', 'sizes'] as const

export function saveWorkbench(bench: Workbench, storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(WORKBENCH_KEY, JSON.stringify(Object.fromEntries(KEPT.map(key => [key, bench[key]]))))
  } catch {
    // a full or blocked storage loses the settings of one session, nothing else
  }
}

/** The defaults with what was kept from last time; values that no longer fit are left at the default. */
export function loadWorkbench(storage: Pick<Storage, 'getItem'>): Workbench {
  const bench = defaultWorkbench()
  let from: unknown
  try {
    from = JSON.parse(storage.getItem(WORKBENCH_KEY) ?? 'null')
  } catch {
    return bench
  }
  if (!isRecord(from)) return bench
  const merge = <T extends object>(into: T, value: unknown) => {
    if (!isRecord(value)) return
    for (const key of Object.keys(into) as Array<keyof T>) {
      const next = (value as T)[key]
      if (typeof next === typeof into[key] && (typeof next !== 'number' || (Number.isFinite(next) && next > 0))) into[key] = next
    }
  }
  if (from.shading === 'studio' || from.shading === 'stimulus') bench.shading = from.shading
  for (const key of ['cutaway', 'smooth'] as const) if (typeof from[key] === 'boolean') bench[key] = from[key]
  if ((THEMES as readonly unknown[]).includes(from.theme)) bench.theme = from.theme as Theme
  if ((SCALES as readonly unknown[]).includes(from.scale)) bench.scale = from.scale as number
  for (const key of ['overlays', 'snap', 'panels', 'sizes'] as const) merge(bench[key], from[key])
  if (!(GRID_STEPS as readonly number[]).includes(bench.snap.grid)) bench.snap.grid = DEFAULT_SNAP.grid
  return bench
}
