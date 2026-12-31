<script setup lang="ts">
// A short message at the foot of a window (../message.ts), over what stands there.
defineProps<{ text: string }>()
</script>

<template><p v-if="text" class="message" role="status">{{ text }}</p></template>

<style scoped>
.message {
  position: fixed; z-index: 70; left: 50%; bottom: 20px; max-width: min(560px, calc(100vw - 48px)); padding: 6px 14px; border: 1px solid var(--rule-firm); border-radius: var(--radius-m);
  background: var(--plate); color: var(--ink); box-shadow: var(--shadow); transform: translateX(-50%);
}
</style>
