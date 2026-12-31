<script setup lang="ts">
// The data sheet of a button for the operator: what it says, and what happens when it is pressed.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { setLabel } from '../../../task/edit.ts'
import { labelProblem } from '../../../task/settings.ts'
import { useEdit } from '../../edit.ts'
import Row from '../../../../ui/parts/Row.vue'
import Section from '../../../../ui/parts/Section.vue'
import TextInput from '../../../../ui/parts/TextInput.vue'
import ActionList from '../fields/ActionList.vue'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'

const props = defineProps<{ id: Id }>()
const store = useTask()
const edit = useEdit()
const button = computed(() => store.task.value!.buttons![props.id]!)
const setText = (text: string) => edit.apply(`What ${props.id} says`, draft => setLabel(draft, props.id, text.trim()))
</script>

<template>
  <SheetHead kind="Button" :name="id" named="button" copies removes />
  <Section title="For the operator" aside="while a session runs">
    <Row label="Says" class="says"><TextInput :value="button.label" label="What the button says" align="right" :check="labelProblem" @change="setText" /></Row>
  </Section>
  <Section title="When pressed" aside="in this order">
    <ActionList :actions="button.do" :at="{ button: id }" none="Nothing yet" />
  </Section>
</template>

<style scoped>
/* A label is long: the word before it takes no more room than it needs */
.says :deep(.row__label) { width: auto; margin-right: 8px; }
</style>
