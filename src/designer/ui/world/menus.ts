// The menus of the World workspace: what one can do with a thing is the same in the list, on its data
// sheet and on a right press in the 3D view. That of a material is in ../look/materialActions.ts.
import type { Id } from '../../../experiment/types.ts'
import { fixedName } from '../../core/commands.ts'
import type { Change } from '../../core/document.ts'
import { isPlaced, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { duplicateWorld, moveWorld, removeWorld } from '../../core/worlds.ts'
import { startIn } from '../../task/rules.ts'
import type { DesignerUi } from '../context.ts'
import type { MaterialActions } from '../look/materialActions.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { commandMenu } from '../shell/commandMenu.ts'
import type { CommandItem } from '../shell/commandMenu.ts'
import { isTilted, thingOf, writeRotation } from './things.ts'

const ALIGN: CommandItem = {
  label: 'Align', icon: 'align-left',
  items: ['align-left', 'align-center-x', 'align-right', 'rule', 'align-far', 'align-center-z', 'align-near', 'rule', 'distribute-x', 'distribute-z'],
}

/** Whether a thing is nowhere: ambient light comes from everywhere. */
const isNowhere = ({ model }: DesignerUi, ref: Ref): boolean => {
  const { kind, id } = parseRef(ref)
  return kind === 'light' && model.doc.world.lights?.[Number(id)]?.type === 'ambient'
}

/** What one can do with the selected things. */
export function thingMenu(ui: DesignerUi): MenuItem[] {
  const placed = ui.model.doc.selection.filter(isPlaced)
  const nowhere = placed.every(ref => isNowhere(ui, ref)), [only] = placed
  const arrange: CommandItem[] = ['turn-left', 'turn-right', 'drop', 'mirror-x', 'mirror-z', 'array', ALIGN, 'to-box', 'to-wall', 'rule']
  return commandMenu(ui, [
    'duplicate', 'copy', 'cut', 'rule', 'group', 'ungroup', 'select-parent', 'select-same', 'rule', ...nowhere ? [] : arrange,
    ...only && fixedName(only) ? [] : ['rename'], 'hide', 'lock', ...nowhere ? [] : ['frame'], 'rule', 'delete',
  ], { only: true })
}

/** What one can do where there is nothing. */
export const emptyMenu = (ui: DesignerUi): MenuItem[] => commandMenu(ui, [
  'paste', 'select-all', 'show-all', 'rule',
  {
    label: 'Draw', icon: 'pencil-simple',
    items: ['tool-wall', 'tool-floor', 'tool-box', 'tool-cylinder', 'tool-sphere', 'tool-panel', 'tool-zone', 'tool-spawn', 'tool-light'],
  },
  'insert-part', 'change-maze', 'rule', 'frame-all', 'walk', 'walk-here',
], { only: true })

/** The menu of one thing, which can also be tilted if it does not lean yet. */
export function sheetMenu(ui: DesignerUi, ref: Ref | null): MenuItem[] {
  const items = thingMenu(ui)
  const thing = ref && ref.startsWith('object:') ? thingOf(ui.model.doc.scope, ref) : null
  const canLean = thing !== null && ['box', 'floor', 'cylinder', 'panel', 'group'].includes(thing.kind)
  if (!canLean || isTilted(thing) || ui.model.isLocked(thing.ref)) return items
  // Far enough that one sees it, and that no animal could walk up (TM401)
  const tilt = { label: 'Tilt it', icon: 'angle', run: () => { ui.model.doc.edit(`Tilt ${thing.id}`, d => writeRotation(d, thing.ref, 0, 45)) } }
  return [...items.slice(0, -2), tilt, ...items.slice(-2)]
}

/** Everything that can be added, behind the plus beside the search field. */
export const addMenu = (ui: DesignerUi, materials: Pick<MaterialActions, 'addColour'>): MenuItem[] => [
  { title: 'Draw in the view' },
  ...commandMenu(ui, [
    'tool-wall', 'tool-floor', 'tool-box', 'tool-cylinder', 'tool-sphere', 'tool-panel', 'rule',
    'tool-zone', 'tool-spawn', 'tool-light', 'rule', 'insert-part',
  ]).map(item => typeof item === 'object' && 'on' in item ? { ...item, on: undefined } : item),
  'rule',
  { label: 'New colour', icon: 'paint-bucket', run: () => materials.addColour() },
  ...commandMenu(ui, ['new-pattern', 'rule', 'world-add', 'world-generate']),
]

/** What a press on the plus of a section adds. */
export const SECTION_ADD = {
  objects: { label: 'Draw a wall', tool: 'tool-wall' },
  zones: { label: 'Draw a zone', tool: 'tool-zone' },
  spawns: { label: 'Place a spawn point', tool: 'tool-spawn' },
  lights: { label: 'Place a light', tool: 'tool-light' },
  materials: { label: 'New colour', tool: null },
} as const

/** What one can do with one of the worlds, whichever is being edited. */
export function worldMenu(ui: DesignerUi, id: Id): MenuItem[] {
  const { doc } = ui.model
  const names = Object.keys(doc.file.worlds), at = names.indexOf(id)
  const edit = (label: string, change: Change) => { doc.edit(label, change, { whole: true }) }
  const several = names.length > 1
  const place = (label: string, icon: string, to: number): MenuItem =>
    ({ label, icon, disabled: to < 0 || to >= names.length, run: () => edit('Order of the worlds', d => moveWorld(d.file, id, to)) })
  return [
    { label: 'Rename', icon: 'cursor-text', run: () => { ui.bench.renaming = `world:${id}` } },
    { label: 'Duplicate', icon: 'copy-simple', run: () => edit(`Duplicate ${id}`, d => duplicateWorld(d.file, id)) },
    ...several
      ? [
          {
            label: 'Start sessions here', icon: 'flag', disabled: doc.file.initialWorld === id,
            run: () => edit(`Start in ${id}`, d => startIn(d, id)),
          },
          'rule' as const,
          place('Move up', 'arrow-up', at - 1),
          place('Move down', 'arrow-down', at + 1),
        ]
      : [],
    'rule',
    ...commandMenu(ui, ['switch-rule', 'world-add', 'world-generate']),
    ...several
      ? [
          'rule' as const,
          {
            label: 'Remove', icon: 'trash', danger: true,
            run() {
              edit(`Remove ${id}`, (d) => {
                const after = removeWorld(d.file, id)
                // Another world than the one being edited goes without a change of view
                return id === doc.worldId ? after : undefined
              })
              ui.notify(`World ${id} removed`, { undo: true })
            },
          },
        ]
      : [],
  ]
}

/** Starts typing a new name in the list; if a thing keeps its name, it says why and gives false. */
export function startRenaming({ bench, notify }: DesignerUi, ref: Ref): boolean {
  const fixed = fixedName(ref)
  bench.renaming = fixed ? null : ref
  if (fixed) notify(fixed)
  return !fixed
}
