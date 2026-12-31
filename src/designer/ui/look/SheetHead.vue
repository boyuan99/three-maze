<script setup lang="ts">
// The head of a data sheet: what kind of thing it is, what one can do with it, and its name in the
// serif, which can be changed by pressing it.
import { computed } from 'vue'
import { applyName, nameProblem } from '../../app/names.ts'
import { parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import NameField from '../../../ui/parts/NameField.vue'

const props = defineProps<{ kind: string, target: Ref }>()
const { model } = useDesigner()
const name = computed(() => parseRef(props.target).id)
</script>

<template>
  <header class="head">
    <p class="head__kind">{{ kind }}</p>
    <div class="head__actions"><slot /></div>
    <NameField
      :key="target" class="head__name" :name="name" :check="text => nameProblem(model.doc.scope, target, text)"
      @change="text => applyName(model, target, text)"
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
