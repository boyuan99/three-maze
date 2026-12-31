// The contents list of the file: its head, every world with what is in it, the task. The figure of
// each line is the line of the text it begins in, as in the contents of a book.
import { pointer } from '../../../experiment/diagnostics.ts'
import type { ExperimentFile, SceneNode } from '../../../experiment/types.ts'
import { describe, describeNode } from '../../app/describe.ts'
import { ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { scopeOf } from '../../core/tree.ts'

export interface OutlineEntry {
  pointer: string
  name: string
  depth: number
  /** 'world': the head of a chapter, also of the file and the task; 'gap': an empty line before one. */
  kind: 'world' | 'group' | 'item' | 'gap'
  icon: string
  /** Its entries can be hidden; how many there are. */
  children: number
}

export function outlineOf(file: ExperimentFile): OutlineEntry[] {
  const list: OutlineEntry[] = []
  const add = (kind: OutlineEntry['kind'], at: string, name: string, depth = 0, icon = '', children = 0) =>
    list.push({ pointer: at, name, depth, kind, icon, children })
  const chapter = (at: string, name: string) => {
    if (list.length) add('gap', `gap ${at}`, '')
    add('world', at, name)
  }
  const item = (at: string, name: string, depth: number, icon = '') => add('item', at, name, depth, icon)
  const group = (at: string, name: string, depth: number, children: number, icon = '') =>
    add('group', at, name, depth, icon, children)
  /** A collection under its key, with the names in it; nothing if there are none. */
  const named = (at: string, key: string, names: readonly string[], icon: (name: string) => string = () => '') => {
    if (names.length) group(at, key, 1, names.length)
    for (const name of names) item(at + pointer(name), name, 2, icon(name))
  }

  chapter('', 'Experiment')
  item('/format', 'format', 1)
  if (file.meta) item('/meta', 'meta', 1)
  item('/units', 'units', 1)
  if (file.renderer) item('/renderer', 'renderer', 1)
  for (const [id, world] of Object.entries(file.worlds)) {
    const scope = scopeOf(file, id), at = (key: string) => pointer('worlds', id, key)
    const icon = (target: Ref) => describe(scope, target)?.icon ?? ''
    chapter(pointer('worlds', id), id)
    if (world.environment) item(at('environment'), 'environment', 1)
    if (world.lights?.length) {
      group(at('lights'), 'lights', 1, world.lights.length)
      world.lights.forEach((light, i) => item(`${at('lights')}/${i}`, `${light.type} light`, 2, icon(ref('light', i))))
    }
    named(at('textures'), 'textures', Object.keys(world.textures ?? {}), name => icon(ref('texture', name)))
    named(at('materials'), 'materials', Object.keys(world.materials ?? {}), name => icon(ref('material', name)))
    if (world.objects.length) {
      group(at('objects'), 'objects', 1, world.objects.length)
      const visit = (nodes: readonly SceneNode[], place: string, depth: number) => nodes.forEach((node, i) => {
        const here = `${place}/${i}`
        if (node.type === 'group') {
          group(here, node.id, depth, node.children.length, 'stack')
          visit(node.children, `${here}/children`, depth + 1)
        } else item(here, node.id, depth, describeNode(node, scope.unit).icon)
      })
      visit(world.objects, at('objects'), 2)
    }
    named(at('spawns'), 'spawns', Object.keys(world.spawns), name => icon(ref('spawn', name)))
    named(at('zones'), 'zones', Object.keys(world.zones ?? {}), name => icon(ref('zone', name)))
    if (world.taskParams) item(at('taskParams'), 'taskParams', 1)
  }
  const { task } = file
  if (task) {
    chapter('/task', 'Task')
    named('/task/variables', 'variables', Object.keys(task.variables ?? {}))
    named('/task/buttons', 'buttons', Object.keys(task.buttons ?? {}))
    named('/task/guards', 'guards', Object.keys(task.guards ?? {}))
    if (task.trials) {
      const factors = Object.keys(task.trials.factors ?? {}), blocks = task.trials.blocks ?? []
      group('/task/trials', 'trials', 1, factors.length + blocks.length)
      for (const name of factors) item(pointer('task', 'trials', 'factors', name), name, 2, 'shuffle')
      blocks.forEach((block, i) => item(`/task/trials/blocks/${i}`, block.id, 2, 'columns'))
    }
    named('/task/stateMachine/states', 'states', Object.keys(task.stateMachine.states), () => 'circle')
    if (task.end) item('/task/end', 'end', 1)
    if (task.record) item('/task/record', 'record', 1)
  }
  return list
}

/** The entries without those under a closed one. */
export function openEntries(list: readonly OutlineEntry[], closed: ReadonlySet<string>): OutlineEntry[] {
  let hiddenBelow = Infinity
  return list.filter((entry) => {
    if (entry.depth > hiddenBelow) return false
    hiddenBelow = closed.has(entry.pointer) ? entry.depth : Infinity
    return true
  })
}

/** The entry a place in the file belongs to: the innermost one on its way; -1 if there is none. */
export function entryAt(list: readonly OutlineEntry[], place: string): number {
  let best = -1, length = -1
  list.forEach(({ kind, pointer: at }, index) => {
    if (kind === 'gap' || at.length <= length || (place !== at && !place.startsWith(`${at}/`))) return
    best = index
    length = at.length
  })
  return best
}
