<script setup lang="ts">
// A module of the running session: its title over a rule, a few figures or words at the right end of it, and under it one thing. How
// much room it takes of its column (Columns.vue): 'own' what it needs, 'chart' a share that has a limit, 'list' all that is left. What at the
// right end has no room in a narrow column that of a chart leaves out: @container module (max-width: 330px) { ... }.
import { vWhole } from '../../ui/whole.ts'

withDefaults(defineProps<{
  /** The slot `title` puts something else in its place, such as the two words of modules that share a place */
  title: string
  /** Beside the title: of what of several this is, such as the world of the map */
  of?: string | undefined
  room?: 'own' | 'chart' | 'list'
  /** A rule under the title, for what consists of lines */
  ruled?: boolean
}>(), { room: 'own' })
defineSlots<{ title?(): unknown, aside?(): unknown, default(): unknown }>()
</script>

<template>
  <section class="module" :class="[`is-${room}`, { 'is-ruled': ruled }]" :aria-label="title">
    <header class="module__head"><slot name="title"><h3>{{ title }}</h3><span v-if="of" v-whole class="module__of clip" :data-key="`of ${title}`">{{ of }}</span></slot><span class="module__aside"><slot name="aside" /></span></header>
    <slot />
  </section>
</template>

<style scoped>
.module { display: flex; flex-direction: column; flex: none; min-width: 0; }
.module.is-chart { container: module / inline-size; flex: 1 1 0; min-height: 96px; max-height: 270px; }
.module.is-list { flex: 1 1 0; min-height: 150px; }
.module.is-ruled .module__head { border-bottom: 1px solid var(--rule); }
.module__head { display: flex; align-items: center; gap: 10px; flex: none; height: 26px; font-size: var(--text-label); color: var(--ink-3); }
.module__of { flex: 0 1 auto; min-width: 0; color: var(--ink-2); }
.module__head h3 { flex: none; font-size: var(--text-body); font-weight: var(--semibold); color: var(--ink); white-space: nowrap; }
/* The title of two modules that share a place: of its two words one holds */
.module__head > :deep(.words) { margin-left: -8px; }
.module__head > :deep(.words .word) { font-size: var(--text-body); color: var(--ink-3); }
.module__head > :deep(.words .word.is-on) { font-weight: var(--semibold); color: var(--ink); }
.module__aside { display: flex; align-items: center; justify-content: flex-end; gap: 12px; flex: 1; min-width: 0; white-space: nowrap; }
.module__aside :deep(.words) { margin: 0 -8px 0 -6px; }
</style>
