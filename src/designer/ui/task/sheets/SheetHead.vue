<script setup lang="ts">
// The head of a data sheet of the task: what it is, what one can do with it, and its name in the serif.
import type { Id } from '../../../../experiment/types.ts'
import type { Named } from '../../../task/edit.ts'
import IconButton from '../../../../ui/parts/IconButton.vue'
import MenuButton from '../../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../../ui/parts/menu.ts'
import NameField from '../../../../ui/parts/NameField.vue'
import { useTaskActions } from '../actions.ts'
import { useTask } from '../store.ts'

const props = defineProps<{
  kind: string
  name: string
  /** The kind of name it is, for one that can be changed. */
  named?: Named
  /** Why the name is as it is, for one that cannot. */
  fixed?: string
  /** More for the menu. */
  items?: MenuItem[]
  /** It can be copied and removed. */
  copies?: boolean
  removes?: boolean
}>()
const store = useTask()
const actions = useTaskActions()
const check = (text: string) => props.named ? actions.nameCheck(props.named, props.name as Id)(text) : null
</script>

<template>
  <header class="head">
    <p class="head__kind clip"><slot name="kind">{{ kind }}</slot></p>
    <div class="head__actions">
      <slot name="actions" />
      <IconButton
        v-if="copies" icon="copy-simple" label="Duplicate" keys="Ctrl+D" @click="actions.duplicate(store.pick.value!)"
      />
      <IconButton v-if="removes" icon="trash" label="Delete" keys="Delete" @click="actions.remove(store.pick.value!)" />
      <MenuButton v-if="items?.length" :items="items" label="More" />
    </div>
    <NameField
      :key="`${kind} ${name}`" class="head__name" :name="name" :check="check"
      :fixed="named ? null : fixed ?? 'It has no name of its own'"
      @change="text => { if (named) actions.rename(named, name, text) }"
    />
  </header>
</template>

<style scoped>
.head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; column-gap: 12px; }
.head__kind { align-self: center; font-size: var(--text-label); line-height: 28px; color: var(--ink-3); }
.head__actions { display: flex; margin-right: -6px; }
.head__actions :deep(button) { color: var(--ink-3); }
.head__actions :deep(button:hover) { color: var(--ink); }
.head__name { grid-column: 1 / -1; }
</style>
