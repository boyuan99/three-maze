<script setup lang="ts">
// A sky unrolled as the animal at the start has it around itself: ahead in the middle, behind at both
// ends. What the maze hides is veiled, with a line along the top of the walls, so that one sees which
// part of the sky, and which landmark, is there for the animal at all (./panorama.ts). Dragging the
// sky turns it; the landmarks of a drawn sky can be picked, dragged and stretched here.
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { wrapAngle } from '../../skies/index.ts'
import type { SkyCue } from '../../skies/index.ts'
import { tidy } from '../../../ui/numbers.ts'
import { useDesigner } from '../context.ts'
import { useDrag } from '../../../ui/drag.ts'
import { usePixelRatio } from '../size.ts'
import { directionAt, placeForWords, skyEdge, wallLine } from './panorama.ts'
import type { Cover } from './panorama.ts'
import type { SkyPicture } from './skyPictures.ts'
import { draggedCue, frameOf } from './skyThings.ts'
import type { CueHandle } from './skyThings.ts'

const props = withDefaults(defineProps<{
  picture: SkyPicture | null
  width: number
  /** The heading at the start, and how far the sky is turned, degrees to the left. */
  ahead: number
  turned: number
  /** What the maze hides; null while it is not known. */
  cover: readonly Cover[] | null
  /** Landmarks to be edited; without them the sky only turns. */
  cues?: readonly SkyCue[]
  chosen: number | null
  /** The sky can be turned by dragging it. */
  turns: boolean
  /** What stands there without a picture. */
  empty?: string
}>(), { cues: () => [], empty: 'No sky: the background colour is all there is above the walls' })
const emit = defineEmits<{
  /** While the sky or a cue is dragged: 'start', then changes, then 'end' (or 'cancel'). */
  gesture: [step: 'start' | 'end' | 'cancel']
  turn: [degrees: number]
  choose: [index: number | null]
  cue: [index: number, cue: SkyCue]
  remove: [index: number]
}>()

/** Elevations shown, degrees. */
const [LOW, HIGH] = [-12, 80]
const ui = useDesigner()
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const box = useTemplateRef<HTMLElement>('box')
const ratio = usePixelRatio()
const scale = computed(() => props.width / 360)
const height = computed(() => Math.round((HIGH - LOW) * scale.value))
const yOf = (elevation: number) => (HIGH - elevation) * scale.value
/** The middle of a pixel, so that a line one pixel wide is one pixel wide. */
const sharp = (value: number) => Math.round(value) + 0.5

function draw(): void {
  const el = canvas.value
  if (!el) return
  const k = ratio.value, [w, h] = [Math.round(props.width * k), Math.round(height.value * k)]
  el.width = w
  el.height = h
  const pen = el.getContext('2d')!
  const style = getComputedStyle(el)
  const { picture } = props
  if (picture) {
    pen.imageSmoothingQuality = 'high'
    const top = yOf(90) * k, full = 180 * scale.value * k
    // Whole pixels, or a line would show where the picture meets itself
    for (let x = Math.round(skyEdge(w, props.ahead, props.turned)); x < w; x += w) pen.drawImage(picture, x, top, w, full)
  } else {
    pen.fillStyle = ui.world.value.environment?.background ?? '#000000'
    pen.fillRect(0, 0, w, h)
  }
  const { cover } = props
  if (!cover?.length) return
  const step = w / cover.length
  pen.fillStyle = style.getPropertyValue('--plate')
  pen.globalAlpha = 0.8
  cover.forEach((list, i) => {
    const [x0, x1] = [Math.round(i * step), Math.round((i + 1) * step)]
    for (const [low, high] of list) {
      const y0 = Math.max(0, yOf(high) * k), y1 = Math.min(h, yOf(low) * k)
      if (y1 > y0) pen.fillRect(x0, y0, x1 - x0, y1 - y0)
    }
  })
  pen.globalAlpha = 1
  const line = wallLine(cover)
  if (!line.some(v => v > 0.2)) return
  pen.beginPath()
  line.forEach((elevation, i) => pen.lineTo((i + 0.5) * step, yOf(elevation) * k))
  pen.lineJoin = 'round'
  for (const [colour, width] of [['--plate', 3.5], ['--ink', 1.25]] as const) {
    pen.strokeStyle = style.getPropertyValue(colour)
    pen.lineWidth = width * k
    pen.stroke()
  }
}
// In the next frame, when the page has the colours of another theme too
watch(() => [
  props.picture, props.width, height.value, props.ahead, props.turned, props.cover, ratio.value, ui.theme.value,
  ui.world.value.environment?.background,
], () => requestAnimationFrame(draw), { flush: 'post' })
onMounted(draw)

// ---- marks ----
const MARKS = [{ at: 0, label: 'ahead at the start' }, { at: 90, label: 'left' }, { at: -90, label: 'right' }]
const ruler = computed(() => Array.from({ length: 24 }, (_, i) => ({ x: Math.round(props.width * i / 24) + 0.5, long: i % 6 === 0 })))
/** Where the line along the walls can be named, free of landmarks. */
const wallName = computed(() => {
  if (!props.cover?.length) return null
  const taken = frames.value.flatMap(({ places }) => places)
  return placeForWords(wallLine(props.cover).map(yOf), props.width, 150, taken, { top: 18, bottom: yOf(3) })
})

// ---- cues ----
const frames = computed(() => props.cues.map((cue, index) => {
  const { left, low, high } = frameOf(cue, props), w = cue.width * scale.value
  const x = props.width / 2 - left * scale.value
  const at = { y: yOf(high), width: w, height: Math.max(4, yOf(low) - yOf(high)) }
  // One that stands behind shows at both ends
  const again = x < 0 ? [x + props.width] : x + w > props.width ? [x - props.width] : []
  return { index, places: [x, ...again].map(place => ({ x: place, ...at })) }
}))
const handlesOf = ({ x, y, width, height }: { x: number, y: number, width: number, height: number }) => [
  { handle: 'left', x, y: y + height / 2 }, { handle: 'right', x: x + width, y: y + height / 2 }, { handle: 'top', x: x + width / 2, y },
] as const

type Drag = { x: number, y: number, moved: boolean }
  & ({ kind: 'sky', turned: number } | { kind: 'cue', index: number, cue: SkyCue, handle: CueHandle })
let drag: Drag | null = null
const dragging = ref(false)
const { hold } = useDrag({ move, end: () => finish('end'), cancel: () => finish('cancel') })

function down(event: PointerEvent, index: number | null, handle: CueHandle = 'move'): void {
  // The panorama holds it, for the landmark that was pressed may show at the other end next
  if (!hold(event, box.value!)) return
  event.stopPropagation()
  box.value!.focus({ preventScroll: true })
  if (index !== null) {
    emit('choose', index)
    drag = { kind: 'cue', index, cue: { ...props.cues[index]! }, handle, x: event.clientX, y: event.clientY, moved: false }
  } else drag = { kind: 'sky', turned: props.turned, x: event.clientX, y: event.clientY, moved: false }
}
function move(event: PointerEvent): void {
  if (!drag) return
  const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 3 || (drag.kind === 'sky' && !props.turns)) return
    drag.moved = dragging.value = true
    emit('gesture', 'start')
  }
  const [right, up] = [dx / scale.value, -dy / scale.value]
  if (drag.kind === 'sky') emit('turn', wrapAngle(tidy(drag.turned - right, event.altKey ? 1 : 0)))
  else emit('cue', drag.index, draggedCue(drag.cue, drag.handle, right, up, event.altKey))
}
function finish(how: 'end' | 'cancel'): void {
  const { moved, kind } = drag!
  drag = null
  dragging.value = false
  if (moved) emit('gesture', how)
  else if (kind === 'sky' && props.cues.length) emit('choose', null)
}
/** To the left and up. */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1],
}
function onKey(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey) return
  const step = event.shiftKey ? 10 : event.altKey ? 0.1 : 1
  const [left, rise] = ARROWS[event.key] ?? [0, 0]
  const { chosen, cues } = props
  const cue = chosen === null ? null : cues[chosen]
  if (cue && (event.key === 'Delete' || event.key === 'Backspace')) emit('remove', chosen!)
  else if (!left && !rise) return
  else if (cue) emit('cue', chosen!, draggedCue(cue, 'move', -left * step, rise * step, true))
  else if (props.turns && left) emit('turn', tidy(wrapAngle(props.turned + left * step), 1))
  else return
  event.preventDefault()
  event.stopPropagation()
}
/** The direction and the height under the pointer: '33\u00b0 left, 60\u00b0 up'. */
const under = ref<string | null>(null)
function onHover(event: PointerEvent): void {
  const at = box.value!.getBoundingClientRect()
  const direction = Math.round(wrapAngle(directionAt(event.clientX - at.left, props.width, props.ahead) - props.ahead))
  const elevation = Math.round(HIGH - (event.clientY - at.top) / scale.value)
  const aside = direction % 180 === 0 ? '' : direction > 0 ? ' left' : ' right'
  under.value = `${Math.abs(direction)}\u00b0${aside}, ${Math.abs(elevation)}\u00b0 ${elevation < 0 ? 'down' : 'up'}`
}
</script>

<template>
  <figure class="panorama" :style="{ width: `${width}px` }">
    <div
      ref="box" class="panorama__view" :class="{ 'is-turning': turns, 'is-dragging': dragging }" tabindex="0" role="group"
      aria-label="The sky around the start, ahead in the middle" :style="{ height: `${height}px` }" @keydown="onKey"
      @pointerdown="down($event, null)" @pointermove="onHover" @pointerleave="under = null"
    >
      <canvas ref="canvas" class="panorama__canvas" :style="{ width: `${width}px`, height: `${height}px` }" />
      <p v-if="!picture" class="panorama__empty"><span>{{ empty }}</span></p>
      <svg class="panorama__marks" :width="width" :height="height">
        <path v-for="kind in ['is-cased', '']" :key="kind" :d="`M0 ${sharp(yOf(0))}H${width}`" class="horizon" :class="kind" />
        <text :x="width - 13" :y="yOf(0) - 5" text-anchor="end">horizon</text>
        <g v-for="e in [30, 60]" :key="e">
          <path v-for="kind in ['is-cased', '']" :key="kind" :d="`M${width - 9} ${sharp(yOf(e))}h9`" class="height" :class="kind" />
          <text :x="width - 13" :y="yOf(e) + 4" text-anchor="end">{{ e }}&deg;</text>
        </g>
        <text v-if="wallName" :x="wallName.x" :y="wallName.y" text-anchor="middle" class="walls">top of the walls</text>
        <template v-for="frame in frames" :key="frame.index">
          <g v-for="(at, i) in frame.places" :key="i" class="cue" :class="{ 'is-chosen': frame.index === chosen }">
            <rect :x="at.x" :y="at.y" :width="at.width" :height="at.height" class="cue__box" @pointerdown="down($event, frame.index)" />
            <template v-if="frame.index === chosen">
              <rect
                v-for="h in handlesOf(at)" :key="h.handle" :x="h.x - 4" :y="h.y - 4" width="8" height="8"
                class="cue__handle" :class="`is-${h.handle}`" @pointerdown="down($event, frame.index, h.handle)"
              />
            </template>
          </g>
        </template>
      </svg>
    </div>
    <svg class="panorama__ruler" :width="width" height="22" aria-hidden="true">
      <path :d="ruler.map(t => `M${t.x} 0v${t.long ? 6 : 3}`).join('')" class="tick" />
      <text
        v-for="m in MARKS" :key="m.at" :x="width * (0.5 - m.at / 360)" y="18" text-anchor="middle" :class="{ 'is-ahead': m.at === 0 }"
      >{{ m.label }}</text>
      <text x="0" y="18">behind</text><text :x="width" y="18" text-anchor="end">{{ under ?? 'behind' }}</text>
    </svg>
  </figure>
</template>

<style scoped>
.panorama__view { position: relative; overflow: hidden; touch-action: none; box-shadow: 0 0 0 1px var(--swatch-edge); }
.panorama__view.is-turning { cursor: grab; }
.panorama__view.is-dragging { cursor: grabbing; }
.panorama__canvas { display: block; }
.panorama__empty {
  position: absolute; left: 0; right: 0; top: 14px; text-align: center; font-size: var(--text-label); pointer-events: none;
}
.panorama__empty span { padding: 3px 8px; border-radius: var(--radius-s); background: var(--plate); color: var(--ink-3); }
.panorama__marks { position: absolute; inset: 0; pointer-events: none; }
text { font: var(--regular) var(--text-note)/1 var(--sans); fill: var(--ink-2); }
/* On any sky: letters and lines with a rim in the colour of the page */
.panorama__marks text { paint-order: stroke; stroke: var(--plate); stroke-width: 3px; stroke-linejoin: round; }
path { fill: none; }
.horizon { stroke: var(--ink-2); stroke-dasharray: 1 5; }
.horizon.is-cased { stroke: var(--plate); stroke-width: 2.5; stroke-dasharray: none; opacity: 0.35; }
.height { stroke: var(--ink); }
.height.is-cased { stroke: var(--plate); stroke-width: 3; }
.walls { fill: var(--ink); }
.panorama__ruler { display: block; }
.tick { stroke: var(--tick); }
.panorama__ruler text { fill: var(--ink-3); }
.panorama__ruler .is-ahead { fill: var(--ink); font-weight: var(--medium); }
.cue { pointer-events: auto; }
.cue__box { fill: transparent; stroke: transparent; stroke-width: 1.5; cursor: move; }
.cue__box:hover { stroke: var(--blue); }
.cue.is-chosen .cue__box { stroke: var(--blue); }
.cue__handle { fill: var(--plate); stroke: var(--blue); stroke-width: 1.5; }
.cue__handle.is-left, .cue__handle.is-right { cursor: ew-resize; }
.cue__handle.is-top { cursor: ns-resize; }
</style>
