<script setup lang="ts">
// The cross in the margin beside a line of a data sheet that takes the line away. It comes with the
// pointer on the line, or with the keyboard.
import Icon from '../../../../ui/parts/Icon.vue'
import { vTip } from '../../../../ui/tip.ts'

/** What it takes away, for those who hear the page: 'Remove: reward 70 ms'. */
defineProps<{ label: string }>()
</script>

<template>
  <button v-tip="'Remove'" type="button" class="cross" :aria-label="label"><Icon name="x" :size="11" /></button>
</template>

<style scoped>
.cross {
  position: absolute; right: -19px; top: 4px; display: grid; place-items: center; width: 18px; height: 18px;
  border-radius: var(--radius-s); color: var(--ink-3); opacity: 0; outline-offset: -2px;
}
.cross:hover { background: var(--red-wash); color: var(--red); }
:hover > .cross, .cross:focus-visible { opacity: 1; }
</style>
