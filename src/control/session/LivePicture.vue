<script setup lang="ts">
// What the animal sees, drawn a second time from its place in the maze (src/console/liveView.ts), in the shape of the page of the stimulus,
// with a word over it when it is not that.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { KEYS } from '../../console/keys.ts'
import { createLiveView } from '../../console/liveView.ts'
import type { LiveState, LiveView } from '../../console/liveView.ts'
import { toggleModule } from '../../console/modules.ts'
import IconButton from '../../ui/parts/IconButton.vue'
import { vTip } from '../../ui/tip.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Picture from '../parts/Picture.vue'
import PressButton from '../parts/PressButton.vue'
import { useMaze } from './maze.ts'
import { hiddenBy, overOf } from './over.ts'
import { placeOf } from './place.ts'
import { usePlans } from './plans.ts'
import { designOf } from './shown.ts'

const props = defineProps<{
  /** The session starts: it is built, and draws the start of the maze, while something else is seen in its place */
  isBehind?: boolean
}>()
const { session, store, alarms, now, view, isRunning, isRehearsal } = useControl(), { whole: scene } = useMaze(), { startIn } = usePlans()
const place = ref<HTMLElement | null>(null), seen = shallowRef<LiveState | null>(null)
const aspect = computed(() => {
  const { width = 16, height = 9 } = scene.value?.size ?? {}
  return width > 0 && height > 0 ? width / height : 16 / 9
})
let live: LiveView | null = null

function close(): void {
  live?.close()
  live = null
  seen.value = null
}
function open(): void {
  close()
  if (!scene.value || !place.value) return
  const { config } = scene.value, design = designOf(scene.value), how = { aspect: aspect.value, onChange: (state: LiveState) => { seen.value = state } }
  live = config ? createLiveView(place.value, { maze: config, ...how }) : createLiveView(place.value, { design: design!, eyeHeight: design!.eyeHeight, ...how })
  // At once, and not when the animal has moved
  const { world } = session.value!.status, [, x, z, y, heading, trial] = placeOf(session.value!, startIn())
  live.addPositions([[Date.now() - 1000, x, z, y, heading, trial]], world)
  live.setStatus(session.value!.status)
}
onMounted(open)
watch(scene, open)
watch(() => session.value?.status, (status) => { if (status) live?.setStatus(status) })
const stop = store.onPositions((rows, world) => live?.addPositions(rows, world))
/** How the animal goes from world to world; the store tells of it before the first position there */
let toldOf = store.events[0]
watch(() => store.events, (events) => {
  const at = toldOf ? events.indexOf(toldOf) : -1, switches = events.slice(0, at < 0 ? events.length : at).filter(({ kind }) => kind === 'world_switch')
  toldOf = events[0]
  if (switches.length) live?.addEvents(switches)
}, { flush: 'sync' })
onBeforeUnmount(() => {
  stop()
  close()
})

/** Behind another picture nothing is said over it: in the dark theme the words would shimmer through a black one */
const over = computed(() => props.isBehind ? null : overOf(session.value!, alarms.value, seen.value, now.value))
const hidden = computed(() => over.value?.state === 'old' ? '' : hiddenBy(alarms.value))
const isLoading = computed(() => seen.value?.words.startsWith('Loading') ?? false)
/** In v1, and not to be taken for an animal that sits: what an operator holds the page says large */
const isHeld = computed(() => !over.value && !session.value!.status.frozen && session.value!.status.heldBy?.includes('task') === true)
/** That it draws less often, or that an image of the maze is missing */
const more = computed(() => seen.value?.isLive ? seen.value.words : '')
/** Of a rehearsal the animal's own window comes to the front, with the keyboard: there the mouse turns it as in a game. This picture is behind it */
const leads = computed(() => isRunning.value && isRehearsal.value && !!window.electron?.showStimulus)
const goThere = () => { if (leads.value) void window.electron!.showStimulus() }
</script>

<template>
  <Picture :state="over?.state" :over="over" :class="{ 'is-behind': isBehind }" :aria-hidden="isBehind || undefined">
    <div ref="place" class="live" :class="{ 'is-way': leads }" :style="{ '--aspect': aspect }" :aria-busy="isLoading || undefined" @click="goThere" />
    <template v-if="over?.canGoOn" #more><PressButton label="Draw it all the same" kind="line" data-key="view-again" @press="live?.setOn(true)" /></template>
    <template #caption>
      <span v-if="hidden" v-whole class="clip is-warned">{{ hidden }}</span>
      <span v-else-if="more" v-whole class="clip is-warned">{{ more }}</span>
      <span v-else-if="isHeld" v-whole class="clip">The task holds the animal here: the ball does not move it</span>
      <button v-else-if="leads" type="button" class="link clip" data-key="to-the-animal" data-keeps-focus @click="goThere">Turn with the mouse in the animal’s own window</button>
      <span v-else v-tip="'It is small and has at most 20 pictures a second, so that the stimulus is not disturbed'" class="clip">Drawn again from the animal’s place, not a copy</span>
      <IconButton icon="eye-slash" label="Switch the animal’s view off" :keys="KEYS.view" :size="22" :icon-size="14" data-key="view off" @click="view.modules = toggleModule(view.modules, 'view')" />
    </template>
  </Picture>
</template>

<style scoped>
.live { display: grid; place-items: center; width: 100%; height: 100%; container-type: size; }
/* The way to the window of the animal */
.live.is-way { cursor: pointer; }
/* All of it is seen, whatever the shape of the screen */
.live :deep(.live-view) { width: min(100cqw, 100cqh * var(--aspect)); }
/* The words over the picture, and how far it falls back, are those of the page */
.live :deep(.live-view__words) { display: none !important; }
.live :deep(canvas) { opacity: 1 !important; }
/* So faint that nobody sees it, but drawn: what is wholly transparent is left out */
.is-behind { position: absolute; inset: 0; opacity: 0.01; pointer-events: none; }
</style>
