<script setup lang="ts">
// The line under the 3D view, as under a figure: where the pointer is, what is selected or what the
// tool expects next, how things snap, and the unit. Of what the tool expects only whole parts show, as
// many as fit; a tooltip has them all. In a narrow plate the tool's words come before the rest.
import { computed, ref } from 'vue'
import { describe, place } from '../../app/describe.ts'
import { GRID_STEPS } from '../../core/snapping.ts'
import { useDesigner } from '../context.ts'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { vTip } from '../../../ui/tip.ts'
import type { TipOptions } from '../../../ui/tip.ts'
import { commandMenu } from './commandMenu.ts'

const ui = useDesigner()
const { bench, scope } = ui
const at = computed(() => {
  const point = ui.pointer.value?.point
  return point ? { x: place(point[0], scope.value), z: place(point[2], scope.value) } : null
})
const chosen = computed(() => {
  const { value: refs } = ui.selection
  if (!refs.length) return null
  if (refs.length > 1) return { name: `${refs.length} things`, figure: '' }
  return describe(scope.value, refs[0]!)
})
const hint = ref<HTMLElement | null>(null)
/** The whole hint, asked for when the tooltip is about to show: only where a part of it had no room. */
const whole: TipOptions = {
  side: 'top',
  get text() {
    const { value: el } = hint, { value: said } = ui.hint
    if (!el || !said || el.scrollHeight <= el.clientHeight + 4) return ''
    return `${said.text}. ${said.keys.map(({ key, does }) => `${key}: ${does}`).join('. ')}`
  },
}
const snapping = computed((): MenuItem[] => [
  ...commandMenu(ui, ['snap']),
  { label: 'Also to edges and centres of objects', on: bench.snap.objects, disabled: !bench.snap.enabled, run: () => { bench.snap.objects = !bench.snap.objects } },
  { title: 'Grid' },
  ...GRID_STEPS.map(step => ({ label: `${step} cm`, on: bench.snap.grid === step, run: () => { bench.snap.grid = step } })),
  { title: 'Turning' },
  ...[5, 15, 45].map(angle => ({ label: `${angle}\u00b0`, on: bench.snap.angle === angle, run: () => { bench.snap.angle = angle } })),
])
const units = computed(() => commandMenu(ui, ['unit-mm', 'unit-cm', 'unit-m']))
</script>

<template>
  <footer class="caption">
    <span class="caption__at" aria-hidden="true">x <b>{{ at?.x ?? '\u2013' }}</b></span>
    <span class="caption__at" aria-hidden="true">z <b>{{ at?.z ?? '\u2013' }}</b></span>
    <span v-if="ui.hint.value" ref="hint" v-tip="whole" class="caption__hint" role="status">
      <span class="clip">{{ ui.hint.value.text }}</span>
      <span v-for="key in ui.hint.value.keys" :key="key.key" class="caption__key"><kbd>{{ key.key }}</kbd>{{ key.does }}</span>
    </span>
    <span v-else-if="chosen" class="caption__chosen clip">{{ chosen.name }} <b>{{ chosen.figure }}</b></span>
    <MenuButton :items="snapping" label="Snapping" words class="caption__button caption__snap">Snap <b>{{ bench.snap.enabled ? `${bench.snap.grid} cm, ${bench.snap.angle}\u00b0` : 'off' }}</b></MenuButton>
    <MenuButton :items="units" label="Unit of length" words class="caption__button caption__unit">Unit <b>{{ ui.file.value.units.length }}</b></MenuButton>
  </footer>
</template>

<style scoped>
.caption { container-type: inline-size; display: flex; align-items: center; gap: 16px; flex: none; height: var(--caption); padding: 0 12px 0 20px; background: var(--plate); font-size: var(--text-label); color: var(--ink-3); white-space: nowrap; }
.caption b { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-2); }
.caption__at { min-width: 62px; }
.caption__at b { padding-left: 2px; }
/* A part that has no room goes to a second line, which nobody sees */
.caption__hint { display: flex; flex-wrap: wrap; column-gap: 14px; min-width: 0; height: 20px; overflow: hidden; color: var(--ink-2); }
.caption__key { flex: none; }
.caption__key kbd { margin-right: 6px; }
.caption :deep(.caption__button) { height: 24px; font-size: var(--text-label); color: var(--ink-3); }
.caption :deep(.caption__snap) { margin-left: auto; }
@container (max-width: 640px) { .caption__at { display: none; } }
@container (max-width: 440px) { .caption :deep(.caption__unit) { display: none; } }
@container (max-width: 300px) { .caption :deep(.caption__snap) { display: none; } }
</style>
