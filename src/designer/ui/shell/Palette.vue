<script setup lang="ts">
// The command list (Ctrl+K): everything the designer can do, found by a few letters, with its key.
// It also finds things of the experiment by name: a wall, a zone, a state, a world. A command that is
// looked for but does not apply now is not passed over in silence: it stands below the others with
// what it needs, or a person would believe that there is no such command.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { COMMANDS } from '../../app/commands.ts'
import type { Command } from '../../app/commands.ts'
import { describe } from '../../app/describe.ts'
import { ref as makeRef } from '../../core/refs.ts'
import type { RefKind } from '../../core/refs.ts'
import { nodeIds } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import Keys from '../../../ui/parts/Keys.vue'
import { partsOf } from '../world/lines.ts'

interface Line {
  id: string
  group: string
  label: string
  icon: string
  hint: string
  keys: string
  on?: boolean
  run(): void
}

const ui = useDesigner()
const { bench } = ui
const query = ref('')
const active = ref(0)
const input = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const before = document.activeElement as HTMLElement | null

function close(): void {
  bench.palette = false
  before?.focus({ preventScroll: true })
}

/** Things whose name starts with, or contains, what was typed; a file that cannot be read yet has none. */
function things(text: string): Line[] {
  if (bench.screen !== 'edit' || ui.model.brokenText !== null || text.length < 2) return []
  const { scope: { value: scope } } = ui, { world, file } = scope
  const named: Array<[RefKind, Iterable<string>]> = [
    ['object', nodeIds(world)], ['zone', Object.keys(world.zones ?? {})], ['spawn', Object.keys(world.spawns)],
    ['material', Object.keys(world.materials ?? {})], ['state', Object.keys(file.task?.stateMachine.states ?? {})],
    ['world', Object.keys(file.worlds).filter(id => id !== scope.worldId)],
  ]
  const words = text.toLowerCase()
  return named.flatMap(([kind, ids]) => [...ids].map(id => makeRef(kind, id))).flatMap((target) => {
    const about = describe(scope, target)
    const at = about?.name.toLowerCase().indexOf(words) ?? -1
    return about && at >= 0 ? [{ at, target, about }] : []
  }).sort((a, b) => a.at - b.at || a.about.name.length - b.about.name.length).slice(0, 8).map(({ target, about }) => ({
    id: target, group: 'In this experiment', label: about.name, icon: about.icon, hint: [about.kind, about.figure].filter(Boolean).join(' '), keys: '',
    run() {
      if (target.startsWith('world:')) return ui.model.doc.enter(about.name)
      bench.workspace = target.startsWith('state:') ? 'task' : 'world'
      ui.model.doc.select([target])
      void nextTick(() => ui.run('frame'))
    },
  }))
}

const lines = computed((): Line[] => {
  const text = query.value.trim()
  const commands = ui.find(text).map((command): Line => ({
    id: command.id, group: text ? 'Commands' : command.group, label: command.title, icon: command.icon ?? '', hint: text ? command.group : '', keys: command.keys?.[0] ?? '',
    on: ui.isOn(command.id), run: () => { ui.run(command.id) },
  }))
  return [...text ? commands.slice(0, 12) : commands, ...things(text)]
})
watch(query, () => { active.value = 0 })

/** Commands about the selection that are not in the group Arrange, where all of them are. */
const ABOUT_SELECTION = new Set([
  'cut', 'copy', 'duplicate', 'delete', 'select-same', 'select-parent', 'rename', 'group', 'ungroup', 'hide', 'lock',
])
const NEEDS: Record<string, string> = {
  undo: 'nothing to take back', redo: 'nothing was taken back', 'show-all': 'nothing is hidden',
  'change-maze': 'only for a maze that was built here from its lengths', walk: 'repair the errors first', 'walk-here': 'repair the errors first',
  'world-remove': 'there is one world only', 'world-previous': 'there is one world only', 'world-next': 'there is one world only',
  'world-first': 'sessions start here already',
}
/** What a command that does not apply now is waiting for. */
function needOf({ id, group }: Command): string {
  if (bench.screen !== 'edit') return 'open an experiment first'
  if (ui.model.brokenText !== null || (bench.unreadable && group === 'Walk')) return 'repair the text first'
  if (bench.workspace !== 'world' && /^(Edit|Arrange|Draw|View)$/.test(group)) return 'in the World workspace'
  if (NEEDS[id]) return NEEDS[id]
  if (group !== 'Arrange' && !ABOUT_SELECTION.has(id)) return 'not possible now'
  const refs = ui.selection.value, least = id.startsWith('distribute-') ? 3 : id.startsWith('align-') ? 2 : 1
  if (refs.length < least) return `select ${['something', 'two things', 'three things'][least - 1]} first`
  return 'not possible with what is selected'
}
const waiting = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return COMMANDS.filter(command => !command.id.startsWith('nudge-') && !ui.can(command.id)).filter(({ title, words: more = '', group }) => {
    const text = `${title} ${more} ${group}`.toLowerCase()
    return words.every(word => text.includes(word))
  }).slice(0, 6).map(command => ({ id: command.id, label: command.title, icon: command.icon ?? '', need: needOf(command) }))
})

function run(line: Line | undefined): void {
  if (!line) return
  close()
  // Once the list is gone, so that the command finds the focus where it was
  void nextTick(() => line.run())
}
function onKey(event: KeyboardEvent): void {
  event.stopPropagation()
  const n = lines.value.length
  const isOwnKey = event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)
  // Held a little long, the key that opened the list must not close it again
  if (event.key === 'Escape' || (isOwnKey && !event.repeat)) close()
  else if (event.key === 'Enter') run(lines.value[active.value])
  else if (event.key === 'ArrowDown') active.value = (active.value + 1) % Math.max(1, n)
  else if (event.key === 'ArrowUp') active.value = (active.value - 1 + n) % Math.max(1, n)
  else if (event.key === 'PageDown') active.value = Math.min(n - 1, active.value + 10)
  else if (event.key === 'PageUp') active.value = Math.max(0, active.value - 10)
  else if (event.key !== 'Tab' && !isOwnKey) return
  event.preventDefault()
  void nextTick(() => list.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }))
}
onMounted(() => input.value?.focus())

/** The label with what was typed set stronger. */
function parts(label: string): Array<{ text: string, strong: boolean }> {
  const word = query.value.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const at = word ? label.toLowerCase().indexOf(word) : -1
  return partsOf(label, at < 0 ? [] : [[at, at + word.length]])
}
</script>

<template>
  <div class="veil" @pointerdown.self="close" @keydown="onKey">
    <section class="palette" role="dialog" aria-label="All commands">
      <div class="palette__search">
        <input ref="input" v-model="query" class="palette__query" placeholder="Find a command or a thing" aria-label="Find a command or a thing" spellcheck="false" autocomplete="off">
        <kbd>Esc</kbd>
      </div>
      <div ref="list" class="palette__list scroll" role="listbox" aria-label="Commands">
        <template v-for="(line, index) in lines" :key="`${line.group} ${line.id}`">
          <h4 v-if="line.group !== lines[index - 1]?.group" class="palette__title">{{ line.group }}</h4>
          <div class="line" :class="{ 'is-active': index === active }" role="option" :aria-selected="index === active" @pointermove="active = index" @click="run(line)">
            <Icon :name="line.icon" />
            <span class="line__label"><template v-for="(part, i) in parts(line.label)" :key="i"><b v-if="part.strong">{{ part.text }}</b><template v-else>{{ part.text }}</template></template></span>
            <span v-if="line.on" class="line__on"><Icon name="check" :size="13" /></span>
            <span class="line__hint">{{ line.hint }}</span>
            <Keys v-if="line.keys" :keys="line.keys" />
          </div>
        </template>
        <template v-if="waiting.length">
          <h4 class="palette__title">Not now</h4>
          <div v-for="line in waiting" :key="line.id" class="line is-off" role="option" aria-disabled="true">
            <Icon :name="line.icon" />
            <span class="line__label">{{ line.label }}</span>
            <span class="line__hint">{{ line.need }}</span>
          </div>
        </template>
        <p v-if="!lines.length && !waiting.length" class="palette__none">Nothing is called that here.</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.veil { position: fixed; inset: 0; z-index: 55; background: var(--veil); animation: veil var(--quick) var(--ease); }
@keyframes veil { from { opacity: 0; } }
.palette {
  position: absolute; left: 50%; top: min(96px, 12vh); width: 620px; margin-left: -310px; max-height: calc(100vh - min(160px, 20vh)); display: flex; flex-direction: column;
  border: 1px solid var(--rule-firm); border-radius: var(--radius-l); background: var(--plate); box-shadow: var(--shadow);
}
.palette__search { display: flex; align-items: center; flex: none; height: 56px; padding: 0 20px; border-bottom: 1px solid var(--rule); }
.palette__query { flex: 1; font-size: 20px; line-height: 32px; letter-spacing: -0.012em; color: var(--ink); outline: none; caret-color: var(--blue); }
.palette__query:focus-visible { outline: none; }
.palette__list { min-height: 0; padding: 4px 8px 8px; }
.palette__title { padding: 10px 12px 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.palette__none { padding: 16px 12px; color: var(--ink-3); }
.line { display: flex; align-items: center; gap: 12px; height: 30px; padding: 0 12px; border-radius: var(--radius-m); color: var(--ink-2); }
.line .icon { color: var(--ink-3); }
.line b { font-weight: var(--semibold); color: var(--ink); }
.line__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.line__on .icon { color: var(--ink-3); }
.line__hint { flex: none; margin-left: auto; font-size: var(--text-label); color: var(--ink-3); }
.line.is-active { background: var(--blue-wash); color: var(--blue); }
.line.is-active .icon, .line.is-active b { color: var(--blue); }
.line.is-off { color: var(--ink-3); }
</style>
