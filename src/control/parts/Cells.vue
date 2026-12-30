<script setup lang="ts">
// The four cells beside the picture (Plate.vue), or in a row where there is none. 'far': figures to be read from across the room;
// 'words': what a start opens, where the figures will stand; 'figures': those of the serial monitor.
withDefaults(defineProps<{
  kind?: 'far' | 'words' | 'figures'
  /** Nothing has been heard of the session for a while */
  old?: boolean
  /** A pause: the two that go on by themselves are quiet */
  held?: boolean
}>(), { kind: 'far' })
</script>

<template>
  <div class="cells" :class="[`is-${kind}`, { 'is-old': old, 'is-held': held }]"><slot /></div>
</template>

<style scoped>
.cells { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(calc(var(--far) * 0.98 + 53px), 1fr)); gap: 0 var(--gap); min-width: 0; }
.cells.is-figures { grid-template: auto / repeat(4, minmax(0, 1fr)); }
/* Under a large figure one line, whatever it says */
.cells.is-far :deep(.cell__more) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cells.is-old :deep(.cell__value), .cells.is-held :deep(.is-clock .cell__value) { color: var(--ink-3); font-weight: var(--regular); }
.cells.is-words :deep(.cell) { padding-bottom: 0; }
.cells.is-words :deep(.cell__label) { font-size: var(--text-body); }
.cells.is-words :deep(.cell:not(.is-bad, .is-warned) .cell__label) { color: var(--ink-3); }
.cells.is-words :deep(.cell__value) { display: flex; align-items: center; gap: 6px; min-height: 32px; margin: 2px 0 0; font-size: var(--near); line-height: 1.45; letter-spacing: -0.015em; }
/* Such as the folder of the data */
.cells.is-words :deep(.cell__text) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cells.is-figures :deep(.cell__value) { font-size: calc(var(--far) * 0.62); line-height: 1.1; font-variant-numeric: tabular-nums; }
</style>
