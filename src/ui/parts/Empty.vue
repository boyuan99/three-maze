<script setup lang="ts">
// What stands where there is nothing yet: what belongs here, and how to get it.
defineProps<{ title?: string }>()
</script>

<template>
  <div class="empty">
    <p v-if="title" class="empty__title">{{ title }}</p>
    <p class="empty__text"><slot /></p>
    <div v-if="$slots.actions" class="empty__actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.empty { padding: 12px 0; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.empty__title { font-size: var(--text-body); font-weight: var(--medium); line-height: 20px; color: var(--ink-2); }
/* Their words, or their icons, stand under the text above */
.empty__actions { display: flex; flex-wrap: wrap; gap: 4px; margin: 8px 0 0 -9px; }
.empty__actions > :deep(.button:not(.has-icon):first-child) { margin-left: -3px; }
</style>
