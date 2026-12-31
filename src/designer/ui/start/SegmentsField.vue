<script setup lang="ts">
// The stretches of a track, or panels in a row, as a list one can edit: what each looks like, its name
// and its length, in the order the animal meets them. A stretch is moved by its grip or with the arrow
// keys on it.
import { computed, nextTick, ref } from 'vue'
import { idFrom } from '../../app/names.ts'
import { formatNumber, tidy } from '../../../ui/numbers.ts'
import { lengthsIn } from '../../core/numbers.ts'
import { idProblem } from '../../core/tree.ts'
import type { Segment, SegmentsParameter } from '../../generators/index.ts'
import { useDrag } from '../../../ui/drag.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import PatternField from './PatternField.vue'

const props = defineProps<{ spec: SegmentsParameter, value: Segment[] }>()
const emit = defineEmits<{ change: [value: Segment[]] }>()

const total = computed(() => tidy(props.value.reduce((sum, segment) => sum + segment.length, 0), 2))
const grips = ref<HTMLElement[]>([])
const list = ref<HTMLElement | null>(null)
/** The stretches when one of them, or its length, was taken hold of. */
let before = props.value

const change = (index: number, part: Partial<Segment>) =>
  emit('change', props.value.map((segment, i) => i === index ? { ...segment, ...part } : segment))
/** A length that is dragged is followed at once, and goes back if the drag is broken off. */
function dragged(index: number) {
  // What is typed is taken as it is, and the form says what is used instead (MazeForm.vue)
  const within = (length: number) => Math.max(props.spec.minLength, Math.min(props.spec.maxLength, length))
  return {
    change: (length: number, step?: boolean) => change(index, { length: step ? within(length) : length }),
    move: (length: number) => change(index, { length: within(length) }),
    start: () => { before = props.value }, cancel: () => emit('change', before),
  }
}

function move(from: number, to: number): void {
  if (to < 0 || to >= props.value.length || from === to) return
  const next = [...props.value]
  next.splice(to, 0, ...next.splice(from, 1))
  emit('change', next)
}
function add(after = props.value.length - 1): void {
  const like = props.value[after]!
  const names = new Set(props.value.map(segment => segment.name))
  let n = props.value.length + 1
  while (names.has(`${props.spec.item}${n}`)) n++
  emit('change', props.value.toSpliced(after + 1, 0, { ...like, name: `${props.spec.item}${n}` }))
}
const remove = (index: number) => emit('change', props.value.toSpliced(index, 1))
const checkName = (index: number) => (text: string) => {
  const name = idFrom(text)
  const taken = props.value.some((segment, i) => i !== index && segment.name.toLowerCase() === name.toLowerCase())
  return idProblem(name) ?? (taken ? 'Another one has this name' : null)
}
const menu = (index: number): MenuItem[] => {
  const { length } = props.value, floor = props.value[index]?.floor === true
  const items: MenuItem[] = [
    { label: 'Move up', icon: 'arrow-up', disabled: index === 0, run: () => move(index, index - 1) },
    { label: 'Move down', icon: 'arrow-down', disabled: index === length - 1, run: () => move(index, index + 1) },
    { label: 'Add one after it', icon: 'plus', disabled: length >= props.spec.maxCount, run: () => add(index) },
  ]
  if (props.spec.item === 'segment') {
    items.push('rule', { label: 'Its floor in this look too', on: floor, run: () => change(index, { floor: !floor || undefined }) })
  }
  const disabled = length <= props.spec.minCount
  items.push('rule', { label: 'Remove', icon: 'trash', danger: true, disabled, run: () => remove(index) })
  return items
}

// ---- the grip ----
const held = ref(-1)
/** The list holds the pointer: the grip changes its place in it, and would lose it with that. */
const { hold } = useDrag({
  move({ clientY }) {
    const rows = [...list.value!.children]
    const to = rows.findIndex((row) => {
      const { top, bottom } = row.getBoundingClientRect()
      return clientY >= top && clientY < bottom
    })
    if (to < 0 || to === held.value) return
    move(held.value, to)
    held.value = to
  },
  end() { held.value = -1 },
  cancel() {
    held.value = -1
    emit('change', before)
  },
})
function grab(event: PointerEvent): void {
  const grip = (event.target as Element).closest<HTMLElement>('.segment__grip')
  if (!grip || !hold(event)) return
  held.value = Number(grip.dataset.index)
  before = props.value
}
function gripKey(event: KeyboardEvent, index: number): void {
  const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
  if (!by) return
  event.preventDefault()
  event.stopPropagation()
  move(index, index + by)
  void nextTick(() => grips.value.find(grip => Number(grip.dataset.index) === index + by)?.focus())
}
</script>

<template>
  <div class="segments">
    <ol ref="list" class="segments__list" :class="{ 'is-moving': held >= 0 }" @pointerdown="grab">
      <li v-for="(segment, index) in value" :key="segment.name" class="segment" :class="{ 'is-held': held === index }">
        <button
          ref="grips" v-tip="'Drag to move it, or use the arrow keys'" type="button" class="segment__grip"
          :data-index="index" :aria-label="`Move ${segment.name}`" @keydown="gripKey($event, index)"
        >
          <Icon name="dots-six-vertical" :size="14" />
        </button>
        <PatternField :value="segment.look" :label="`Look of ${segment.name}`" bare @change="look => change(index, { look })" />
        <TextInput
          :value="segment.name" :label="`Name of ${spec.item} ${index + 1}`" mono class="segment__name"
          :check="checkName(index)" @change="name => change(index, { name: idFrom(name) })"
        />
        <NumberInput
          :value="segment.length" unit="cm" :units="lengthsIn('cm')" :label="`Length of ${segment.name}`" class="segment__length"
          :mark="segment.length < spec.minLength || segment.length > spec.maxLength ? 'warning' : null" v-on="dragged(index)"
        />
        <MenuButton :items="menu(index)" :label="`More about ${segment.name}`" class="segment__more" />
      </li>
    </ol>
    <div class="segments__foot">
      <Button icon="plus" :disabled="value.length >= spec.maxCount" @click="add()">Add a {{ spec.item }}</Button>
      <span class="segments__total">{{ formatNumber(total, 2) }} cm in all</span>
    </div>
  </div>
</template>

<style scoped>
.segments { width: 100%; }
.segment { display: flex; align-items: center; gap: 6px; height: 32px; margin-left: -6px; border-bottom: 1px solid var(--rule); }
.segment.is-held { background: var(--blue-wash); }
.segment__grip {
  display: grid; place-items: center; flex: none; width: 16px; height: 24px; border-radius: var(--radius-s);
  color: var(--tick); cursor: grab; touch-action: none;
}
.segment:hover .segment__grip, .segment__grip:focus-visible { color: var(--ink-3); }
.is-held .segment__grip { color: var(--blue); }
.segments__list.is-moving, .is-moving .segment__grip { cursor: grabbing; }
.segment__name { flex: 1 1 60px; }
.segment__length { flex: 0 0 96px; }
.segment :deep(.segment__more) { min-width: 22px; height: 24px; margin-right: -4px; }
.segments__foot { display: flex; align-items: center; justify-content: space-between; margin: 4px 0 0 -9px; }
.segments__total { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
</style>
