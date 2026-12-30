<script setup lang="ts">
// A line of a contents list, as in a book: the name, a leader, a figure on the right. Objects, zones,
// materials, states, timers and problems' places all stand in such lines.
import { vWhole } from '../whole.ts'
import Icon from './Icon.vue'
import MarkTag from './MarkTag.vue'

withDefaults(defineProps<{
  name: string
  /** What stands at the right: a size, a count, a duration. */
  figure?: string
  icon?: string
  depth?: number
  kind?: 'item' | 'group' | 'section' | 'world'
  selected?: boolean
  /** Quiet: hidden in the view, or not in use. */
  faint?: boolean
  /** Open or closed, for a line with others under it; null for one without. */
  open?: boolean | null
  mark?: { number: number, severity: 'error' | 'warning' | 'info' } | null
}>(), { figure: '', icon: '', depth: 0, kind: 'item', open: null, mark: null })
const emit = defineEmits<{ fold: [] }>()
</script>

<template>
  <div class="entry" :class="[`is-${kind}`, { 'is-selected': selected, 'is-faint': faint }]" :style="{ '--depth': depth }">
    <button v-if="open !== null" type="button" class="entry__fold" tabindex="-1" :aria-label="`${open ? 'Close' : 'Open'} ${name}`" @click.stop="emit('fold')" @pointerdown.stop>
      <Icon :name="open ? 'caret-down' : 'caret-right'" :size="10" />
    </button>
    <slot name="before"><Icon v-if="icon" :name="icon" :size="14" class="entry__icon" /></slot>
    <slot name="name"><span v-whole:right class="entry__name">{{ name }}</span></slot>
    <MarkTag v-if="mark" :number="mark.number" :severity="mark.severity" class="entry__mark" />
    <span v-if="figure || $slots.actions" class="entry__lead" :class="{ 'is-plain': !figure || kind === 'section' || kind === 'world' }" />
    <span v-if="$slots.actions" class="entry__actions"><slot name="actions" /></span>
    <span v-if="figure" v-whole:right class="entry__figure">{{ figure }}</span>
  </div>
</template>

<style scoped>
.entry { position: relative; display: flex; align-items: center; height: var(--row); padding: 0 var(--gutter) 0 calc(var(--gutter) + var(--depth, 0) * 14px); white-space: nowrap; color: var(--ink-2); }
.entry:hover { background: var(--wash); }
.entry__fold { position: absolute; left: calc(var(--gutter) + var(--depth, 0) * 14px - 15px); top: 0; display: grid; place-items: center; width: 14px; height: 24px; color: var(--ink-3); }
.entry__icon { margin-right: 8px; color: var(--ink-3); }
/* Both on one line in the middle of the entry, however high it is; the name stays there without a figure */
.entry__name, .entry__figure { position: relative; top: calc(50% - 12px); align-self: baseline; line-height: 24px; }
.entry__name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* A name is typed in its line and has all of it. The list ends at the edge of the column: a long reason why the
   name cannot be taken goes on in the next line */
.entry:has(.text-input) > :is(.entry__lead, .entry__actions, .entry__figure) { display: none; }
.entry :deep(.text-input) { margin: 0 -5px; }
.entry :deep(.text-input__reason) { right: 0; width: auto; max-width: none; white-space: normal; overflow-wrap: anywhere; }
.entry__mark { margin-left: 6px; }
/* Whole dots only, and none at all where they would be a stub */
.entry__lead { flex: 1 1 12px; align-self: stretch; min-width: 8px; margin: 0 6px 0 8px; container-type: inline-size; }
.entry__lead::before {
  content: ''; display: block; height: 100%; opacity: 0.7;
  background: radial-gradient(circle at 1px 1px, var(--ink-4) 0.8px, transparent 1px) right 16px / 6px 2px repeat-x;
}
@container (max-width: 28px) { .entry__lead::before { display: none; } }
.entry__lead.is-plain::before { display: none; }
.entry__actions { display: flex; align-items: center; flex: none; gap: 2px; margin-right: 6px; }
/* The name gives way: half a number would be another number */
.entry__figure { flex: none; max-width: 64%; overflow: hidden; text-overflow: ellipsis; font: var(--regular) var(--text-note)/24px var(--mono); color: var(--ink-3); }
.entry.is-world { height: 30px; }
.entry.is-world .entry__name { font-size: var(--text-world); font-weight: var(--semibold); letter-spacing: -0.01em; color: var(--ink); }
.entry.is-section .entry__name { font-weight: var(--semibold); color: var(--ink); }
.entry.is-group .entry__name { font-weight: var(--medium); color: var(--ink); }
/* On the line itself, too, for a name that somebody else has put into it */
.entry.is-faint, .entry.is-faint .entry__name, .entry.is-faint .entry__icon { color: var(--ink-3); }
.entry.is-faint { font-style: italic; }
.entry.is-selected { background: var(--blue-wash); }
.entry.is-selected, .entry.is-selected .entry__name, .entry.is-selected .entry__figure, .entry.is-selected .entry__icon, .entry.is-selected .entry__actions { color: var(--blue); }
.entry.is-selected, .entry.is-selected .entry__name { font-weight: var(--medium); }
.entry.is-selected .entry__lead::before { display: none; }
</style>
