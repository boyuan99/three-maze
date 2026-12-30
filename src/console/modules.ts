// The modules of the running session: which there are, which are shown, and where each stands. A person decides which are
// shown, and a page keeps the list of their ids for this computer. Their places are fixed: the first column is as wide
// as the animal's view above it, the others stand under the figures, and one that is hidden gives its room to the
// others of its column. Plain functions.
//
//   const modules = freshModules(JSON.parse(kept))          // all of them if nothing was kept, or if it cannot be read
//   const modules = toggleModule(modules, 'map')
//   columnsOf(modules, 'events', { width, height })         // [{ index, ids }], the size of the window in CSS pixels
export type ModuleId = 'view' | 'map' | 'speed' | 'trials' | 'events' | 'settings' | 'health'
export const MODULES: ReadonlyArray<{ id: ModuleId, label: string, tip: string }> = [
  { id: 'view', label: 'View', tip: 'What the animal sees' }, { id: 'map', label: 'Map', tip: 'The maze from above, with the paths' },
  { id: 'speed', label: 'Speed', tip: 'The last minute, with every reward' }, { id: 'trials', label: 'Trials', tip: 'How long every trial took, or its path' },
  { id: 'events', label: 'Events', tip: 'What happened, the newest first' }, { id: 'settings', label: 'Settings', tip: 'What the experiment lets you change' },
  { id: 'health', label: 'Health', tip: 'Stimulus, ball, water, data, backend' }
]
const COLUMNS: Record<2 | 3, ModuleId[][]> = {
  2: [['map', 'settings', 'speed'], ['events', 'health', 'trials']],
  3: [['map', 'settings'], ['speed', 'trials'], ['events', 'health']]
}
interface Size { width: number, height: number }

export const freshModules = (kept?: unknown): ModuleId[] =>
  MODULES.map(({ id }) => id).filter(id => !Array.isArray(kept) || kept.includes(id))
export const isShown = (modules: readonly string[], id: ModuleId): boolean => modules.includes(id)
export const toggleModule = (modules: readonly string[], id: ModuleId): ModuleId[] =>
  freshModules(isShown(modules, id) ? modules.filter(one => one !== id) : [...modules, id])

/** Only a large window has room for the events and Health one above the other. Else they share a place, and its title says which of the two one sees */
export const isShared = (modules: readonly string[], { width, height }: Size): boolean =>
  (width < 1700 || height < 1150) && isShown(modules, 'events') && isShown(modules, 'health')
/** The columns that have something to show, each with its modules from top to bottom. `third`: which of the two that share a place is seen */
export function columnsOf(modules: readonly string[], third: 'events' | 'health', size: Size): Array<{ index: number, ids: ModuleId[] }> {
  const hidden = isShared(modules, size) ? third === 'events' ? 'health' : 'events' : null
  return COLUMNS[size.width >= 940 ? 3 : 2].map((column, index) => ({ index, ids: column.filter(id => isShown(modules, id) && id !== hidden) }))
    .filter(({ ids }) => ids.length > 0)
}
