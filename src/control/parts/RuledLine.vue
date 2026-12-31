<script setup lang="ts">
// The one ruled line between the plate and the lower part: which animal it is before a session ('animal'), with a second one for what its
// experiment lets one choose ('settings'), the steps while a session runs ('steps'), the data file after its end ('file')
// and what somebody has written of it ('note'), the port of the serial monitor ('serial'), and in a test of the valve which valve and which pulses
// ('valve', 'pulses').
//
// In the line of the steps the urgent one stands apart, in the slot `hold`: in a pause two share its place, which is `holdWidth` px wide so that
// nothing else moves (stepWidth.ts). <i class="apart" /> stands between steps that differ in weight.
withDefaults(defineProps<{
  kind: 'animal' | 'settings' | 'steps' | 'file' | 'note' | 'serial' | 'valve' | 'pulses'
  label: string
  title?: string
  holdWidth?: number
}>(), { title: '', holdWidth: 0 })
defineSlots<{ hold?(): unknown, default(): unknown, more?(): unknown }>()
</script>

<template>
  <section class="line" :class="`is-${kind}`" :aria-label="label">
    <div class="line__row">
      <h2 v-if="title" class="line__title">{{ title }}</h2>
      <span v-if="$slots.hold" class="line__hold" :style="holdWidth ? { width: `${holdWidth}px` } : undefined"><slot name="hold" /></span>
      <slot />
    </div>
    <!-- A second, quiet line -->
    <p v-if="$slots.more" class="line__more"><slot name="more" /></p>
  </section>
</template>

<style scoped>
.line { position: relative; flex: none; margin: 6px var(--edge) 0; border-block: 1px solid var(--rule-firm); }
.line__row { display: flex; align-items: center; gap: 4px 22px; min-height: 43px; }
.line__title { flex: none; font-weight: var(--semibold); color: var(--ink); }
.line:is(.is-settings, .is-note, .is-pulses) { margin-top: 0; border-top: 0; }
.line.is-note .line__row { min-height: 34px; }
.line.is-note .line__more { margin-top: -3px; }
.line:is(.is-animal, .is-settings, .is-valve, .is-pulses) .line__title { min-width: 56px; }
.line__more { margin: -7px 0 7px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.line__more :deep(.link) { display: inline; font: var(--regular) var(--text-note)/18px var(--mono); }
.line.is-file :deep(.button + .button) { margin-left: -14px; }
.line:is(.is-file, .is-note) .line__row > :deep(.button:last-child) { margin-right: -12px; }
.line.is-serial .line__row { gap: 4px 20px; }
.line.is-serial :deep(.button) { margin: 0 -8px; }
.line.is-serial .line__row > :deep(.button:last-child) { margin-right: -12px; }
.line.is-serial :deep(.push) { min-width: 0; }
/* The words of the steps stand at the margin of the page, and what is seen under the pointer reaches beyond it */
.line.is-steps { margin-inline: calc(var(--edge) - 10px); border: 0; }
.line.is-steps::before { content: ''; position: absolute; left: 10px; right: 10px; top: 0; height: 1px; background: var(--rule-firm); }
.line.is-steps .line__row { gap: 12px; min-height: calc(var(--step) + 8px); }
/* The box of the urgent one is seen, so it begins at the margin of the page */
.line__hold { display: flex; gap: 12px; flex: none; margin-left: 10px; }
.line__hold > :deep(.step) { flex: 1; }
.line.is-steps :deep(.apart) { flex: none; width: 1px; height: calc(var(--step) - 14px); background: var(--rule-firm); }
</style>
