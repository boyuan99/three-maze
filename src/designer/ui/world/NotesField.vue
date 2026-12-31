<script setup lang="ts">
// A free text about one object: why it is as it is. It is the object's label in the file, so it goes
// where the experiment goes.
import { computed } from 'vue'
import { setOnNodes } from '../../core/commands.ts'
import Section from '../../../ui/parts/Section.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import type { Sheet } from './sheet.ts'

const props = defineProps<{ sheet: Sheet }>()
const { things, refs, edit, named } = props.sheet
const text = computed(() => things.value[0]?.node?.label ?? '')
const write = (value: string) => edit.apply(`Note on ${named.value}`, draft => setOnNodes(draft, refs.value, 'label', value.trim()))
</script>

<template>
  <Section title="Notes">
    <TextInput :value="text" label="Notes" placeholder="Write a note" :rows="1" class="notes" @change="write" />
  </Section>
</template>

<style scoped>
.notes { margin: 4px -5px 0; }
/* As high as its text */
.notes :deep(textarea) { field-sizing: content; min-height: 27px; max-height: 240px; line-height: 20px; color: var(--ink-2); }
</style>
