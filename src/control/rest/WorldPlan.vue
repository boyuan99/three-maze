<script setup lang="ts">
// A world of an experiment of v1 from above with its lengths (src/console/designMap.ts). To draw it takes the compiler, which is loaded with the
// first one, and up to some hundredths of a second.
import { shallowRef, watch } from 'vue'
import type { DesignPlan } from '../../console/designMap.ts'
import type { SessionStatus } from '../../console/sessionLink.js'
import MeasuredPlan from './MeasuredPlan.vue'
import type { Drawing } from './pictures.ts'

const props = defineProps<{ design: Drawing, world: string, settings: SessionStatus['settings'] }>()
/** null until it is drawn, and undefined if it cannot be */
const plan = shallowRef<DesignPlan | null | undefined>(null)
watch(() => [props.design, props.world, props.settings] as const, async ([design, world, settings]) => {
  let drawn: DesignPlan | undefined
  try {
    drawn = (await import('../../console/designMap.ts')).planWith(design, world, settings)
  } catch (error) {
    console.error(`${design.id} cannot be drawn from above:`, error)
  }
  if (design === props.design && world === props.world && settings === props.settings) plan.value = drawn
}, { immediate: true })
</script>

<template>
  <MeasuredPlan v-if="plan" :name="world" :plan="plan" :floor="plan.floor" :from="plan.start" />
  <p v-else class="none-yet" :aria-busy="plan === null || undefined">{{ plan === null ? '' : 'It cannot be drawn from above' }}</p>
</template>

<style scoped>
.none-yet { color: var(--ink-3); }
</style>
