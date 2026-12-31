<script setup lang="ts">
// The actions of a state's entry or exit, or of a transition, in the order in which they are done.
import type { Action } from '../../../../experiment/types.ts'
import { placeKey } from '../../../task/parts.ts'
import type { ListAt } from '../../../task/parts.ts'
import ActionRow from './ActionRow.vue'
import AddAction from './AddAction.vue'

defineProps<{
  actions: readonly Action[]
  at: ListAt
  /** What stands there while there is no action. */
  none?: string
  /** The button that adds one stands elsewhere. */
  bare?: boolean
}>()
</script>

<template>
  <div class="actions">
    <ul class="actions__list" data-sort-kind="action" :data-sort-list="placeKey(at)">
      <ActionRow v-for="(action, i) in actions" :key="i" :action="action" :at="at" :index="i" />
      <li v-if="!actions.length && none" class="actions__none">{{ none }}</li>
    </ul>
    <AddAction v-if="!bare" :at="at" />
  </div>
</template>

<style scoped>
.actions__none { min-height: var(--rule-row); line-height: 26px; border-bottom: 1px solid var(--rule); color: var(--ink-3); }
.actions__list { min-height: 2px; margin-bottom: 2px; }
</style>
