<script setup lang="ts">
// Walk mode: the experiment as the animal meets it. The picture is the stimulus and fills the window;
// nothing lies over it but what the author has switched on. Below it a dark strip says what goes on
// (WalkStrip.vue). The walk itself is in src/designer/walk; here are the keyboard, the mouse and the
// parts of the page.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Move } from '../../walk/hands.ts'
import { useDesigner } from '../context.ts'
import TrialRunDialog from './TrialRunDialog.vue'
import WalkKeys from './WalkKeys.vue'
import WalkNotice from './WalkNotice.vue'
import WalkState from './WalkState.vue'
import WalkStrip from './WalkStrip.vue'
import ZoneNames from './ZoneNames.vue'
import { HELD, PRESSED } from './keys.ts'
import { provideWalk } from './useWalk.ts'

const ui = useDesigner()
const { walk, state, open, act, changePace, closeShortCard, leave } = provideWalk()
/** In the program the window's own buttons lie over the picture. */
const framed = !!window.electron?.designer
const view = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const size = ref({ width: 1, height: 1 })
const walking = computed(() => state.phase.name === 'walking')

/** The picture in the view: all of it, or as large as the shape of a screen allows. */
const picture = computed(() => {
  const { width, height } = size.value, { shape } = state
  if (!shape) return { width, height }
  return width / height > shape
    ? { width: Math.round(height * shape), height } : { width, height: Math.round(width / shape) }
})
function measure(): void {
  const { clientWidth, clientHeight } = view.value!
  size.value = { width: Math.max(1, clientWidth), height: Math.max(1, clientHeight) }
}
watch(picture, ({ width, height }) => walk.value?.resize(width, height, devicePixelRatio), { flush: 'post' })

// ---- keys ----

const hold = (move: Move, down: boolean) => { walk.value?.hands.hold(move, down) }
function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.altKey) return
  if (state.trials) {
    // The dialog has the keys; this one only if nothing in it has the focus any more
    if (event.key === 'Escape') state.trials = false
    return
  }
  hold('fast', event.shiftKey)
  const held = HELD[event.code]
  if (held && !event.ctrlKey && walking.value) {
    event.preventDefault()
    if (event.repeat) return
    closeShortCard()
    return hold(held, true)
  }
  // A button that has the focus is pressed by these two
  const onButton = event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')
  const what = event.ctrlKey ? undefined : PRESSED[event.key.length === 1 ? event.key.toLowerCase() : event.key]
  if (!what || onButton || (!walking.value && what !== 'leave')) return
  event.preventDefault()
  if (event.repeat && what !== 'step') return
  if (what === 'leave') goBack()
  else act(what)
}
/** Escape goes back one thing at a time: the mouse, the whole card, then walk mode. */
function goBack(): void {
  closeShortCard()
  // The browser itself takes Escape to give the mouse back, and may tell of the key all the same
  if (performance.now() - unlockedAt < 300) return
  if (state.looking) document.exitPointerLock()
  else if (state.keys && walking.value) state.keys = null
  else leave()
}
function onKeyUp(event: KeyboardEvent): void {
  hold('fast', event.shiftKey)
  const held = HELD[event.code]
  if (held) hold(held, false)
}

// ---- the mouse ----

/** Degrees per CSS pixel: about as far as the picture moves under the pointer. */
const TURN = 0.12
let dragging = false
let lastX = 0
function down(event: PointerEvent): void {
  if (!walking.value || event.button !== 0 || state.looking) return
  dragging = true
  lastX = event.clientX
  canvas.value!.setPointerCapture(event.pointerId)
  // The mouse goes on turning when it is let go of, until Escape; where it cannot be had, dragging turns
  Promise.resolve(canvas.value!.requestPointerLock()).catch(() => {})
}
function up(): void { dragging = false }
/** An arrow on the stimulus that nobody moves goes away. */
const still = ref(false)
let stilling: ReturnType<typeof setTimeout> | undefined
function move(event: PointerEvent): void {
  still.value = false
  clearTimeout(stilling)
  stilling = setTimeout(() => { still.value = true }, 1500)
  if (!walking.value || !(dragging || state.looking)) return
  // A locked pointer has no place, only a way
  const way = state.looking ? event.movementX : event.clientX - lastX
  lastX = event.clientX
  walk.value!.hands.turnBy((-way * TURN * Math.PI) / 180)
}
let unlockedAt = -Infinity
function onLock(): void {
  state.looking = document.pointerLockElement === canvas.value
  // Nobody hears of a button that is let go of while the mouse is locked: from here on nothing is dragged
  dragging = false
  if (!state.looking) unlockedAt = performance.now()
}
/** The wheel has turned by a notch, CSS pixels: a mouse does it at once, a touchpad in many small steps. */
const NOTCH = 60
let wheeled = 0
function wheel({ deltaY, deltaMode }: WheelEvent): void {
  if (!walking.value || !deltaY) return
  if (Math.sign(deltaY) !== Math.sign(wheeled)) wheeled = 0
  wheeled += deltaMode === WheelEvent.DOM_DELTA_PIXEL ? deltaY : Math.sign(deltaY) * NOTCH
  if (Math.abs(wheeled) < NOTCH) return
  changePace(wheeled < 0 ? 1 : -1)
  wheeled = 0
}

// ---- coming and going ----

/** The short card of keys goes by itself, ms after the walk has begun. */
const CARD_MS = 7000
let hiding: ReturnType<typeof setTimeout> | undefined
watch(walking, () => { hiding ??= setTimeout(closeShortCard, CARD_MS) })

const observer = new ResizeObserver(measure)
/** Ends everything that listens to the page. */
const gone = new AbortController()
onMounted(() => {
  // What the editor had to say lies over the picture; only what went wrong stays for its time
  for (const { id, tone } of [...ui.messages]) if (tone !== 'bad') ui.dismiss(id)
  measure()
  observer.observe(view.value!)
  const { signal } = gone
  addEventListener('keydown', onKey, { signal })
  addEventListener('keyup', onKeyUp, { signal })
  addEventListener('blur', () => { walk.value?.hands.letGo() }, { signal })
  document.addEventListener('pointerlockchange', onLock, { signal })
  // The graphics driver was reset, or the computer has slept: in a pause nothing else would draw the picture again
  canvas.value!.addEventListener('webglcontextrestored', () => { walk.value?.redraw() }, { signal })
  open(canvas.value!, picture.value)
})
onBeforeUnmount(() => {
  clearTimeout(hiding)
  clearTimeout(stilling)
  observer.disconnect()
  gone.abort()
  document.exitPointerLock()
})
</script>

<template>
  <div class="walk" data-theme="dark">
    <div v-if="framed" class="walk__window" />
    <div ref="view" class="walk__view">
      <div class="walk__picture" :style="{ width: `${picture.width}px`, height: `${picture.height}px` }">
        <canvas
          ref="canvas" aria-label="What the animal sees" class="walk__canvas" :class="{ 'is-waiting': !walking, 'is-still': still }"
          @pointerdown="down" @pointermove="move" @lostpointercapture="up" @wheel.passive="wheel"
          @contextmenu.prevent
        />
        <ZoneNames v-if="state.zones && walking" :width="picture.width" :height="picture.height" />
      </div>
      <WalkState v-if="!walking" />
      <div class="walk__foot">
        <WalkKeys v-if="state.keys && walking" />
        <WalkNotice />
      </div>
    </div>
    <WalkStrip />
    <TrialRunDialog v-if="state.trials && walking" />
  </div>
</template>

<style scoped>
.walk { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--page); color: var(--ink-2); }
/* The ground of the window's own buttons, which are drawn over the picture */
.walk__window {
  position: absolute; z-index: 1; top: 0; right: 0; width: var(--window-buttons); height: calc(var(--bar) - 1px);
  border-bottom-left-radius: var(--radius-l); background: rgb(19 18 17 / 0.72);
}
.walk__view { position: relative; flex: 1; min-height: 0; display: grid; place-items: center; overflow: hidden; }
.walk__foot {
  position: absolute; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; align-items: flex-start;
  pointer-events: none;
}
.walk__foot > * { pointer-events: auto; }
.walk__picture { position: relative; overflow: hidden; }
.walk__canvas { display: block; width: 100%; height: 100%; outline: none; touch-action: none; }
.walk__canvas.is-still { cursor: none; }
.walk__canvas.is-waiting { cursor: progress; }
</style>
