<script setup lang="ts">
// A chosen maze on the start screen: its plan with the lengths, drawn anew with every change, its
// parameters under it, and the button that makes it. The same form as the maze dialog's.
import { computed } from 'vue'
import type { Generator, ParameterValue, ParameterValues } from '../../generators/index.ts'
import Button from '../../../ui/parts/Button.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import { actionText, buildForm } from './form.ts'
import MazeForm from './MazeForm.vue'
import PlanView from './PlanView.vue'

const props = defineProps<{ generator: Generator, values: ParameterValues, changed: boolean }>()
const emit = defineEmits<{ change: [key: string, value: ParameterValue], reset: [], make: [], close: [], larger: [] }>()
const form = computed(() => buildForm(props.generator, props.values))
</script>

<template>
  <aside class="panel" :aria-label="generator.title">
    <div class="panel__drawing">
      <PlanView :drawing="form.drawing" class="panel__plan" />
      <!-- In the line of the scale bar, where the plan never reaches -->
      <IconButton icon="arrows-out" label="Larger drawing" tip-side="left" class="panel__larger" @click="emit('larger')" />
    </div>
    <!-- Another maze begins at its top -->
    <div :key="generator.id" class="panel__body scroll">
      <div class="panel__text">
        <h2 class="panel__name">{{ generator.title }}</h2>
        <p class="panel__lead">{{ generator.summary }}</p>
        <p v-for="note in form.notes" :key="note" class="panel__note">{{ note }}</p>
      </div>
      <MazeForm
        :form="form" :values="values" class="panel__form"
        @change="(key, value) => emit('change', key, value)"
      />
    </div>
    <footer class="panel__foot">
      <Button kind="primary" :disabled="!form.scene" class="panel__open" @click="emit('make')">
        {{ actionText('new', generator) }}
      </Button>
      <Button v-if="changed" @click="emit('reset')">Default values</Button>
    </footer>
    <IconButton icon="x" label="Close" keys="Escape" class="panel__close" @click="emit('close')" />
  </aside>
</template>

<style scoped src="./panel.css" />
<style scoped>
.panel__drawing { position: relative; flex: none; border-bottom: 1px solid var(--rule); background: var(--plate); }
.panel__plan { height: min(320px, 38vh); }
.panel__note { margin-top: 8px; font-size: var(--text-label); line-height: 18px; text-wrap: pretty; color: var(--ink-2); }
.panel__form { padding: 20px var(--edge) 0; }
.panel__larger { position: absolute; right: 12px; bottom: 4px; }
</style>
