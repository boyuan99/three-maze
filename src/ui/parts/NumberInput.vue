<script setup lang="ts">
// A number one can drag, type or step. Dragging sideways changes it (Shift ten times as fast, Alt ten
// times as fine, Escape puts it back); a click or Enter opens it for typing, where sums and other units
// work ('100/2', '1.2 m', '+=5'; ../numbers.ts); arrow keys step it.
//
// It tells what happens: change(value) for a finished value, or start, move..., end or cancel while it is
// dragged. `value` null: the selected things
// differ, or there is no value (then give a placeholder).
import { computed, nextTick, ref } from 'vue'
import { useDrag } from '../drag.ts'
import { isPanelOpen, isShortcut } from '../focus.ts'
import { formatNumber, numberText, parseNumber, tidy } from '../numbers.ts'
import type { Units } from '../numbers.ts'

const props = withDefaults(defineProps<{
  value: number | null
  label: string
  /** What is written behind the number. */
  unit?: string
  /** The units that can be typed behind a number: '1.2 m' in a field in cm. */
  units?: Units
  min?: number
  max?: number
  /** One arrow key press, or 4 px of dragging. */
  step?: number
  digits?: number
  /** Only whole numbers. */
  whole?: boolean
  /** A letter or a word before the number: x, from. */
  axis?: string
  placeholder?: string
  /** Something is wrong with this value. */
  mark?: 'warning' | 'error' | null
  disabled?: boolean
}>(), { unit: '', units: undefined, min: -Infinity, max: Infinity, step: 1, digits: 4, axis: '', placeholder: 'mixed', mark: null })

const emit = defineEmits<{ change: [value: number, step?: boolean], start: [], move: [value: number], end: [], cancel: [] }>()

const typing = ref(false)
const text = ref('')
const reason = ref('')
const input = ref<HTMLInputElement | null>(null)
const field = ref<HTMLElement | null>(null)
const shown = computed(() => props.value === null ? props.placeholder : numberText(props.value, props.digits))

function fit(value: number): number {
  const bounded = Math.max(props.min, Math.min(props.max, value))
  return tidy(props.whole ? Math.round(bounded) : bounded)
}

/** Opened with a key: then the keyboard stays on this field, and else the next key is for the view, unless a dialog lies over it. */
let byKey = false
async function type(start?: string, key = false): Promise<void> {
  if (props.disabled) return
  byKey = key
  typing.value = true
  reason.value = ''
  text.value = start ?? (props.value === null ? '' : formatNumber(props.value, 6))
  await nextTick()
  input.value?.focus()
  if (start === undefined) input.value?.select()
}

function finish(keep: boolean, refocus = false): void {
  if (!typing.value) return
  if (keep && text.value.trim() !== '') {
    const parsed = parseNumber(text.value, { current: props.value, units: props.units })
    if (!parsed.ok) {
      // Leaving the field gives up; Enter says why it cannot be read
      if (refocus) { reason.value = parsed.reason; return }
    } else {
      const value = fit(parsed.value)
      if (value !== props.value) emit('change', value)
    }
  }
  typing.value = false
  reason.value = ''
  if (refocus && (byKey || isPanelOpen())) void nextTick(() => field.value?.focus())
}

function onInputKey(event: KeyboardEvent): void {
  // Ctrl+S, Ctrl+K and F5 are for the page; everything else is typing
  if (!isShortcut(event)) event.stopPropagation()
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault()
    finish(event.key === 'Enter', true)
  // Tab goes on to the next field, and leaving this one finishes it (blur); finished before, the field
  // would be gone from under the focus, and Tab would land on it again
  } else if (event.key !== 'Tab' && reason.value) reason.value = ''
}

const scale = (event: { shiftKey: boolean, altKey: boolean }) => event.shiftKey ? 10 : event.altKey ? 0.1 : 1

function onKey(event: KeyboardEvent): void {
  if (props.disabled || event.ctrlKey || event.metaKey) return
  const up = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
  if (up) {
    if (props.value !== null) emit('change', fit(props.value + up * props.step * scale(event)), true)
  } else if (event.key === 'Enter' || event.key === 'F2') void type(undefined, true)
  // Alt+3 goes to another page; taken for typing, it would write a 3 here
  else if (!event.altKey && /^[-+*/(\d.,=]$/.test(event.key)) void type(event.key, true)
  else return
  event.preventDefault()
  event.stopPropagation()
}

// ---- dragging ----
let from = { x: 0, value: 0 }
/** The pointer has gone far enough: it is no click. */
const dragging = ref(false)
const { hold } = useDrag({
  move(event) {
    if (!dragging.value) {
      const dx = event.clientX - from.x
      if (Math.abs(dx) < 4 || props.value === null) return
      dragging.value = true
      // Only the 4 px that tell a drag from a click do not count: the first move of a fast hand goes farther
      from.x += Math.sign(dx) * 4
      emit('start')
    }
    // From the last place, so that pressing Shift or Alt on the way does not make it jump
    const step = props.step * scale(event)
    const steps = Math.trunc((event.clientX - from.x) / 4)
    if (!steps) return
    from.x += steps * 4
    // From the value it had: 5.5 goes to 6.5, not to 6
    const next = fit(from.value + steps * step)
    if (next === from.value) return
    from.value = next
    emit('move', next)
  },
  end() {
    if (!dragging.value) return void type()
    dragging.value = false
    emit('end')
  },
  cancel() {
    if (dragging.value) emit('cancel')
    dragging.value = false
  },
})
function onDown(event: PointerEvent): void {
  if (props.disabled) return
  from = { x: event.clientX, value: props.value ?? 0 }
  hold(event)
}
</script>

<template>
  <span class="number" :class="{ 'is-typing': typing, 'is-dragging': dragging, 'is-disabled': disabled, 'is-empty': value === null, [`is-${mark}`]: mark }">
    <input
      v-if="typing" ref="input" v-model="text" class="number__input" :aria-label="label" :aria-invalid="!!reason" spellcheck="false" autocomplete="off"
      @keydown="onInputKey" @blur="finish(true)"
    >
    <span
      v-else ref="field" class="number__field" role="spinbutton" :tabindex="disabled ? -1 : 0" :aria-label="label" :aria-valuenow="value ?? undefined"
      :aria-valuemin="Number.isFinite(min) ? min : undefined" :aria-valuemax="Number.isFinite(max) ? max : undefined"
      :aria-valuetext="value === null ? placeholder : `${shown} ${unit}`" :aria-disabled="disabled || undefined" @pointerdown="onDown" @keydown="onKey"
    ><span v-if="axis" class="number__axis" :class="{ 'is-word': axis.length > 1 }">{{ axis }}</span><span class="number__value" :class="{ 'is-none': value === null }">{{ shown }}</span></span>
    <span v-if="unit" class="number__unit">{{ unit }}</span>
    <span v-if="reason" class="number__reason" role="alert">{{ reason }}</span>
  </span>
</template>

<style scoped>
.number { position: relative; display: inline-flex; align-items: center; justify-content: flex-end; min-width: 0; flex: 1; }
/* Lines as high as those of the label of a row, here and in the other parts: so both stand on one line at the usual scales of a screen */
.number__field, .number__input { height: 23px; padding: 0 5px; border-radius: var(--radius-s); font: var(--regular) var(--text-figure)/26px var(--mono); color: var(--ink); }
.number__field { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; min-width: 64px; cursor: ew-resize; touch-action: none; }
.number__field:hover, .is-dragging .number__field { background: var(--wash); }
.is-empty .number__field { cursor: text; } /* nothing to drag from */
.is-dragging .number__field { color: var(--blue); }
.number__axis { margin-right: auto; color: var(--ink-3); }
.number__axis.is-word { font-family: var(--sans); font-size: var(--text-label); }
.number__value.is-none { font-family: var(--sans); font-size: var(--text-label); font-style: italic; color: var(--ink-3); }
.number__input { flex: 1; width: 100%; min-width: 64px; text-align: right; background: var(--plate); outline: 1px solid var(--blue); outline-offset: -1px; } /* over what is selected, where a shadow would lie under it */
.number__input[aria-invalid="true"] { outline-color: var(--red); }
.number__unit { flex: none; min-width: 22px; padding-left: 3px; font-size: var(--text-note); color: var(--ink-3); white-space: nowrap; }
.number__reason {
  position: absolute; z-index: 5; right: 0; top: 26px; padding: 4px 8px; border-radius: var(--radius-s); font-size: var(--text-label); line-height: 16px;
  white-space: nowrap; background: var(--red-wash); color: var(--red);
}
.is-warning .number__field { background: var(--yellow-wash); color: var(--yellow); }
.is-error .number__field { background: var(--red-wash); color: var(--red); }
.is-disabled .number__field { cursor: default; background: none; color: var(--ink-3); }
</style>
