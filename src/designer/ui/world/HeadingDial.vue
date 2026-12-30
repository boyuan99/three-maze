<script setup lang="ts">
// A dial for a heading, seen from above as the maze is: up is ahead (-z). One turns it with the
// pointer, in the steps of the snapping (Alt: freely), or with the arrow keys.
import { computed, ref } from 'vue'
import { snapTo } from '../../core/snapping.ts'
import { wrapDegrees } from '../../core/geometry.ts'
import { useDrag } from '../../../ui/drag.ts'
import { lookOf } from './things.ts'

const props = defineProps<{ value: number, label: string, /** The angle it keeps to, degrees. */ snap: number, disabled?: boolean }>()
const emit = defineEmits<{ change: [value: number, step?: boolean], start: [], move: [value: number], end: [], cancel: [] }>()

const R = 40, C = R + 4
const face = ref<SVGSVGElement | null>(null)
const ticks = Array.from({ length: 24 }, (_, i) => {
  const [x, z] = lookOf(i * 15), long = i % 6 ? i % 3 ? 3 : 5 : 8
  return `M${C + x * R} ${C + z * R}L${C + x * (R - long)} ${C + z * (R - long)}`
}).join('')
/** The arrow, from a little behind the middle to near the rim. */
const arrow = computed(() => {
  const [x, z] = lookOf(props.value)
  const at = (along: number, side: number) => `${(C + along * x - side * z).toFixed(2)} ${(C + along * z + side * x).toFixed(2)}`
  const tip = at(R - 13, 0)
  return { line: `M${at(-14, 0)}L${tip}M${at(R - 20, -5)}L${tip}L${at(R - 20, 5)}`, foot: [C - 14 * x, C - 14 * z] }
})

function headingAt(event: PointerEvent): number | null {
  const box = face.value!.getBoundingClientRect()
  const [x, z] = [event.clientX - box.left - C, event.clientY - box.top - C]
  if (Math.hypot(x, z) < 4) return null
  const degrees = Math.atan2(-x, -z) * 180 / Math.PI
  return wrapDegrees(event.altKey ? Math.round(degrees) : snapTo(degrees, props.snap))
}
function turn(event: PointerEvent): void {
  const heading = headingAt(event)
  if (heading !== null && heading !== props.value) emit('move', heading)
}
const { isHeld, hold } = useDrag({ move: turn, end: () => emit('end'), cancel: () => emit('cancel') })
function down(event: PointerEvent): void {
  if (props.disabled || !hold(event)) return
  emit('start')
  turn(event)
}
function key(event: KeyboardEvent): void {
  const by = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[event.key]
  if (!by || props.disabled || event.ctrlKey || event.metaKey) return
  emit('change', wrapDegrees(props.value + by * (event.altKey ? 1 : props.snap)), true)
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <svg
    ref="face" class="dial" :class="{ 'is-turning': isHeld, 'is-disabled': disabled }"
    :width="2 * C" :height="2 * C" :viewBox="`0 0 ${2 * C} ${2 * C}`"
    role="slider" :tabindex="disabled ? -1 : 0" :aria-label="label" :aria-valuenow="value" aria-valuemin="-180" aria-valuemax="180"
    :aria-valuetext="`${value} degrees`" :aria-disabled="disabled || undefined" @pointerdown="down" @keydown="key"
  >
    <circle :cx="C" :cy="C" :r="R" class="dial__face" />
    <path :d="ticks" class="dial__ticks" />
    <path :d="arrow.line" class="dial__arrow" />
    <circle :cx="arrow.foot[0]" :cy="arrow.foot[1]" r="3" class="dial__foot" />
  </svg>
</template>

<style scoped>
.dial { display: block; flex: none; margin: -4px; border-radius: 50%; cursor: grab; touch-action: none; }
.dial:focus-visible { border-radius: 50%; }
/* The browser draws a ring of its own, an orange one, round a drawing that the mouse has pressed */
.dial:focus:not(:focus-visible) { outline: none; }
.dial.is-turning { cursor: grabbing; }
.dial__face { fill: transparent; }
.dial:hover .dial__face, .is-turning .dial__face { fill: var(--wash); }
.dial__ticks { fill: none; stroke: var(--tick); }
.dial__arrow { fill: none; stroke: var(--yellow); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.dial__foot { fill: var(--yellow); }
.is-disabled { cursor: default; }
.is-disabled .dial__face { fill: none; }
</style>
