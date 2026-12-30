<script setup lang="ts">
// The names of the outcomes with the shapes that the chart has for them, and how often each was.
import { percent } from '../../console/outcomes.ts'
import { vTip } from '../../ui/tip.ts'
import OutcomeMark from '../parts/OutcomeMark.vue'
import { useOutcomes } from './outcomes.ts'

const { kinds, table } = useOutcomes()
</script>

<template>
  <p class="outcomes" data-key="outcomes">
    <span v-for="({ label, shape, isRewarded }, i) in kinds" :key="label" v-tip="`${table.all.counts[i]} of ${table.all.trials} trials ended with ${label}. A full shape is a trial with water`" class="outcome">
      <OutcomeMark :shape="shape" :full="isRewarded" />{{ label }}<b>{{ percent(table.all.counts[i]!, table.all.trials) }}</b>
    </span>
  </p>
</template>

<style scoped>
/* In one line: what finds no room is in the table */
.outcomes { display: flex; flex-wrap: wrap; align-items: center; column-gap: 14px; flex: none; height: 18px; overflow: hidden; font-size: var(--text-note); line-height: 18px; color: var(--ink-3); white-space: nowrap; }
.outcome { display: inline-flex; align-items: center; gap: 5px; }
.outcome b { color: var(--ink); }
</style>
