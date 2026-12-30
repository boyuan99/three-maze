<script setup lang="ts">
// What a world gives the task, on its data sheet: the values the task reads while the animal is here, so
// that one task can, say, reward more in one world than in another. They are made in the Task workspace,
// where they are read; each name leads there.
import { computed } from 'vue'
import type { Id, Scalar } from '../../../experiment/types.ts'
import type { Scope } from '../../core/tree.ts'
import { setWorldParameter } from '../../task/edit.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import ScalarField from '../task/fields/ScalarField.vue'
import { useGoTo } from '../task/goto.ts'
import { vTip } from '../../../ui/tip.ts'
import { ownValues } from './ownValues.ts'

const ui = useDesigner()
const edit = useEdit()
const { goToPick } = useGoTo()
const values = computed(() => ownValues(ui.file.value, ui.worldId.value))
const writer = (id: Id) => (draft: Scope, value: Scalar) => setWorldParameter(draft, draft.worldId, id, value)
const give = (id: Id, value: Scalar) => edit.apply(`Give ${id} a value`, draft => writer(id)(draft, value))
</script>

<template>
  <Section v-if="values.length" title="Values for the task" aside="while the animal is here">
    <Row v-for="{ id, value, first } in values" :key="id">
      <template #label>
        <button v-tip="`${id}: show it in the task`" type="button" class="name" @click="goToPick({ kind: 'parameter', id })">{{ id }}</button>
      </template>
      <ScalarField v-if="value !== undefined" :value="value" :write="writer(id)" :label="id" :step="`Change ${id}`" />
      <button v-else type="button" class="link is-value" @click="give(id, first)">Give it a value</button>
    </Row>
  </Section>
</template>

<style scoped>
.name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; font: var(--regular) var(--text-label)/26px var(--mono); color: var(--blue); }
.name:hover { text-decoration: underline; text-underline-offset: 3px; }
</style>
