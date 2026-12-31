<script setup lang="ts">
// The edge between two parts of the page, to drag. A double click gives it its usual place.
import { useDrag } from '../drag.ts'

const props = defineProps<{
  value: number
  min: number
  max: number
  /** The side of the part whose size it sets. */
  side: 'left' | 'right' | 'bottom'
  label: string
  usual: number
}>()
const emit = defineEmits<{ change: [value: number] }>()
let from = { at: 0, value: 0 }
const place = (event: PointerEvent) => props.side === 'bottom' ? event.clientY : event.clientX
const sign = () => props.side === 'left' ? 1 : -1
const fit = (value: number) => Math.round(Math.max(props.min, Math.min(props.max, value)))

const { isHeld, hold } = useDrag({
  move: event => emit('change', fit(from.value + sign() * (place(event) - from.at))),
  end: () => {},
  cancel: () => emit('change', from.value),
})
function down(event: PointerEvent): void {
  from = { at: place(event), value: props.value }
  hold(event)
}
function key(event: KeyboardEvent): void {
  const by = { ArrowLeft: -8, ArrowRight: 8, ArrowUp: 8, ArrowDown: -8 }[event.key]
  if (!by) return
  event.preventDefault()
  event.stopPropagation()
  emit('change', fit(props.value + (props.side === 'left' ? by : props.side === 'right' ? -by : by)))
}
</script>

<template>
  <div
    class="splitter" :class="[`is-${side}`, { 'is-active': isHeld }]" role="separator" tabindex="0" :aria-label="label" :aria-orientation="side === 'bottom' ? 'horizontal' : 'vertical'"
    :aria-valuenow="value" :aria-valuemin="min" :aria-valuemax="max" @pointerdown="down" @dblclick="emit('change', usual)" @keydown="key"
  />
</template>

<style scoped>
.splitter { position: absolute; z-index: 3; touch-action: none; outline-offset: -2px; }
.splitter.is-left { right: -3px; top: 0; bottom: 0; width: 6px; cursor: col-resize; }
.splitter.is-right { left: -3px; top: 0; bottom: 0; width: 6px; cursor: col-resize; }
.splitter.is-bottom { left: 0; right: 0; top: -3px; height: 6px; cursor: row-resize; }
.splitter::after { content: ''; position: absolute; background: var(--blue); opacity: 0; transition: opacity var(--quick) var(--ease); }
.splitter.is-left::after { right: 3px; top: 0; bottom: 0; width: 1px; }
.splitter.is-right::after { left: 3px; top: 0; bottom: 0; width: 1px; }
.splitter.is-bottom::after { left: 0; right: 0; top: 3px; height: 1px; }
.splitter:hover::after, .splitter.is-active::after { opacity: 1; }
</style>
