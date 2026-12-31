// Everything a person can tell the scene designer to do, in one table: the menus, the context menu,
// the keyboard and the command list (Ctrl+K) all read it, so that a command has one name, one
// shortcut and one rule for when it applies. The work itself is in src/designer/core (changes of
// the file) and src/designer/app/model.ts (opening, saving, checking).
import type { LengthUnit, SceneNode, Vec3 } from '../../experiment/types.ts'
import * as edit from '../core/commands.ts'
import type { Edge } from '../core/commands.ts'
import { changeUnit, copy, paste, readClip } from '../core/clip.ts'
import type { Clip } from '../core/clip.ts'
import { boundsCenter } from '../core/geometry.ts'
import { isNamed, sharedWith } from '../core/mentions.ts'
import { idsOf, isPlaced, parseRef, ref } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { GRID_STEPS } from '../core/snapping.ts'
import { findNode, shapesOf } from '../core/tree.ts'
import type { Scope } from '../core/tree.ts'
import { listed, plural } from '../core/words.ts'
import { addWorld, duplicateWorld, emptyWorld, removeWorld } from '../core/worlds.ts'
import type { AssetData, AssetStore } from '../files/assets.ts'
import { startIn } from '../task/rules.ts'
import type { DesignerModel } from './model.ts'
import { SCALES } from './workbench.ts'
import type { Overlay, Shading, Theme, Tool, View, Workbench, Workspace } from './workbench.ts'

export type CommandGroup = 'File' | 'Edit' | 'Arrange' | 'Draw' | 'View' | 'Worlds' | 'Walk' | 'Go to' | 'Help'

type Arrow = 'Left' | 'Right' | 'Up' | 'Down'

/** What a command may use. The interface provides it (src/designer/ui/context.ts). */
export interface CommandContext {
  model: DesignerModel
  bench: Workbench
  view: {
    frame(refs?: readonly Ref[]): void
    /** The way an arrow key points in the picture, as a step of 1 cm along an axis of the world. */
    wayOf(arrow: Arrow): Vec3
    /** Turns the view from above by a quarter. */
    turnPlan(): void
  }
  clipboard: { write(text: string): Promise<void>, read(): Promise<string> }
  /** Short message at the bottom of the window; `undo` offers to take the last step back. */
  notify(message: string, options?: { undo?: boolean, tone?: 'plain' | 'good' | 'bad' }): void
  open(): Promise<unknown>
  /** False if it was cancelled or failed. */
  save(as?: boolean): Promise<boolean>
  /** Puts its file on the control window's list, from which sessions start; null in a browser, which has none. */
  addToList: (() => Promise<void>) | null
  /** Every world becomes a maze of that list, for a Python experiment of v0.3. */
  addAsMazes(): Promise<void>
  exportV0(): Promise<void>
  exportDrawing(): Promise<void>
  close(): Promise<void>
}

export interface Command {
  id: string
  title: string
  group: CommandGroup
  /** Shortcuts as people read them: 'Ctrl+Shift+Z'. The first is shown. */
  keys?: string[]
  /** A Phosphor icon name (src/ui/icons.ts). */
  icon?: string
  /** Other words that find it in the command list. */
  words?: string
  /** Whether it applies now; default always. */
  when?(context: CommandContext): boolean
  /** Whether it is switched on, for commands that switch something. */
  on?(context: CommandContext): boolean
  /** Also while a text field has the focus. */
  global?: boolean
  /** Goes on for as long as its key is held; every other command acts once for each press. */
  repeats?: boolean
  run(context: CommandContext): void | Promise<void>
}

const editing = ({ bench }: CommandContext) => bench.screen === 'edit'
/** A file that cannot be read yet has a text and nothing else: what stands in for its worlds is empty, and never saved. */
const readable = (context: CommandContext) => editing(context) && context.model.brokenText === null
const inWorld = (context: CommandContext) => editing(context) && context.bench.workspace === 'world'
const placed = ({ model }: CommandContext) => model.doc.selection.filter(isPlaced)
const movable = (context: CommandContext) => placed(context).filter(r => !context.model.isLocked(r))
const some = (context: CommandContext) => inWorld(context) && movable(context).length > 0
/** The selected nodes, with the groups they are in. */
const nodes = ({ model: { doc } }: CommandContext) => idsOf(doc.selection, 'object').flatMap(id => findNode(doc.world, id) ?? [])
const someOf = (type: SceneNode['type']) => (context: CommandContext) => some(context) && nodes(context).some(({ node }) => node.type === type)
const manyWorlds = (context: CommandContext) => editing(context) && Object.keys(context.model.doc.file.worlds).length > 1

/**
 * What Delete is for: the things of the world that is on the page, but for locked ones, and materials. A state that was
 * selected in the Task workspace stays selected here; only that workspace removes it, with all that leads to it.
 */
const removable = ({ model, bench }: CommandContext) => model.doc.selection.filter(r =>
  isPlaced(r) ? bench.workspace === 'world' && !model.isLocked(r) : /^(material|texture):/.test(r))

/** What the task still asks for in this world after some things were deleted: it names them for all worlds alike. */
function stillNamed({ file, worldId }: Scope, gone: readonly Ref[]): string | null {
  const named = (['zone', 'spawn'] as const).flatMap(kind => idsOf(gone, kind).filter(id => isNamed(file, kind, id))
    .map(id => ({ id, left: sharedWith(file, worldId, kind, id) })))
  const lost = named.filter(({ left }) => !left.length)
  if (lost.length) return `Deleted, but the task still names ${listed(lost.map(({ id }) => id))}`
  if (!named.length) return null
  const worlds = [...new Set(named.flatMap(({ left }) => left))]
  return `Deleted here, but the task still names ${listed(named.map(({ id }) => id))}, which only ${listed(worlds)} ${worlds.length > 1 ? 'have' : 'has'} now`
}

/** What was duplicated last and what came of it, so that doing it again continues the row; `at`: in the experiment with these images. */
let duplicated: { at: AssetStore, from: readonly Ref[], made: readonly Ref[] } | null = null

function editSelection(context: CommandContext, label: string, change: (draft: Scope, refs: readonly Ref[]) => readonly Ref[] | void) {
  const refs = movable(context)
  if (refs.length) context.model.doc.edit(label, draft => change(draft, refs))
}

const align = (id: string, title: string, axis: 0 | 1 | 2, edge: Edge, icon: string): Command => ({
  id: `align-${id}`, title: `Align ${title}`, group: 'Arrange', icon, words: 'line up',
  when: context => inWorld(context) && movable(context).length > 1,
  run: context => editSelection(context, `Align ${title}`, (d, refs) => edit.align(d, refs, axis, edge)),
})

const spread = (id: string, title: string, axis: 0 | 2, icon: string): Command => ({
  id: `distribute-${id}`, title, group: 'Arrange', icon, words: 'distribute equal gaps spacing',
  when: context => inWorld(context) && movable(context).length > 2,
  run: context => editSelection(context, title, (d, refs) => edit.distribute(d, refs, axis)),
})

const nudge = (arrow: Arrow, big: boolean): Command => ({
  id: `nudge-${arrow.toLowerCase()}${big ? '-far' : ''}`, title: `Nudge ${arrow.toLowerCase()}${big ? ' by ten steps' : ''}`, group: 'Arrange',
  keys: [`${big ? 'Shift+' : ''}Arrow${arrow}`], when: some, repeats: true,
  run(context) {
    const step = context.bench.snap.grid * (big ? 10 : 1)
    const offset = context.view.wayOf(arrow).map(v => v * step) as Vec3
    context.model.doc.edit('Nudge', d => edit.move(d, movable(context), offset), { coalesce: 'nudge' })
  },
})

const turn = (id: string, title: string, degrees: number, keys: string[], icon: string): Command => ({
  id, title, group: 'Arrange', keys, icon, when: some, repeats: true, words: 'rotate turn',
  run: context => editSelection(context, title, (d, refs) => edit.rotate(d, refs, degrees)),
})

const mirror = (axis: 'x' | 'z', title: string, icon: string): Command => ({
  id: `mirror-${axis}`, title, group: 'Arrange', icon, when: some, words: 'mirror flip copy symmetric other side',
  run(context) {
    // Across the start: mazes are built around x = 0 (the stem) and z = 0 (the start)
    editSelection(context, title, (d, refs) => edit.mirror(d, refs, axis))
    context.notify(`${plural(context.model.doc.selection.length, 'mirrored copy', 'mirrored copies')} made`, { undo: true })
  },
})

const tool = (id: Tool, title: string, key: string, icon: string, words = ''): Command => ({
  id: `tool-${id}`, title, group: 'Draw', keys: [key], icon, words, when: inWorld,
  on: ({ bench }) => bench.tool === id, run: ({ bench }) => { bench.tool = id },
})

const view = (id: View, title: string, key: string, icon: string, words: string): Command => ({
  id: `view-${id}`, title, group: 'View', keys: [key], icon, words: `camera look ${words}`, when: inWorld,
  on: ({ bench }) => bench.view === id, run: ({ bench }) => { bench.view = id },
})

/** The next one of some steps, up or down; the last ones stay what they are. */
const stepIn = (steps: readonly number[], now: number, by: 1 | -1): number =>
  steps[Math.max(0, Math.min(steps.length - 1, steps.indexOf(now) + by))]!

const grid = (id: string, title: string, key: string, by: 1 | -1): Command => ({
  id, title, group: 'View', keys: [key], icon: 'grid-four', when: inWorld,
  run({ bench }) { bench.snap.grid = stepIn(GRID_STEPS, bench.snap.grid, by) },
})

const scale = (id: string, title: string, keys: string[], icon: string, by: 1 | -1): Command => ({
  id, title, group: 'View', keys, icon, global: true, words: 'zoom text size bigger scale', when: ({ bench }) => stepIn(SCALES, bench.scale, by) !== bench.scale,
  run({ bench }) { bench.scale = stepIn(SCALES, bench.scale, by) },
})

const theme = (id: Theme, title: string, icon: string): Command => ({
  id: `theme-${id}`, title, group: 'View', icon, words: 'theme', on: ({ bench }) => bench.theme === id, run: ({ bench }) => { bench.theme = id },
})

const panel = (id: 'tree' | 'inspector', title: string, key: string, icon: string, words?: string): Command => ({
  id: `panel-${id}`, title, group: 'View', keys: [key], icon, words, when: editing,
  on: ({ bench }) => bench.panels[id], run: ({ bench }) => { bench.panels[id] = !bench.panels[id] },
})

const tray = (id: Workbench['tray'], title: string, key: string, icon: string, words: string): Command => ({
  id, title, group: 'View', keys: [key], icon, words, when: editing, on: ({ bench }) => bench.panels.tray && bench.tray === id,
  run({ bench }) {
    bench.panels.tray = !(bench.panels.tray && bench.tray === id)
    bench.tray = id
  },
})

const worldBeside = (id: string, title: string, key: string, icon: string, by: 1 | -1): Command => ({
  id, title, group: 'Worlds', keys: [key], icon, global: true, when: manyWorlds,
  run({ model: { doc } }) {
    const names = Object.keys(doc.file.worlds)
    doc.enter(names[(names.indexOf(doc.worldId) + by + names.length) % names.length]!)
  },
})

const overlay = (id: Overlay, title: string, icon: string, words = ''): Command => ({
  id: `show-${id}`, title: `Show ${title}`, group: 'View', icon, words, when: inWorld,
  on: ({ bench }) => bench.overlays[id], run: ({ bench }) => { bench.overlays[id] = !bench.overlays[id] },
})

const shading = (id: Shading, title: string, words: string): Command => ({
  id: `shading-${id}`, title, group: 'View', words, icon: id === 'stimulus' ? 'eye' : 'cube', when: inWorld,
  on: ({ bench }) => bench.shading === id, run: ({ bench }) => { bench.shading = id },
})

const workspace = (id: Workspace, title: string, key: string, icon: string): Command => ({
  id: `go-${id}`, title: `Go to ${title}`, group: 'Go to', keys: [key], icon, global: true,
  when: id === 'file' ? editing : readable,
  on: ({ bench }) => bench.workspace === id, run: ({ bench }) => { bench.workspace = id },
})

const unit = (to: LengthUnit, name: string): Command => ({
  id: `unit-${to}`, title: `Write lengths in ${name}`, group: 'File', words: 'unit cm mm m convert', when: readable,
  on: ({ model }) => model.doc.file.units.length === to,
  run: ({ model }) => { model.doc.edit(`Lengths in ${to}`, d => changeUnit(d.file, to), { whole: true }) },
})

/**
 * The pictures of what was copied last, by path, with the text that went to the clipboard. The text only
 * names them; in another experiment the name would lead nowhere, or to another picture.
 */
let copied: { text: string, from: AssetStore, images: Promise<Array<[string, AssetData | null]>> } | null = null

async function copySelection({ model, clipboard }: CommandContext): Promise<number> {
  const { selection, scope } = model.doc, { assets } = model
  const clip = copy(scope, selection)
  if (!clip) return 0
  const text = JSON.stringify(clip, null, 2)
  const paths = [...new Set(Object.values(clip.textures ?? {}).map(({ image }) => image))]
  // Read now: this experiment may be closed when it is pasted
  copied = { text, from: assets, images: Promise.all(paths.map(async path => [path, await assets.bytes(path).catch(() => null)])) }
  await clipboard.write(text)
  return selection.length
}

/** Adds the pictures of a clip from another experiment to this one, each under the name it can have here. */
async function bringPictures({ assets }: DesignerModel, clip: Clip, text: string): Promise<void> {
  // The clipboard of Windows has line ends of its own
  if (copied?.text !== text.replaceAll('\r\n', '\n') || copied.from === assets) return
  const names = new Map((await copied.images).flatMap(([path, data]) => data ? [[path, assets.add(path, data)] as const] : []))
  for (const texture of Object.values(clip.textures ?? {})) texture.image = names.get(texture.image) ?? texture.image
}

export const COMMANDS: readonly Command[] = [
  // ---- file ----
  { id: 'new', title: 'New experiment', group: 'File', keys: ['Ctrl+N'], icon: 'file-plus', global: true, words: 'create template maze', run: ({ bench }) => { bench.dialog = { name: 'new' } } },
  { id: 'open', title: 'Open', group: 'File', keys: ['Ctrl+O'], icon: 'folder-open', global: true, words: 'import v0 maze json', run: context => context.open() },
  { id: 'save', title: 'Save', group: 'File', keys: ['Ctrl+S'], icon: 'floppy-disk', global: true, when: editing, run: async (context) => { await context.save() } },
  { id: 'save-as', title: 'Save as', group: 'File', keys: ['Ctrl+Shift+S'], icon: 'floppy-disk', global: true, when: editing, run: async (context) => { await context.save(true) } },
  {
    id: 'add-to-list', title: 'Use it in the program', group: 'File', icon: 'monitor', words: 'add to the list experiments session rig animal run',
    when: context => readable(context) && !!context.addToList, run: context => context.addToList!(),
  },
  { id: 'add-as-mazes', title: 'Use it with a Python experiment (v0.3)', group: 'File', icon: 'monitor', words: 'add its worlds to the list mazes rig animal', when: readable, run: context => context.addAsMazes() },
  { id: 'export-v0', title: 'Export for an older program (v0 maze)', group: 'File', icon: 'export', words: 'v0.3 today run rig', when: readable, run: context => context.exportV0() },
  { id: 'export-drawing', title: 'Export the plan as a drawing', group: 'File', icon: 'image', words: 'svg png figure methods paper', when: readable, run: context => context.exportDrawing() },
  unit('cm', 'centimetres'), unit('mm', 'millimetres'), unit('m', 'metres'),
  { id: 'close', title: 'Close the experiment', group: 'File', icon: 'x', when: editing, words: 'start screen', run: context => context.close() },

  // ---- edit ----
  {
    id: 'undo', title: 'Undo', group: 'Edit', keys: ['Ctrl+Z'], icon: 'arrow-u-up-left', when: context => editing(context) && context.model.doc.undoLabel !== null,
    repeats: true, run: ({ model }) => { model.doc.undo() },
  },
  {
    id: 'redo', title: 'Redo', group: 'Edit', keys: ['Ctrl+Shift+Z', 'Ctrl+Y'], icon: 'arrow-u-up-right', when: context => editing(context) && context.model.doc.redoLabel !== null,
    repeats: true, run: ({ model }) => { model.doc.redo() },
  },
  {
    id: 'cut', title: 'Cut', group: 'Edit', keys: ['Ctrl+X'], icon: 'scissors', when: some,
    async run(context) {
      if (await copySelection(context)) editSelection(context, 'Cut', edit.remove)
    },
  },
  {
    id: 'copy', title: 'Copy', group: 'Edit', keys: ['Ctrl+C'], icon: 'copy', words: 'json clipboard', when: context => inWorld(context) && placed(context).length > 0,
    async run(context) {
      const n = await copySelection(context)
      if (n) context.notify(`${plural(n, 'thing')} copied as text`)
    },
  },
  {
    id: 'paste', title: 'Paste', group: 'Edit', keys: ['Ctrl+V'], icon: 'clipboard-text', words: 'json clipboard', when: inWorld,
    async run(context) {
      const { model, bench } = context
      const text = await context.clipboard.read()
      const clip = readClip(text, model.doc.file.units.length)
      if (!clip) {
        context.notify('The clipboard holds no objects of an experiment', { tone: 'bad' })
        return
      }
      await bringPictures(model, clip, text)
      // Beside the original, so that the copy is seen; one grid step is enough for that
      const step = Math.max(1, bench.snap.grid)
      model.doc.edit('Paste', d => paste(d, clip, [step, 0, step]))
    },
  },
  {
    id: 'duplicate', title: 'Duplicate', group: 'Edit', keys: ['Ctrl+D'], icon: 'copy-simple', when: some, words: 'copy repeat again',
    run(context) {
      const { doc, assets } = context.model
      const refs = movable(context)
      // Duplicating a duplicate that was moved repeats the move: one drag makes a whole row
      let offset: Vec3 = [context.bench.snap.grid, 0, context.bench.snap.grid]
      const last = duplicated
      if (last?.at === assets && refs.length === last.made.length && refs.every((r, i) => r === last.made[i])) {
        const before = edit.selectionBounds(doc.scope, last.from)
        const now = edit.selectionBounds(doc.scope, refs)
        if (before && now) offset = boundsCenter(now).map((v, i) => v - boundsCenter(before)[i]!) as Vec3
      }
      doc.edit('Duplicate', (d) => {
        const made = edit.duplicate(d, refs)
        edit.move(d, made, offset)
        return made
      })
      duplicated = { at: assets, from: refs, made: doc.selection }
    },
  },
  {
    id: 'delete', title: 'Delete', group: 'Edit', keys: ['Delete', 'Backspace'], icon: 'trash',
    when: context => editing(context) && context.bench.workspace !== 'file' && removable(context).length > 0,
    run(context) {
      const { model: { doc }, bench } = context
      const refs = removable(context).filter(r => r !== 'spawn:start')
      const [only] = refs
      if (!only) {
        context.notify('The start stays: every session starts there')
        return
      }
      if (refs.length === 1 && only.startsWith('material:') && edit.usage(doc.world).get(only)) {
        bench.dialog = { name: 'delete-material', material: parseRef(only).id }
        return
      }
      if (!doc.edit('Delete', d => edit.remove(d, refs))) return
      const missed = stillNamed(doc.scope, refs)
      if (missed) context.notify(missed, { undo: true, tone: 'bad' })
    },
  },
  {
    id: 'select-all', title: 'Select all', group: 'Edit', keys: ['Ctrl+A'], icon: 'selection-all', when: inWorld,
    run({ model }) {
      const { world } = model.doc
      const refs: Ref[] = [
        ...world.objects.map(({ id }) => ref('object', id)), ...Object.keys(world.zones ?? {}).map(id => ref('zone', id)),
        ...Object.keys(world.spawns).map(id => ref('spawn', id)),
        // The sun is a direction: from its place far away it would move the middle of what is turned
        ...(world.lights ?? []).flatMap(({ type }, i) => type === 'point' ? [ref('light', i)] : []),
      ]
      model.doc.select(refs.filter(r => !model.isHidden(r) && !model.isLocked(r)))
    },
  },
  {
    id: 'find', title: 'Find in the list', group: 'Edit', keys: ['Ctrl+F'], icon: 'magnifying-glass', words: 'search filter name', global: true, when: context => editing(context) && context.bench.workspace !== 'file',
    run({ bench }) {
      bench.panels.tree = true
      bench.finding = true
    },
  },
  {
    id: 'select-same', title: 'Select everything with this material', group: 'Edit', icon: 'paint-bucket', words: 'similar same material',
    when: context => inWorld(context) && nodes(context).length > 0,
    run(context) {
      const { model } = context
      const materials = new Set(nodes(context).flatMap(({ node }) => node.type === 'group' ? [] : [node.material]))
      model.doc.select(model.doc.world.objects.flatMap(shapesOf).filter(({ material }) => materials.has(material))
        .map(({ id }): Ref => ref('object', id)).filter(r => !model.isHidden(r)))
    },
  },
  {
    id: 'select-parent', title: 'Select the group', group: 'Edit', keys: ['Shift+Enter'], icon: 'arrow-bend-up-left',
    when: context => inWorld(context) && nodes(context).some(({ ancestors }) => ancestors.length),
    run: context => context.model.doc.select(nodes(context).flatMap(({ ancestors }) => ancestors.slice(-1)).map(({ id }): Ref => ref('object', id))),
  },
  {
    id: 'rename', title: 'Rename', group: 'Edit', keys: ['F2'], icon: 'cursor-text', when: context => editing(context) && context.model.doc.selection.length === 1,
    run({ bench, model }) {
      bench.panels.tree = true
      bench.renaming = model.doc.selection[0]!
    },
  },
  {
    id: 'group', title: 'Group', group: 'Edit', keys: ['Ctrl+G'], icon: 'stack', when: context => some(context) && nodes(context).length > 0,
    run: context => editSelection(context, 'Group', edit.group),
  },
  {
    id: 'ungroup', title: 'Ungroup', group: 'Edit', keys: ['Ctrl+Shift+G'], icon: 'stack-simple',
    when: someOf('group'), run: context => editSelection(context, 'Ungroup', edit.ungroup),
  },
  {
    id: 'hide', title: 'Hide or show', group: 'Edit', keys: ['H'], icon: 'eye-slash', when: context => inWorld(context) && placed(context).length > 0,
    run(context) {
      const { model } = context
      const refs = placed(context), isHiding = !refs.every(r => model.isHidden(r))
      model.setHidden(refs, isHiding)
      if (isHiding) context.notify(`${plural(refs.length, 'thing')} hidden here (still in the experiment)`)
    },
  },
  {
    id: 'show-all', title: 'Show everything that is hidden', group: 'Edit', keys: ['Shift+H'], icon: 'eye', when: context => inWorld(context) && context.model.notes.hidden.length > 0,
    run: ({ model }) => model.showAll(),
  },
  {
    id: 'lock', title: 'Lock or unlock', group: 'Edit', keys: ['Ctrl+L'], icon: 'lock-simple', when: context => inWorld(context) && placed(context).length > 0,
    run(context) {
      const refs = placed(context)
      context.model.setLocked(refs, !refs.every(r => context.model.isLocked(r)))
    },
  },

  // ---- arrange ----
  turn('turn-left', 'Turn left by 90 degrees', 90, ['R'], 'arrow-counter-clockwise'),
  turn('turn-right', 'Turn right by 90 degrees', -90, ['Shift+R'], 'arrow-clockwise'),
  mirror('x', 'Mirror a copy to the other side', 'flip-horizontal'),
  mirror('z', 'Mirror a copy front to back', 'flip-vertical'),
  {
    id: 'drop', title: 'Put on the floor', group: 'Arrange', keys: ['End'], icon: 'arrow-line-down', when: some, words: 'drop ground',
    run: context => editSelection(context, 'Put on the floor', edit.putOnFloor),
  },
  { id: 'array', title: 'Repeat in a row or a ring', group: 'Arrange', icon: 'dots-nine', when: some, words: 'array copies pillars radial', run: ({ bench }) => { bench.dialog = { name: 'array' } } },
  align('left', 'left edges', 0, 'min', 'align-left'),
  align('center-x', 'centres left to right', 0, 'center', 'align-center-horizontal'),
  align('right', 'right edges', 0, 'max', 'align-right'),
  align('far', 'far edges', 2, 'min', 'align-top'),
  align('center-z', 'centres front to back', 2, 'center', 'align-center-vertical'),
  align('near', 'near edges', 2, 'max', 'align-bottom'),
  spread('x', 'Equal gaps left to right', 0, 'columns'),
  spread('z', 'Equal gaps front to back', 2, 'rows'),
  {
    id: 'to-box', title: 'Turn walls into boxes', group: 'Arrange', icon: 'cube', words: 'convert', when: someOf('wall'),
    run: context => editSelection(context, 'Turn walls into boxes', (d, refs) => edit.convert(d, refs, 'box')),
  },
  {
    id: 'to-wall', title: 'Turn boxes into walls', group: 'Arrange', icon: 'wall', words: 'convert', when: someOf('box'),
    run: context => editSelection(context, 'Turn boxes into walls', (d, refs) => edit.convert(d, refs, 'wall')),
  },
  ...(['Left', 'Right', 'Up', 'Down'] as const).flatMap(arrow => [false, true].map(big => nudge(arrow, big))),

  // ---- draw ----
  tool('select', 'Select', 'V', 'cursor', 'move pointer'),
  tool('box', 'Draw a box', 'B', 'cube', 'block'),
  tool('floor', 'Draw a floor', 'F', 'parallelogram', 'slab ground'),
  tool('wall', 'Draw walls', 'W', 'wall', 'corridor'),
  tool('cylinder', 'Draw a cylinder', 'C', 'cylinder', 'pillar column landmark'),
  tool('sphere', 'Draw a ball', 'O', 'sphere', 'sphere landmark'),
  tool('panel', 'Put a cue panel on a wall', 'P', 'image-square', 'plane poster picture cue'),
  tool('zone', 'Draw a zone', 'Z', 'selection', 'trigger reward goal region'),
  tool('spawn', 'Place a spawn point: where the animal is put', 'N', 'navigation-arrow', 'start teleport'),
  tool('light', 'Place a light', 'L', 'lightbulb', 'lamp'),
  tool('measure', 'Measure a distance', 'M', 'ruler', 'length'),
  { id: 'insert-part', title: 'Insert a maze part', group: 'Draw', icon: 'puzzle-piece', when: inWorld, words: 'corridor doorway steps pillars generator', run: ({ bench }) => { bench.dialog = { name: 'generator', generator: 'corridor', mode: 'insert' } } },
  {
    id: 'change-maze', title: 'Change the maze parameters', group: 'Draw', icon: 'sliders-horizontal', words: 'generator length width arms',
    when: context => inWorld(context) && context.model.regenerable !== null,
    run({ bench, model }) {
      const made = model.regenerable
      if (made) bench.dialog = { name: 'generator', generator: made.generator, values: made.values, mode: 'change' }
    },
  },

  // ---- view ----
  view('perspective', 'Perspective view', '4', 'perspective', '3d turn'),
  view('top', 'Top view', '1', 'square-split-vertical', 'flat from above plan'),
  view('front', 'Front view', '2', 'square-split-horizontal', 'flat from the side'),
  view('back', 'Back view', 'Shift+2', 'square-split-horizontal', 'flat from the side behind'),
  view('right', 'Right view', '3', 'square-half', 'flat from the side'),
  view('left', 'Left view', 'Shift+3', 'square-half', 'flat from the side'),
  {
    id: 'frame', title: 'Show the selection', group: 'View', keys: ['.'], icon: 'corners-out', when: inWorld, words: 'zoom focus fit',
    run: ({ view, model }) => view.frame(model.doc.selection.filter(isPlaced)),
  },
  { id: 'frame-all', title: 'Show everything', group: 'View', keys: ['Home'], icon: 'arrows-out', when: inWorld, words: 'zoom fit all', run: ({ view }) => view.frame() },
  {
    id: 'turn-plan', title: 'Turn the plan by a quarter', group: 'View', keys: ['Shift+1'], icon: 'arrow-clockwise', words: 'rotate top north',
    when: context => inWorld(context) && context.bench.view === 'top', run: ({ view }) => view.turnPlan(),
  },
  shading('studio', 'Studio look, to build with', 'studio matte edges'),
  shading('stimulus', 'Stimulus look, as the animal sees it', 'stimulus exact materials lights'),
  overlay('grid', 'the grid', 'grid-four'),
  overlay('zones', 'zones', 'selection'),
  overlay('spawns', 'spawn points', 'navigation-arrow'),
  overlay('lights', 'lights', 'lightbulb'),
  overlay('labels', 'names', 'text-t', 'labels'),
  overlay('dimensions', 'lengths', 'ruler', 'dimensions size'),
  overlay('colliders', 'collisions', 'bounding-box', 'colliders physics bumps'),
  overlay('walkable', 'where the animal can walk', 'footprints', 'walkable reachable area'),
  { id: 'cutaway', title: 'Cut away near walls', group: 'View', icon: 'cards', words: 'x-ray see through hide walls', when: inWorld, on: ({ bench }) => bench.cutaway, run: ({ bench }) => { bench.cutaway = !bench.cutaway } },
  { id: 'snap', title: 'Snap to grid and objects', group: 'View', keys: ['S'], icon: 'magnet', when: inWorld, on: ({ bench }) => bench.snap.enabled, run: ({ bench }) => { bench.snap.enabled = !bench.snap.enabled } },
  grid('grid-finer', 'Finer grid', '[', -1),
  grid('grid-coarser', 'Coarser grid', ']', 1),
  panel('tree', 'Contents list', 'Ctrl+1', 'sidebar-simple'),
  panel('inspector', 'Data sheet', 'Ctrl+2', 'sliders-horizontal', 'properties inspector'),
  tray('problems', 'Problems', 'Ctrl+3', 'warning', 'errors warnings checks'),
  tray('materials', 'Materials', 'Ctrl+4', 'swatches', 'textures patterns gratings colours'),
  { id: 'sky', title: 'Choose a sky', group: 'Draw', icon: 'cloud-sun', when: readable, words: 'background horizon landmarks exr clouds photograph', run: ({ bench }) => { bench.dialog = { name: 'sky' } } },
  { id: 'new-pattern', title: 'New pattern material', group: 'Draw', icon: 'grid-nine', when: readable, words: 'grating stripes checker dots texture cue', run: ({ bench }) => { bench.dialog = { name: 'pattern' } } },
  theme('light', 'Light appearance', 'sun'),
  theme('dark', 'Dark appearance', 'moon'),
  theme('system', 'Light or dark as the system', 'circle-half'),
  {
    // Windows shows no animations when it is set to best performance, too: then the view jumps to another side
    id: 'smooth', title: 'Always turn the view smoothly', group: 'View', icon: 'cube-focus', words: 'animation motion camera jumps',
    on: ({ bench }) => bench.smooth, run: ({ bench }) => { bench.smooth = !bench.smooth },
  },
  scale('scale-up', 'Larger interface', ['Ctrl+=', 'Ctrl++'], 'plus', 1),
  scale('scale-down', 'Smaller interface', ['Ctrl+-'], 'minus', -1),
  { id: 'scale-usual', title: 'Usual size of the interface', group: 'View', keys: ['Ctrl+0'], global: true, icon: 'monitor', words: 'zoom reset scale', when: ({ bench }) => bench.scale !== 1, run: ({ bench }) => { bench.scale = 1 } },

  // ---- worlds ----
  {
    id: 'world-add', title: 'Add an empty world', group: 'Worlds', icon: 'plus', when: readable, words: 'scene context second environment multi',
    run: ({ model }) => { model.doc.edit('Add a world', ({ file }) => addWorld(file, emptyWorld()), { whole: true }) },
  },
  { id: 'world-generate', title: 'Add a world from a maze generator', group: 'Worlds', icon: 'plus', when: readable, words: 'scene context second environment multi', run: ({ bench }) => { bench.dialog = { name: 'generator', generator: 'linearTrack', mode: 'world' } } },
  {
    id: 'world-duplicate', title: 'Duplicate this world', group: 'Worlds', icon: 'copy-simple', when: readable, words: 'scene context copy variant A B',
    run: ({ model }) => { model.doc.edit('Duplicate the world', ({ file, worldId }) => duplicateWorld(file, worldId), { whole: true }) },
  },
  {
    id: 'world-remove', title: 'Remove this world', group: 'Worlds', icon: 'trash', words: 'scene delete', when: manyWorlds,
    run(context) {
      const name = context.model.doc.worldId
      context.model.doc.edit('Remove the world', ({ file, worldId }) => removeWorld(file, worldId), { whole: true })
      context.notify(`World ${name} removed`, { undo: true })
    },
  },
  {
    id: 'world-first', title: 'Start sessions in this world', group: 'Worlds', icon: 'flag', words: 'initial scene',
    when: context => editing(context) && context.model.doc.file.initialWorld !== context.model.doc.worldId,
    run: ({ model }) => { model.doc.edit('Start in this world', draft => startIn(draft, draft.worldId), { whole: true }) },
  },
  { id: 'switch-rule', title: 'Switch worlds when something happens', group: 'Worlds', icon: 'globe-simple', when: readable, words: 'scene switch condition automatic rule trials zone time', run: ({ bench }) => { bench.dialog = { name: 'switch' } } },
  worldBeside('world-previous', 'Previous world', 'Ctrl+PageUp', 'caret-left', -1),
  worldBeside('world-next', 'Next world', 'Ctrl+PageDown', 'caret-right', 1),

  // ---- walk, go to, help ----
  {
    id: 'walk', title: 'Walk through from the start', group: 'Walk', keys: ['Ctrl+Enter', 'F5'], icon: 'person-simple-walk', global: true, words: 'play test preview first person run',
    when: context => editing(context) && context.model.result.ok && !context.bench.unreadable,
    run({ bench }) { bench.walkFrom = 'start'; bench.screen = 'walk' },
  },
  {
    id: 'walk-here', title: 'Walk from where I am looking', group: 'Walk', keys: ['Ctrl+Shift+Enter'], icon: 'person-simple-walk', global: true,
    when: context => inWorld(context) && context.model.result.ok && !context.bench.unreadable,
    run({ bench }) { bench.walkFrom = 'view'; bench.screen = 'walk' },
  },
  workspace('world', 'the world', 'Alt+1', 'cube'),
  workspace('task', 'the task', 'Alt+2', 'flow-arrow'),
  workspace('file', 'the file', 'Alt+3', 'brackets-curly'),
  { id: 'palette', title: 'Find a command', group: 'Help', keys: ['Ctrl+K', 'Ctrl+Shift+P'], icon: 'magnifying-glass', global: true, run: ({ bench }) => { bench.palette = !bench.palette } },
  { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'Help', keys: ['?'], icon: 'keyboard', run: ({ bench }) => { bench.dialog = { name: 'shortcuts' } } },
]

const BY_ID = new Map(COMMANDS.map(command => [command.id, command]))

export function commandById(id: string): Command {
  const command = BY_ID.get(id)
  if (!command) throw new Error(`no command ${id}`)
  return command
}

const applies = ({ when }: Command, context: CommandContext): boolean => !when || when(context)

/** Runs a command if it applies now; false if it does not. */
export function runCommand(id: string, context: CommandContext): boolean {
  const command = commandById(id)
  if (!applies(command, context)) return false
  void command.run(context)
  return true
}

/** The parts of a keyboard event a shortcut depends on. */
export interface KeyPress {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/** A key press in the form shortcuts are written: 'Ctrl+Shift+Z', '.', 'Alt+1'. */
export function chordOf(event: KeyPress): string {
  let key = event.key
  const command = event.ctrlKey || event.metaKey
  // Alt changes what digits and letters type on some layouts: then the key's place counts
  if (event.altKey && event.code) key = /^(?:Digit|Key)(.)$/.exec(event.code)?.[1] ?? key
  // The keys of the digits type other signs with Shift, on some layouts without it: unless such a sign has a
  // command of its own ('?'), it is the key that counts
  else if (!command && !BY_CHORD.has(key)) key = /^Digit(\d)$/.exec(event.code ?? '')?.[1] ?? key
  if (key === ' ') key = 'Space'
  if (key.length === 1) key = key.toUpperCase()
  const letter = /^[A-Z\d]$/.test(key)
  return [
    command ? 'Ctrl+' : '', event.altKey ? 'Alt+' : '',
    // Shift is part of a sign already ('?'), but a modifier of letters, digits and named keys
    event.shiftKey && (letter || key.length > 1 || command) ? 'Shift+' : '', key,
  ].join('')
}

/** No two commands have the same keys (test/frontend/designer/app/commands.test.ts). */
const BY_CHORD = new Map(COMMANDS.flatMap(command => (command.keys ?? []).map(chord => [chord, command] as const)))

/** The command a key press asks for now, or null. `typing`: a text field has the focus. */
export function commandForKey(event: KeyPress, context: CommandContext, typing: boolean): Command | null {
  const command = BY_CHORD.get(chordOf(event))
  return command && (!typing || command.global) && applies(command, context) ? command : null
}

/** The commands that apply now and match some typed words, best first. */
export function findCommands(query: string, context: CommandContext): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const scored = COMMANDS.filter(c => c.id !== 'palette' && !c.id.startsWith('nudge-') && applies(c, context)).flatMap((command) => {
    const title = command.title.toLowerCase()
    let score = 0
    for (const word of words) {
      if (title.startsWith(word)) score += 4
      else if (title.split(' ').some(part => part.startsWith(word))) score += 3
      else if (title.includes(word)) score += 2
      else if (`${command.words ?? ''} ${command.group}`.toLowerCase().includes(word)) score += 1
      else return []
    }
    return [{ command, score }]
  })
  return scored.sort((a, b) => b.score - a.score).map(s => s.command)
}
