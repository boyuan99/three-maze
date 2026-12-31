<script setup lang="ts" generic="T extends string">
// The places of the modules of a running session: three columns, the first as wide as the animal's view above it, the others under
// the figures. A module that is not shown gives its room to the others of its column, a column without one is not there.
//
//   <Columns :columns="[{ index: 0, ids: ['map', 'settings'] }]" #="{ id }"><component :is="MODULES[id]" /></Columns>
defineProps<{
  columns: ReadonlyArray<{ index: number, ids: readonly T[] }>
  /** What stands in the first column side by side: a maze that is not long would be small above its settings */
  beside?: boolean
}>()
defineSlots<{ default(props: { id: T }): unknown }>()
</script>

<template>
  <div class="modules scroll" :class="{ 'has-first': columns[0]?.index === 0 }" :style="{ '--columns': columns.length }">
    <div v-for="{ index, ids } in columns" :key="index" class="column" :class="{ 'is-beside': beside && index === 0 && ids.length > 1 }" :data-key="`column ${index}`">
      <slot v-for="id in ids" :id="id" :key="id" />
    </div>
  </div>
</template>

<style scoped>
.modules { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: 0 var(--gap); flex: 1; min-height: 0; padding: 6px calc(var(--edge) - 6px) 8px var(--edge); scrollbar-gutter: stable; }
.modules.has-first { grid-template-columns: var(--picture) repeat(calc(var(--columns) - 1), minmax(0, 1fr)); }
.column { display: flex; flex-direction: column; gap: 12px; min-width: 0; min-height: 0; }
.column.is-beside { display: grid; grid-template-columns: auto minmax(176px, 1fr); gap: 20px; align-content: start; }
</style>
