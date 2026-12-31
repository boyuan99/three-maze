// Menus made of commands: the ids of src/designer/app/commands.ts in the order they should stand,
// with 'rule' and { title } between them and { label, items } for a menu inside the menu. A command
// that does not apply now is grey, or left out where the menu is about the thing under the pointer.
import type { DesignerUi } from '../context.ts'
import type { MenuItem } from '../../../ui/parts/menu.ts'

export type CommandItem = string | { title: string } | { label: string, icon?: string, items: CommandItem[] }

export function commandMenu(ui: DesignerUi, items: readonly CommandItem[], { only = false }: { /** leave out what does not apply */ only?: boolean } = {}): MenuItem[] {
  const out: MenuItem[] = []
  for (const item of items) {
    if (item === 'rule') {
      if (out.length && out.at(-1) !== 'rule') out.push('rule')
    } else if (typeof item === 'string') {
      const command = ui.command(item)
      const can = ui.can(item)
      if (!can && only) continue
      out.push({
        label: command.title, icon: command.icon, keys: command.keys?.[0], disabled: !can, run: () => { ui.run(item) },
        ...command.on ? { on: ui.isOn(item) } : {}, ...item === 'delete' ? { danger: true } : {},
      })
    } else if ('title' in item) out.push(item)
    else {
      const inner = commandMenu(ui, item.items, { only })
      if (inner.length) out.push({ label: item.label, icon: item.icon, items: inner })
    }
  }
  while (out.at(-1) === 'rule') out.pop()
  return out
}
