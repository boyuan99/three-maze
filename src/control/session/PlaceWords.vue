<script setup lang="ts">
// Where the animal is and where it looks, in words with their figures; one below the other beside a map that is not long.
import { computed } from 'vue'
import { useControl } from '../control.ts'
import { placeWords } from './place.ts'
import { usePlans } from './plans.ts'

defineProps<{ isColumn?: boolean }>()
const { session } = useControl(), { startIn, world } = usePlans(), start = computed(() => startIn(world.value))
const words = computed(() => placeWords(session.value!, start.value).map(told => told.split(/(\d+)/)))
</script>

<template>
  <p class="place" :class="{ 'is-column': isColumn }">
    <span v-for="(told, i) in words" :key="i"><template v-for="(part, k) in told" :key="k"><b v-if="k % 2">{{ part }}</b><template v-else>{{ part }}</template></template></span>
  </p>
</template>

<style scoped>
.place { display: flex; align-items: center; gap: 14px; font-size: var(--text-label); color: var(--ink-3); white-space: nowrap; }
.place b { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-2); }
.place.is-column { flex-direction: column; align-items: flex-start; gap: 0; padding-top: 10px; line-height: 19px; }
</style>
