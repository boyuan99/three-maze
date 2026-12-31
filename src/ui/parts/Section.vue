<script setup lang="ts">
// A titled part of a data sheet: a rule under the title, ruled rows below (Row.vue). What stands beside the
// title stays on its line: a tooltip has the rest.
import { vWhole } from '../whole.ts'

defineProps<{ title: string, aside?: string }>()
</script>

<template>
  <section class="section">
    <header class="section__title">
      <h3>{{ title }}</h3>
      <span class="section__aside"><slot name="aside"><span v-whole class="clip">{{ aside }}</span></slot></span>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.section { margin-top: 18px; }
.section__title { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 28px; border-bottom: 1px solid var(--rule-firm); }
.section__title h3 { font-weight: var(--semibold); line-height: 27px; color: var(--ink); white-space: nowrap; }
.section__aside { display: flex; align-items: center; min-width: 0; font-size: var(--text-label); color: var(--ink-3); }
</style>
