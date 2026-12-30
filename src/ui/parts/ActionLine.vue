<script setup lang="ts">
// Something one can do with everything a data sheet is about: a ruled line with its sign, its words and
// its key.
import Icon from './Icon.vue'
import Keys from './Keys.vue'

defineProps<{ icon: string, label: string, keys?: string, danger?: boolean, disabled?: boolean }>()
</script>

<template>
  <button type="button" class="action" :class="{ 'is-danger': danger }" :disabled="disabled">
    <Icon :name="icon" :size="15" />
    <span class="action__name">{{ label }}</span>
    <Keys v-if="keys" :keys="keys" />
  </button>
</template>

<style scoped>
.action {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 30px; padding: 0 4px; border-bottom: 1px solid var(--rule);
  color: var(--ink-2);
}
.action .icon { color: var(--ink-3); }
.action__name { flex: 1; }
.action:hover { background: var(--wash); color: var(--ink); }
.action.is-danger { color: var(--red); }
.action.is-danger:hover { background: var(--red-wash); color: var(--red); }
.action.is-danger:hover .icon { color: inherit; }
.action:disabled { color: var(--tick); background: none; }
</style>
