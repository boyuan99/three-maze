<script setup lang="ts">
// One line of the contents list. Everything that can change about it comes in as a prop, so that a
// pointer over one line draws one line again, not all of them.
//
// Under the pointer the controls take the place of the figure at the right edge: always in the same
// spot, and never where one presses to select.
import { computed } from 'vue'
import type { Mark } from '../../app/marks.ts'
import { nameProblem } from '../../app/names.ts'
import type { Scope } from '../../core/tree.ts'
import Entry from '../../../ui/parts/Entry.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Swatch from '../parts/Swatch.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'
import { detailOf, partsOf } from './lines.ts'
import type { Line } from './lines.ts'
import { SECTION_ADD } from './menus.ts'

const props = defineProps<{
  line: Line
  scope: Scope
  selected: boolean
  /** Something selected is folded away under it. */
  holds: boolean
  hidden: boolean
  locked: boolean
  mark: Mark | null
  /** The pointer is over it. */
  hovered: boolean
  /** The pointer is over the thing in the 3D view. */
  pointed: boolean
  /** The keyboard is here. */
  cursor: boolean
  renaming: boolean
  /** In the hand, or about to take in what is. */
  drag: 'moved' | 'target' | null
}>()
const emit = defineEmits<{ fold: [], hide: [], lock: [], add: [], rename: [text: string], named: [] }>()

const detail = computed(() => detailOf(props.scope, props.line))
const kind = computed(() => props.line.ref === null ? 'section' : props.line.node?.type === 'group' ? 'group' : 'item')
const isMaterial = computed(() => props.line.section === 'materials' && props.line.ref !== null)
/** Set letter by letter: while something is looked for. */
const parts = computed(() => props.line.found.length || props.line.note ? partsOf(props.line.name, props.line.found) : null)
const controls = computed(() => props.hovered && !props.renaming && !isMaterial.value)

/** The note on the thing, and what the checks say about it; a name that is cut off tells itself in full (v-whole). */
const tip = computed(() => {
  const text = [props.line.node?.label ?? '', props.mark?.problems[0]?.message ?? ''].filter(Boolean).join('. ')
  return text && !props.renaming ? { text, side: 'right' as const } : null
})
</script>

<template>
  <Entry
    v-tip="tip" :name="line.name" :figure="controls ? '' : detail.figure" :icon="detail.icon" :kind="kind" :depth="line.depth" :selected="selected"
    :faint="hidden" :open="line.open" :mark="mark" class="line"
    :class="{
      'is-hovered': hovered || pointed, 'is-cursor': cursor, 'is-holding': holds, 'is-controlled': controls, 'is-marked': mark !== null,
      'is-moved': drag === 'moved', 'is-target': drag === 'target',
    }"
    role="treeitem" :aria-level="line.depth + 1" :aria-selected="line.ref ? selected : undefined" :aria-expanded="line.open ?? undefined"
    @fold="emit('fold')"
  >
    <template v-if="isMaterial" #before><Swatch :material="line.name" class="line__swatch" /></template>
    <template v-if="renaming" #name>
      <TextInput
        :value="line.name" label="Name" autofocus class="line__input" :check="text => nameProblem(scope, line.ref!, text)"
        @change="text => emit('rename', text)"
        @done="emit('named')" @pointerdown.stop @dblclick.stop
      />
    </template>
    <template v-else-if="parts" #name>
      <span v-whole:right class="found" :class="{ 'is-selected': selected }">
        <component :is="part.strong ? 'b' : 'span'" v-for="(part, i) in parts" :key="i">{{ part.text }}</component>
        <span v-if="line.note" class="found__note">{{ line.note }}</span>
      </span>
    </template>
    <template v-if="controls || hidden || locked" #actions>
      <template v-if="line.ref">
        <IconButton
          v-if="controls || hidden" :icon="hidden ? 'eye-slash' : 'eye'" :label="hidden ? 'Show' : 'Hide while building'"
          keys="H" :size="20" :icon-size="13" tabindex="-1" @pointerdown.stop @dblclick.stop @click.stop="emit('hide')"
        />
        <IconButton
          v-if="controls || locked" :icon="locked ? 'lock-simple' : 'lock-simple-open'" :label="locked ? 'Unlock' : 'Lock in place'"
          keys="Ctrl+L" :size="20"
          :icon-size="13" tabindex="-1" @pointerdown.stop @dblclick.stop @click.stop="emit('lock')"
        />
      </template>
      <IconButton
        v-else icon="plus" :label="SECTION_ADD[line.section].label" :size="20" :icon-size="12" tabindex="-1" @pointerdown.stop @dblclick.stop
        @click.stop="emit('add')"
      />
    </template>
  </Entry>
</template>

<style scoped>
.line.is-hovered:not(.is-selected) { background: var(--wash); }
.line.is-cursor { box-shadow: inset 0 0 0 1px var(--blue); }
.line.is-holding :deep(.entry__name), .line.is-holding :deep(.entry__icon) { color: var(--blue); }
.line.is-moved { opacity: 0.45; }
.line.is-target { background: var(--blue-wash); box-shadow: inset 0 0 0 2px var(--blue); }
/* The signs end where the figures end */
.line.is-controlled :deep(.entry__actions) { margin-right: -4px; }
/* In a narrow column the name gives way first, but never all of it: then the figure is cut */
.line :deep(.entry__name), .found { flex: 0 1 auto; min-width: 32px; }
.line :deep(.entry__figure) { max-width: calc(100% - 76px); overflow: hidden; text-overflow: ellipsis; }
.line.is-marked :deep(.entry__figure) { max-width: calc(100% - 100px); }
.line__swatch { margin-right: 8px; }
.found { overflow: hidden; text-overflow: ellipsis; }
.found b { font-weight: var(--semibold); color: var(--ink); }
.found.is-selected, .found.is-selected b { color: var(--blue); }
.found__note { margin-left: 8px; font-size: var(--text-note); color: var(--ink-3); }
</style>
