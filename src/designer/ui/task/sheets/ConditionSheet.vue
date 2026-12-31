<script setup lang="ts">
// The data sheet of a condition with a name (a guard, in the file): when it holds, and which
// transitions ask for it.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { setGuard } from '../../../task/edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import Section from '../../../../ui/parts/Section.vue'
import { useCondition } from '../fields/condition.ts'
import ConditionPart from '../fields/ConditionPart.vue'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import Uses from './Uses.vue'

const props = defineProps<{ id: Id }>()
const store = useTask()
const guard = computed(() => store.task.value!.guards![props.id]!)
// A condition with nothing in it holds always; the last comparison can go without taking the name along
const isEmpty = computed(() => 'all' in guard.value && guard.value.all.length === 0)
const condition = useCondition(
  () => isEmpty.value ? undefined : guard.value,
  (draft, next) =>
    setGuard(draft, props.id, next === undefined ? { all: [] } : typeof next === 'string' ? { all: [next] } : next),
  () => props.id
)
const { root, canGrow } = condition
</script>

<template>
  <SheetHead kind="Condition" :name="id" named="guard" copies removes />
  <Section title="It holds if">
    <ConditionPart v-if="root" :part="root" :path="[]" :condition="condition" />
    <AddLine v-if="canGrow" :what="root ? 'And' : 'Comparison'" label="Add a condition" :items="condition.toAdd([])" />
  </Section>
  <Uses kind="guard" :id="id" none="No transition asks for it yet." />
</template>
