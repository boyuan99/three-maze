<script setup lang="ts">
// One figure of the strip: what it is, its value large, a line that says more, and room for a small
// drawing under it.
import type { Tone } from '../../walk/events.ts'
import { vTip } from '../../../ui/tip.ts'

withDefaults(defineProps<{
  label: string
  value: string | number
  /** Small, behind the value. */
  unit?: string
  more?: string
  /** What is cut off or left out, on hover. */
  tip?: string
  moreTip?: string
  tone?: Tone
  /** There is nothing to tell: quiet. */
  none?: boolean
  /** The label itself says something: 'Paused'. */
  strong?: boolean
}>(), { unit: '', more: '', tip: '', moreTip: '', tone: 'plain' })
</script>

<template>
  <div class="cell">
    <h3 class="cell__label" :class="{ 'is-strong': strong }">{{ label }}<slot name="aside" /></h3>
    <p v-tip="tip" class="cell__value clip" :class="{ 'is-none': none }">{{ value }}<small v-if="unit">{{ unit }}</small></p>
    <slot name="more"><p v-if="more" v-tip="moreTip" class="cell__more clip" :class="`is-${tone}`">{{ more }}</p></slot>
    <slot />
  </div>
</template>

<style scoped>
.cell { flex: 1 1 0; min-width: 0; max-width: 168px; }
.cell__label {
  display: flex; align-items: center; gap: 5px; height: 18px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3);
  white-space: nowrap;
}
.cell__label.is-strong { color: var(--ink); font-weight: var(--medium); }
.cell__value {
  height: 32px; font-size: 24px; line-height: 32px; font-weight: var(--medium); letter-spacing: -0.02em; color: var(--ink);
}
.cell__value.is-none { color: var(--ink-3); font-weight: var(--regular); }
.cell__value small {
  margin-left: 6px; font-size: var(--text-body); font-weight: var(--regular); letter-spacing: 0; color: var(--ink-3);
}
.cell__more { height: 18px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.cell__more.is-good { color: var(--green); }
.cell__more.is-bad { color: var(--red); }
@media (max-width: 1400px) { .cell__value { font-size: 21px; } }
@media (min-width: 2000px) { .cell { max-width: 232px; } }
</style>
