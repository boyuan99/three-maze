<script setup lang="ts">
// A button with words, as src/ui has it, for what somebody must not press by mistake: it takes no press that was meant for
// what stood in its place before (../press.ts). It can show its key; the one that shows Ctrl Enter is pressed by it from
// everywhere (../keyboard.ts). A press of the mouse leaves the keyboard where it is.
import { onActivated, ref } from 'vue'
import Button from '../../ui/parts/Button.vue'
import Keys from '../../ui/parts/Keys.vue'
import type { Tip } from '../../ui/tip.ts'
import { settle, takesPress, vSettles } from '../press.ts'
import type { Weight } from '../press.ts'

const props = withDefaults(defineProps<{
  label: string
  kind?: 'plain' | 'line' | 'primary' | 'danger'
  icon?: string
  /** 'Ctrl+Enter' */
  keys?: string
  /** How careful it is with a press */
  weight?: Weight
  /** A line round one that is red */
  outlined?: boolean
  disabled?: boolean
  tip?: Tip
}>(), { kind: 'plain', icon: '', keys: '', weight: 'step', tip: null })
const emit = defineEmits<{ press: [] }>()

const button = ref<InstanceType<typeof Button> | null>(null), element = () => button.value!.$el as HTMLElement
/** Enter, the space bar and Ctrl Enter make a click without a pointer */
const press = ({ detail, timeStamp }: MouseEvent) => { if (takesPress(element(), detail > 0, timeStamp)) emit('press') }
// A page that is shown again can have changed in the same moment: then this is called for a button that is gone already, too
onActivated(() => { if (button.value) settle(element(), props.weight) })
</script>

<template>
  <Button
    ref="button" v-settles="{ weight, words: label }" class="press" :class="{ 'has-keys': keys, 'is-outlined': outlined }" :kind="kind" :icon="icon" :disabled="disabled" :tip="tip"
    :data-main="keys === 'Ctrl+Enter' ? '' : undefined" data-keeps-focus @click="press"
  >
    <span class="press__words"><slot>{{ label }}</slot></span>
    <Keys v-if="keys" :keys="keys" class="press__keys" />
  </Button>
</template>

<style scoped>
.press.has-keys { padding-right: 8px; }
.press.is-outlined { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--red) 45%, transparent); }
.press.is-outlined:disabled { box-shadow: inset 0 0 0 1px var(--rule-firm); }
/* A name in a button never pushes its neighbours out */
.press__words { display: flex; gap: 0.3em; min-width: 0; }
.press__keys { margin-left: 2px; }
.press.is-primary :deep(kbd) { border-color: color-mix(in srgb, var(--primary-text) 38%, transparent); background: none; color: color-mix(in srgb, var(--primary-text) 82%, transparent); }
.press.is-primary:disabled :deep(kbd) { border-color: var(--rule-firm); color: inherit; }
</style>
