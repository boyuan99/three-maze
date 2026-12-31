// What one can do with a material, wherever it is shown: in the tray, on its sheet, on the sheet of a
// wall that wears it.
import { ref as refOf } from '../../core/refs.ts'
import { plural as count } from '../../core/words.ts'
import type { Id } from '../../../experiment/types.ts'
import { useDesigner } from '../context.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { aimName, useAim } from './aim.ts'
import { isDrawn, useLooks } from './patternEdit.ts'
import { addSkin, duplicateIn, removeUnused, replaceMaterial, unusedIn, wearersOf } from './surfaces.ts'

/** The kind of data a dragged material carries, its name: the list, the tray and the 3D view give and take it. */
export const MATERIAL_DATA = 'application/x-three-maze-material'

export type MaterialActions = ReturnType<typeof useMaterialActions>

export function useMaterialActions() {
  const ui = useDesigner()
  const { model, bench } = ui
  const looks = useLooks()
  const aim = useAim()

  /** Opens it for change: a pattern or a colour in the editor, an image on its sheet. */
  function change(id: Id): void {
    if (isDrawn(looks.of(id))) bench.dialog = { name: 'pattern', material: id }
    else {
      model.doc.select([refOf('material', id)])
      bench.panels.inspector = true
    }
  }
  function addColour(): void {
    model.doc.edit('Add a colour', draft => [refOf('material', addSkin(draft, { color: '#808080' }, 'colour'))])
    bench.panels.inspector = true
  }
  function duplicate(id: Id): void {
    model.doc.edit(`Duplicate ${id}`, draft => [refOf('material', duplicateIn(draft, 'materials', id))])
  }
  /** Takes it away; if something wears it, a dialog asks first what that should wear instead. */
  function remove(id: Id): void {
    if (wearersOf(model.doc.world, id).length) bench.dialog = { name: 'delete-material', material: id }
    else model.doc.edit(`Delete ${id}`, (draft) => { replaceMaterial(draft, id, null) })
  }
  function dropUnused(): void {
    const { materials, textures } = unusedIn(model.doc.world)
    if (!model.doc.edit('Remove what is not used', removeUnused)) return
    const what = [[materials.length, 'material'], [textures.length, 'texture']] as const
    ui.notify(`${what.filter(([n]) => n > 0).map(([n, word]) => count(n, word)).join(' and ')} removed`, { undo: true })
  }
  function menu(id: Id): MenuItem[] {
    const wearers = wearersOf(ui.world.value, id), aimed = aim.value.length > 0
    return [
      { label: 'Change', icon: 'sliders-horizontal', keys: 'Enter', run: () => change(id) },
      {
        label: aimed ? `Give it to ${aimName(aim.value)}` : 'Give it to the selected things', icon: 'paint-brush',
        disabled: !aimed, run: () => ui.setMaterial(aim.value, id),
      },
      {
        label: 'Select what wears it', icon: 'selection-all', hint: String(wearers.length), disabled: !wearers.length,
        run: () => model.doc.select(wearers.map(({ ref }) => ref).filter(ref => !model.isHidden(ref))),
      },
      'rule',
      { label: 'Duplicate', icon: 'copy-simple', run: () => duplicate(id) },
      { label: 'Rename', icon: 'cursor-text', keys: 'F2', run: () => { ui.run('rename') } },
      'rule',
      { label: 'Delete', icon: 'trash', danger: true, run: () => remove(id) },
    ]
  }
  return { change, addColour, duplicate, remove, dropUnused, menu }
}
