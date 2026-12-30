<script setup lang="ts">
// A shortcut as keys: 'Ctrl+Shift+Z'.
import { computed } from 'vue'
import { keyParts } from '../tip.ts'

const props = defineProps<{ keys: string }>()
const parts = computed(() => keyParts(props.keys))
</script>

<template>
  <span class="keys"><kbd v-for="part in parts" :key="part">{{ part }}</kbd></span>
</template>

<style scoped>
.keys { display: inline-flex; gap: 3px; flex: none; }
</style>
