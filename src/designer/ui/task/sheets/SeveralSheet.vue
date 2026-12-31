<script setup lang="ts">
// The data sheet of several selected states: what can be done with all of them at once.
import type { Id } from '../../../../experiment/types.ts'
import { addAction } from '../../../task/edit.ts'
import { useEdit } from '../../edit.ts'
import ActionLine from '../../../../ui/parts/ActionLine.vue'
import Section from '../../../../ui/parts/Section.vue'
import { useTaskActions } from '../actions.ts'
import { useGoTo } from '../goto.ts'
import SheetHead from './SheetHead.vue'

const props = defineProps<{ ids: readonly Id[] }>()
const edit = useEdit()
const actions = useTaskActions()
const { goToPick } = useGoTo()
const inAll = (label: string, action: Parameters<typeof addAction>[2]) =>
  edit.apply(label, (draft) => { for (const id of props.ids) addAction(draft, { state: id, list: 'entry' }, action) })
</script>

<template>
  <SheetHead kind="Selected" :name="`${ids.length} states`" fixed="These are several states" />
  <Section title="States">
    <button v-for="id in ids" :key="id" type="button" class="one clip" @click="goToPick({ kind: 'state', id })">{{ id }}</button>
  </Section>
  <Section title="In all of them, on entry">
    <ActionLine icon="snowflake" label="Freeze" @click="inAll('Freeze in several states', { freeze: true })" />
    <ActionLine icon="person-simple-walk" label="Unfreeze" @click="inAll('Unfreeze in several states', { freeze: false })" />
    <ActionLine icon="moon" label="Blank the display" @click="inAll('Blank the display in several states', { display: 'blank' })" />
    <ActionLine icon="monitor" label="Show the world" @click="inAll('Show the world in several states', { display: 'on' })" />
  </Section>
  <div class="actions">
    <ActionLine icon="copy-simple" label="Duplicate" keys="Ctrl+D" @click="actions.duplicateStates(ids)" />
    <ActionLine icon="trash" label="Delete" keys="Delete" danger @click="actions.removeStates(ids)" />
  </div>
</template>

<style scoped>
.one {
  display: block; width: 100%; min-height: var(--rule-row); font: var(--regular) var(--text-figure)/26px var(--mono); border-bottom: 1px solid var(--rule);
  color: var(--blue);
}
.one:hover { background: var(--wash); }
.actions { margin-top: 20px; border-top: 1px solid var(--rule-firm); }
</style>
