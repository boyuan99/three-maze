<script setup lang="ts">
// The line of a world over the contents list: a press goes there, a double one changes its name, and the
// button at its right edge has the rest. `alone`: there is no other world, and it is the title of the list.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { worldSize } from '../../app/describe.ts'
import { marksOf } from '../../app/marks.ts'
import { applyName, nameProblem } from '../../app/names.ts'
import { ref as refOf } from '../../core/refs.ts'
import { scopeOf } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import Entry from '../../../ui/parts/Entry.vue'
import Icon from '../../../ui/parts/Icon.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import { worldMenu } from './menus.ts'

const props = defineProps<{ id: Id, alone?: boolean }>()
const ui = useDesigner()
const { bench, model, file } = ui
const own = computed(() => refOf('world', props.id))
const isCurrent = computed(() => props.id === ui.worldId.value)
const mark = computed(() => marksOf(ui.problems.value, props.id).get(own.value) ?? null)

function enter(): void {
  // A press on the world being edited shows its own data sheet
  if (props.id === model.doc.worldId) model.doc.select([])
  else model.doc.enter(props.id)
}
</script>

<template>
  <div class="world-line" :class="alone ? 'world' : ['worlds__one', { 'is-current': isCurrent }]">
    <Entry
      :name="id" :kind="alone ? 'world' : 'item'" :icon="alone ? '' : 'globe-simple'" :depth="alone ? 0 : 1" :mark="mark"
      :figure="worldSize(file, id)" tabindex="0"
      v-bind="alone ? { role: 'button', 'aria-label': `World ${id}` } : { role: 'option', 'aria-current': isCurrent, 'aria-selected': isCurrent }"
      @click="enter" @dblclick="bench.renaming = own" @keydown.enter.self="enter"
    >
      <template v-if="bench.renaming === own" #name>
        <TextInput
          :value="id" label="Name of the world" autofocus class="world__input" :check="text => nameProblem(scopeOf(file, id), own, text)"
          @change="text => applyName(model, own, text)" @done="bench.renaming = null" @click.stop
        />
      </template>
      <template #actions>
        <span
          v-if="!alone && id === file.initialWorld" v-tip="'Sessions start here'" class="worlds__first" role="img" aria-label="Sessions start here"
        >
          <Icon name="flag" :size="13" />
        </span>
        <MenuButton :items="worldMenu(ui, id)" label="What to do with this world" class="world__more" @click.stop />
      </template>
    </Entry>
  </div>
</template>

<style scoped>
.world { flex: none; }
.worlds__one { position: relative; }
/* As in the list below (ContentsLine.vue): the mark stands at the name. The size is cut only when nothing
   more can be taken from the name; a twentieth of a pixel less is enough for that, hence the large factor */
.world-line :deep(.entry__name) { flex-shrink: 100000; min-width: 32px; }
.world-line :deep(.entry__figure) { flex-shrink: 1; }
.is-current :deep(.entry__name) { font-weight: var(--semibold); color: var(--ink); }
.is-current :deep(.entry__icon) { color: var(--ink); }
.is-current::before { content: ''; position: absolute; z-index: 1; left: 0; top: 3px; bottom: 3px; width: 2px; background: var(--ink); }
.worlds__first { color: var(--ink-3); }
/* A menu button has two roots, so it does not take the class as its own */
.world-line :deep(.world__more) { min-width: 22px; height: 22px; }
/* Under the pointer it takes the place of the size, and keeps it while its menu is open: the menu hangs on it */
.world-line:not(:hover, :has(.is-open)) :deep(.world__more),
.world-line:is(:hover, :has(.is-open)) :deep(.entry__figure),
.world-line:is(:hover, :has(.is-open)) :deep(.entry__lead::before) { display: none; }
.world :deep(.entry__actions) { align-self: center; margin-right: -5px; }
</style>
