<script setup lang="ts">
// One Phosphor icon in the text colour (../icons.ts; tools/ui/icons.mjs adds more).
import { computed } from 'vue'
import { ICONS } from '../icons.ts'

const props = withDefaults(defineProps<{ name: string, size?: number }>(), { size: 16 })
const path = computed(() => (ICONS as Record<string, string>)[props.name] ?? '')
</script>

<template>
  <svg class="icon" :width="size" :height="size" viewBox="0 0 256 256" aria-hidden="true"><path :d="path" /></svg>
</template>

<style scoped>
.icon { display: block; flex: none; fill: currentColor; }
</style>
