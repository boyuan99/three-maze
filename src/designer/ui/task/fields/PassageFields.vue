<script setup lang="ts">
// How the animal gets from one world into another: whether it appears at a spawn point or stays where it is, and
// whether the change is seen at once, as a fade through a colour, or behind one colour for a while.
import { computed, nextTick, ref } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import type { Switch } from '../../../task/parts.ts'
import { useEdit } from '../../edit.ts'
import type { FieldListeners } from '../../edit.ts'
import ColorInput from '../../parts/ColorInput.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import Words from '../../../../ui/parts/Words.vue'
import { vTip } from '../../../../ui/tip.ts'

type Passage = Pick<Switch, 'spawn' | 'keeps' | 'transition'>
const props = defineProps<{
  spawn: Id | null
  keeps?: Switch['keeps']
  transition: Switch['transition']
  spawns: readonly Id[]
  /** Part of a form, which writes nothing yet. */
  form?: boolean
}>()
const emit = defineEmits<{ change: [next: Partial<Passage>], write: [draft: Scope, next: Partial<Passage>] }>()
const edit = useEdit()
const how = computed(() => props.transition?.type ?? 'cut')
const HOW = [
  { value: 'cut', label: 'At once', tip: 'The next picture shows the new world' },
  { value: 'fade', label: 'Fade', tip: 'The old world fades out and the new one in' },
  { value: 'blank', label: 'Blank', tip: 'One colour for a while, then the new world' },
] as const
const spawnOptions = computed(() => [...new Set([...props.spawns, props.spawn ?? 'start'])].map(
  id => ({ value: id, label: id, hint: props.spawns.includes(id) ? undefined : 'is not there' })
))
/** null: it stays where it is. */
const arrivalOptions = computed(() => [
  { value: null, label: 'Where it is' }, ...spawnOptions.value.map(option => ({ ...option, group: 'Spawn points' })),
])
const setSpawn = (id: Id) => ({ spawn: id === 'start' ? null : id })
/** An animal that stays where it is runs on while the world fades: held, it would stand still in the middle of a run. */
const RUNS_ON = { motion: 'continue' } as const
const setArrival = (id: Id | null) => emit('change', id !== null ? { keeps: undefined, ...setSpawn(id) } : {
  keeps: true, ...props.transition?.type === 'fade' ? { transition: { ...props.transition, ...RUNS_ON } } : {},
})
const fields = ref<HTMLElement | null>(null)
function setHow(type: 'cut' | 'fade' | 'blank') {
  emit('change', {
    transition: type === 'cut' ? null : {
      ...props.transition, type, duration: props.transition?.duration ?? (type === 'fade' ? 1 : 2),
      ...props.keeps && type === 'fade' && !props.transition ? RUNS_ON : {},
    }
  })
  // The rows that a fade brings would lie out of sight in a low window
  void nextTick(() => fields.value?.scrollIntoView({ block: 'nearest' }))
}
/** For what is seen of the change. A form writes nothing yet: it is told every value, also while it is dragged. */
function field<T>(step: string, make: (value: T) => Switch['transition']): FieldListeners<T> {
  if (!props.form) return edit.field<T>(step, (draft, value) => emit('write', draft, { transition: make(value) }))
  const tell = (value: T) => emit('change', { transition: make(value) })
  let before: Switch['transition'] = null
  return {
    change: tell, move: tell, end() {},
    start() { before = props.transition },
    cancel() { emit('change', { transition: before }) },
  }
}
const duration = field<number>('Change how long the switch takes', value => ({ ...props.transition!, duration: value }))
const colour = field<string>('Change the colour of the switch', (value) => {
  const { color: _old, ...others } = props.transition!
  return value === '#000000' ? others : { ...others, color: value }
})
const setMotion = (motion: 'freeze' | 'continue') => {
  const { motion: _old, ...others } = props.transition!
  emit('change', { transition: motion === 'freeze' ? others : { ...others, motion } })
}
</script>

<template>
  <span ref="fields" class="passage" :class="{ 'is-form': form }">
    <span class="passage__row">
      <span class="passage__label">Arrives at</span>
      <Picker
        :value="keeps ? null : spawn ?? 'start'" :options="arrivalOptions" label="Where the animal appears" :mono="!keeps"
        @change="setArrival"
      />
    </span>
    <span v-if="keeps && spawnOptions.length > 1" class="passage__row">
      <span v-tip="'Where it goes if something is in its way there, or there is no floor'" class="passage__label has-tip">Without room</span>
      <Picker
        :value="spawn ?? 'start'" :options="spawnOptions" label="Where the animal goes if it has no room there" mono
        @change="id => emit('change', setSpawn(id))"
      />
    </span>
    <span class="passage__row">
      <span class="passage__label">The change</span>
      <Words :value="how" :options="HOW" label="How the change is seen" @change="setHow" />
    </span>
    <template v-if="transition">
      <span class="passage__row">
        <span class="passage__label">Takes</span>
        <NumberInput
          :value="transition.duration" label="How long the switch takes" unit="s" :min="0.05" :step="0.1" v-on="duration"
        />
      </span>
      <span class="passage__row">
        <span class="passage__label">Through</span>
        <ColorInput :value="transition.color ?? '#000000'" label="Colour between the worlds" v-on="colour" />
      </span>
      <span class="passage__row">
        <span v-tip="'Whether running moves the animal until the change is over'" class="passage__label has-tip">Running</span>
        <Words
          :value="transition.motion ?? 'freeze'"
          :options="[{ value: 'freeze', label: 'Has no effect' }, { value: 'continue', label: 'Goes on' }]"
          label="Running meanwhile" @change="setMotion"
        />
      </span>
    </template>
  </span>
</template>

<style scoped>
.passage { display: block; scroll-margin-bottom: 8px; }
.passage__row { display: flex; align-items: center; min-height: 26px; }
.is-form .passage__row { min-height: var(--rule-row); border-bottom: 1px solid var(--rule); }
.passage__label { flex: none; margin-right: auto; font-size: var(--text-label); color: var(--ink-3); }
.passage__label.has-tip { text-decoration: underline dotted var(--ink-4); text-underline-offset: 4px; }
</style>
