// The shortcuts as a person looks them up: every command that has a key, under its group, and what the
// mouse does in the 3D view (docs/scene-designer.md, "Interaction").
import { COMMANDS } from '../../app/commands.ts'
import type { CommandGroup } from '../../app/commands.ts'

interface KeyLine {
  title: string
  /**
   * Each a chord, as src/designer/app/commands.ts writes them; what the mouse does stands in words, also
   * in a chord ('Shift+Click').
   */
  keys: string[]
  /** The keys stand side by side ('one of the four arrows') instead of one or the other. */
  row?: boolean
}

interface KeyGroup {
  title: string
  lines: KeyLine[]
}

const ORDER: readonly CommandGroup[] = ['Draw', 'Edit', 'Arrange', 'View', 'Go to', 'Worlds', 'Walk', 'File', 'Help']

/** The four arrow keys move by a step each: one line says it. */
const NUDGES: KeyLine[] = [
  { title: 'Move by one grid step', keys: ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], row: true },
  { title: 'Move by ten steps', keys: ['Shift', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], row: true },
]

const MOUSE: KeyGroup = {
  title: 'Mouse in the 3D view',
  lines: [
    { title: 'Select', keys: ['Click'] },
    { title: 'Select more, or fewer', keys: ['Shift+Click'] },
    { title: 'Select the thing behind', keys: ['Ctrl+Click'] },
    { title: 'Select its group', keys: ['Double-click'] },
    { title: 'Select with a frame', keys: ['Drag from an empty place'] },
    { title: 'Move', keys: ['Drag a thing'] },
    { title: 'Move a copy', keys: ['Ctrl+Drag a thing'] },
    { title: 'Move along one axis', keys: ['Shift+Drag a thing'] },
    { title: 'Open its menu', keys: ['Right-click'] },
    { title: 'Turn the view, or move a flat one', keys: ['Right-drag'] },
    { title: 'Turn the view, also a flat one', keys: ['Shift+Middle-drag', 'Shift+Right-drag'] },
    { title: 'Move the view', keys: ['Middle-drag', 'Space+Drag'] },
    { title: 'Closer and farther', keys: ['Wheel'] },
    { title: 'Show everything', keys: ['Press the wheel twice'] },
    { title: 'Without snapping, while held', keys: ['Alt'] },
    { title: 'End a row of walls', keys: ['Enter', 'Double-click'] },
    { title: 'Take back a corner', keys: ['Backspace'] },
  ],
}

const CUBE: KeyGroup = {
  title: 'View cube',
  lines: [
    { title: 'Look from there', keys: ['Click a face, an edge or a corner'] },
    { title: 'Turn the view', keys: ['Drag'] },
    { title: 'Turn it by 15 degrees', keys: ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], row: true },
    { title: 'Turn it by a quarter', keys: ['Shift', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], row: true },
    { title: 'Nearest flat view', keys: ['Enter'] },
    { title: 'Back to the first look', keys: ['Click the house', 'Home'] },
  ],
}

const TASK: KeyGroup = {
  title: 'Task',
  lines: [
    { title: 'From state to state, or along the list', keys: ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], row: true },
    { title: 'Do an action, or try a transition, earlier or later', keys: ['Alt+ArrowUp', 'Alt+ArrowDown'] },
    { title: 'Rename', keys: ['F2', 'Enter'] }, { title: 'New state', keys: ['Double-click an empty place'] },
    { title: 'New transition', keys: ['Drag from the edge of a state'] },
    { title: 'Show the whole drawing', keys: ['Home'] },
  ],
}

const TEXT: KeyGroup = {
  title: 'Text of the file',
  lines: [
    { title: 'Find', keys: ['Ctrl+F'] }, { title: 'Next place', keys: ['F3'] }, { title: 'Previous place', keys: ['Shift+F3'] },
    { title: 'Go to what a name refers to', keys: ['F12', 'Ctrl+Click'] },
    { title: 'Fold the object', keys: ['Ctrl+Shift+['] }, { title: 'Open it again', keys: ['Ctrl+Shift+]'] },
  ],
}

/** Whether a part of a chord is something the mouse does, and no key. */
export const isMouse = (part: string): boolean => /click|drag|wheel/i.test(part)

export function keyGroups(): KeyGroup[] {
  const linesOf = (group: CommandGroup): KeyLine[] => COMMANDS
    .filter(command => command.group === group && command.keys?.length && !command.id.startsWith('nudge-'))
    .map(({ title, keys }) => ({ title, keys: keys! }))
  const groups = ORDER.map((group): KeyGroup => ({
    title: group === 'Go to' ? 'Workspaces' : group, lines: [...linesOf(group), ...group === 'Arrange' ? NUDGES : []],
  })).filter(({ lines }) => lines.length)
  return [MOUSE, CUBE, ...groups, TASK, TEXT]
}

/** The lines in which every word typed occurs, in the title, the key or the group. */
export function findKeys(groups: readonly KeyGroup[], query: string): KeyGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...groups]
  return groups.flatMap(({ title, lines }) => {
    const found = lines.filter((line) => {
      const text = `${title} ${line.title} ${line.keys.join(' ')}`.toLowerCase()
      return words.every(word => text.includes(word))
    })
    return found.length ? [{ title, lines: found }] : []
  })
}
