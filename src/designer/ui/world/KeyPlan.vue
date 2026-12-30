<script setup lang="ts">
// The world very small beside the name of a thing, with the thing marked: where it is. A press goes
// there in the 3D view.
import { computed } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import { vTip } from '../../../ui/tip.ts'
import { footprintsAmong, isSpeck, keyPlan, pathOf } from './footprints.ts'

const props = defineProps<{ refs: readonly Ref[] }>()
const ui = useDesigner()
const world = computed(() => ui.scene.value.ir?.world)
const plan = computed(() => world.value && keyPlan(world.value))
const marked = computed(() => {
  if (!world.value || !plan.value) return null
  const list = footprintsAmong(world.value, props.refs), { at } = plan.value
  // A point, and what is only a speck at this scale: a dot, drawn by the round ends of a line
  const dots = list.filter(f => isSpeck(f, at)).map(({ bounds: { x0, x1, z0, z1 } }) => {
    const [x, y] = at([(x0 + x1) / 2, (z0 + z1) / 2])
    return `M${x.toFixed(1)} ${y.toFixed(1)}h0`
  }).join('')
  // What is wide is only tinted: a floor in full blue would be all one saw of the plan
  return { wide: pathOf(list, at, 'floor', 'zone'), narrow: pathOf(list, at, 'body', 'panel'), dots }
})
</script>

<template>
  <button
    v-if="plan && marked && (marked.wide || marked.narrow || marked.dots)" v-tip="{ text: 'Show it in the view', keys: '.' }" type="button"
    class="key-plan" aria-label="Show it in the view" @click="ui.viewport.value?.frame(refs)"
  >
    <svg :width="plan.width" :height="plan.height" :viewBox="`0 0 ${plan.width} ${plan.height}`" aria-hidden="true">
      <path :d="plan.floors" class="is-floor" />
      <path v-if="marked.wide" :d="marked.wide" class="is-wide" />
      <path :d="plan.bodies" class="is-body" />
      <path v-if="marked.narrow" :d="marked.narrow" class="is-narrow" />
      <path v-if="marked.dots" :d="marked.dots" class="is-dot" />
    </svg>
  </button>
</template>

<style scoped>
.key-plan { flex: none; padding: 4px; margin: -4px; border-radius: var(--radius-m); }
.key-plan:hover { background: var(--wash); }
.key-plan svg { display: block; overflow: visible; }
.is-floor { fill: var(--press); }
.is-body { fill: var(--tick); stroke: var(--tick); stroke-width: 0.8; }
.is-wide { fill: var(--blue-wash); stroke: var(--blue); stroke-width: 1.4; stroke-linejoin: round; }
.is-narrow { fill: var(--blue); stroke: var(--blue); stroke-width: 1.8; stroke-linejoin: round; }
.is-dot { fill: none; stroke: var(--blue); stroke-width: 5; stroke-linecap: round; }
</style>
