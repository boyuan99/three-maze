<script setup lang="ts">
// '+ Action': the quiet line under a list that adds to it, at once or, with `items`, by a menu that asks
// what. What is given to it besides (a class, a press) is the button's.
import Icon from './Icon.vue'
import type { MenuItem } from './menu.ts'
import MenuButton from './MenuButton.vue'

defineOptions({ inheritAttrs: false })
defineProps<{
  /** One word: 'Action'. */
  what: string
  /** In full, for those who hear the page: 'Add an action'. */
  label: string
  items?: readonly MenuItem[]
}>()
</script>

<template>
  <span class="add-line">
    <MenuButton v-if="items" v-bind="$attrs" :items="items" words align="start" :label="label"><Icon name="plus" :size="12" />{{ what }}</MenuButton>
    <button v-else v-bind="$attrs" type="button" :aria-label="label"><Icon name="plus" :size="12" />{{ what }}</button>
  </span>
</template>

<style scoped>
/* The plus stands under the words above, and the wash of the button reaches a little further. [type]: before what
   MenuButton.vue says of its own */
.add-line { display: inline-block; margin-left: -6px; }
.add-line :deep(button[type]) {
  display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px 0 6px; border-radius: var(--radius-s);
  font-size: var(--text-label); color: var(--ink-3);
}
.add-line :deep(button[type]:hover), .add-line :deep(button[type][aria-expanded="true"]) { background: var(--wash); color: var(--ink); }
</style>
