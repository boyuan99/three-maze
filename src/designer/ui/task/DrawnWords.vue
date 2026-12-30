<script setup lang="ts">
// Lines of words in the drawing of a task: the words of a transition beside its line, or of one that
// stays inside a state. The lines are broken where the drawing was laid out (src/designer/task/drawing.ts),
// with the widths of ./measure.ts, so every line is set as it is and never wraps. `--word` and `--word-line` set
// another size.
import type { TextLine } from '../../task/drawing.ts'

defineProps<{ lines: readonly TextLine[] }>()
</script>

<template>
  <span class="words">
    <span v-for="(line, i) in lines" :key="i" class="words__line" :class="`is-${line.tone}`">
      <template v-for="(word, j) in line.words" :key="j">
        {{ j && !word.tight ? ' ' : '' }}<span :class="word.kind && `w-${word.kind}`">{{ word.text }}</span></template>
    </span>
  </span>
</template>

<style scoped>
.words { display: block; font-size: var(--word, 12px); line-height: var(--word-line, 17px); }
.words__line { display: block; height: var(--word-line, 17px); overflow: hidden; text-overflow: ellipsis; white-space: pre; color: var(--ink-3); }
.words__line.is-when { font-weight: 500; color: var(--ink); }
.words__line.is-if { color: var(--ink-2); }
[class^="w-"] { font-family: var(--mono); font-size: calc(var(--word, 12px) * 11.5 / 12); }
.w-strong { font-family: var(--sans); font-size: inherit; }
.w-zone { color: var(--green); }
.is-do .w-figure, .is-do .w-value, .is-do .w-outcome, .is-do .w-variable, .is-do .w-factor, .is-do .w-parameter, .is-do .w-timer,
.is-do .w-state {
  color: var(--ink-2);
}
.w-spawn { color: var(--yellow); }
</style>
