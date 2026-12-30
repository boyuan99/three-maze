// What the pages ask of src/stores/library.ts and it does not do yet, played for the states: that an imported maze is outdated because somebody
// has edited its file since (maze.isOutdated), that renew() takes the file as it is now, and that start() hands on the settings of a start. Once
// the library does all of it, this file can go, and with it its line in ../page.ts.
import type { PiniaPlugin } from 'pinia'
import { computed, ref, toRaw, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { PAIR } from '../../../src/console/entries.ts'
import type { Entry, Maze } from '../../../src/console/entries.ts'
import type { Done, useLibraryStore } from '../../../src/stores/library.ts'
import type { World } from './world.ts'

/** What stands in the file of a maze, without where its images lie */
const textOf = (config: object) => JSON.stringify({ ...config, _basePath: undefined })

export const newerLibrary = (world: World): PiniaPlugin => ({ store }) => {
  if (store.$id !== 'library') return
  const { start, undo, look } = store as unknown as ReturnType<typeof useLibraryStore>
  /** Its own ones, which those below take the place of */
  const own = toRaw(store) as unknown as { entries: ComputedRef<Entry[]>, mazes: ComputedRef<Maze[]>, lastChange: Ref<string> }, { entries, mazes, lastChange } = own
  const all = () => [...mazes.value, ...entries.value.flatMap(({ maze }) => maze ?? [])]
  const isOutdated = ({ path, config }: Maze) => world.edited[path] !== undefined && config !== null && textOf(config) !== textOf(world.edited[path])
  const told = <T extends Maze | null>(maze: T): T => maze && { ...maze, isOutdated: isOutdated(maze) }

  /** What a renewal has changed, until something else is changed */
  const change = ref('')
  let before: Pick<World, 'scenes' | 'files'> | null = null
  watch(lastChange, () => { change.value = '' }, { flush: 'sync' })

  return {
    entries: computed(() => entries.value.map(entry => ({ ...entry, maze: told(entry.maze) }))),
    mazes: computed(() => mazes.value.map(told)),
    lastChange: computed(() => change.value || lastChange.value),
    start(id: string, how: { rehearsal?: boolean, settings?: Record<string, number> } = {}) {
      if (how.settings) world.next = { startWith: how.settings, ...world.next }
      return start(id, how)
    },
    async renew(id: string): Promise<Done & { id: string }> {
      const maze = all().find(one => one.id === id)
      if (!maze || !isOutdated(maze)) return { isDone: false, why: 'Its file is as it was.', id: '' }
      before = { scenes: { ...world.scenes }, files: { ...world.files } }
      let newest = Date.now()
      for (const scene of Object.values(world.scenes).filter(({ path }) => path === maze.path)) {
        const next = `${PAIR}${newest++}` // what is stored under an id never changes
        world.scenes[next] = { ...scene, id: next, config: { ...world.edited[maze.path], _basePath: scene.config._basePath } }
        if (world.files[scene.id]) world.files[next] = world.files[scene.id]!
        delete world.scenes[scene.id]
        delete world.files[scene.id]
      }
      await look()
      change.value = `${maze.name} is as its file has it now`
      return { isDone: true, why: '', id: all().find(({ path }) => path === maze.path)!.id }
    },
    async undo(): Promise<Done> {
      if (!change.value) return undo()
      Object.assign(world, before)
      change.value = ''
      await look()
      return { isDone: true, why: '' }
    },
  }
}
