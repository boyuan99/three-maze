<script setup lang="ts">
// The way back to the editor, always at the right end of the strip.
import Keys from '../../../ui/parts/Keys.vue'
import { useWalk } from './useWalk.ts'

const { leave } = useWalk()
</script>

<template>
  <button type="button" class="leave" @click="leave()">Leave<Keys keys="Escape" /></button>
</template>

<style scoped>
.leave {
  display: flex; align-items: center; flex: none; gap: 8px; height: 24px; margin-right: -6px; padding: 0 6px;
  border-radius: var(--radius-s); font-size: var(--text-label); font-weight: var(--medium); color: var(--ink);
}
.leave:hover { background: var(--wash); }
</style>
