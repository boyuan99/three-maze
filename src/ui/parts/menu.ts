// What a menu can hold (Menu.vue).
export interface MenuAction {
  label: string
  icon?: string
  keys?: string
  /** Right of the label, quiet: a value, a count. */
  hint?: string
  /** For things that are switched on or chosen. */
  on?: boolean
  disabled?: boolean
  danger?: boolean
  run?(): void
  /** Opens a menu of its own beside it. */
  items?: MenuItem[]
}
export type MenuItem = MenuAction | 'rule' | { title: string }

export const isAction = (item: MenuItem): item is MenuAction => item !== 'rule' && 'label' in item
