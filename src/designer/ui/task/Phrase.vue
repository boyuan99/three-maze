<script setup lang="ts">
// A phrase of the task in the page's own type (src/designer/task/words.ts): names and figures in the
// monospaced face, zones green, spawns yellow. With `links`, the names of states, timers, variables,
// guards, factors, zones and spawns lead to them. What belongs together stands on one line: '60 ms'.
import type { Phrase } from '../../task/words.ts'
import { useGoTo } from './goto.ts'

defineProps<{ words: Phrase, links?: boolean }>()
const { wayTo } = useGoTo()
</script>

<template>
  <span class="phrase"><template v-for="(word, i) in words" :key="i">{{ !i || word.tight ? '' : word.bound ? '\u00a0' : ' ' }}<button
    v-if="links && wayTo(word)" type="button" class="phrase__link" :class="`w-${word.kind}`" @click.stop="wayTo(word)?.()"
  >{{ word.text }}</button><span v-else :class="word.kind && `w-${word.kind}`">{{ word.text }}</span></template></span>
</template>

<style scoped>
.phrase { min-width: 0; }
[class*="w-"] { font-family: var(--mono); font-size: 0.93em; }
.w-figure { white-space: nowrap; }
.w-strong { font: inherit; font-weight: var(--medium); }
.w-zone { color: var(--green); }
.w-spawn { color: var(--yellow); }
.phrase__link { display: inline; max-width: 100%; border-radius: 2px; }
.phrase__link:not(.w-zone, .w-spawn) { color: var(--blue); }
.phrase__link:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
