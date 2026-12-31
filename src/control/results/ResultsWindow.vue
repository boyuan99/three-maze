<script setup lang="ts">
// The window of the results (address /results): those of one session or rehearsal that is over, and nothing else. The control window says which (openResults.ts), also
// when it is another one later, and what somebody says of it there meanwhile. This page has no link to the backend. What is written here goes into the record by way
// of the control window. Its X and Escape close this window alone.
import { computed, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watchEffect } from 'vue'
import { pastOf } from '../../console/past.ts'
import { unpack } from '../../console/results.ts'
import type { Told } from '../../console/results.ts'
import type { SeenSession } from '../../console/watch.ts'
import { dayWords, timeOf } from '../../console/words.ts'
import type { ShownScene } from '../../electron.d.ts'
import '../../ui/base.css'
import { isPanelOpen } from '../../ui/focus.ts'
import { createMessage } from '../message.ts'
import Message from '../parts/Message.vue'
import { withMark } from '../rest/list.ts'
import { SHOWN } from '../session/shown.ts'
import type { Shown } from '../session/shown.ts'
import { followTheme } from '../shell/theme.ts'
import '../window.css'
import type { Results } from './given.ts'
import ResultsPage from './ResultsPage.vue'

const given = shallowRef<Results | null>(null), told = shallowRef<Told>({ record: null, waterShutAt: null })
/** What the control window has seen of it, and its maze or its worlds: the same objects as long as it is the same session */
const seen = shallowRef<SeenSession | null>(null), scene = shallowRef<ShownScene | null>(null)
const session = computed(() => seen.value ?? (told.value.record && pastOf(withMark(told.value.record))))

const view = reactive<Shown['view']>({ picked: null, pickedAt: 0, pointed: null, eventsAs: 'short', outcomesBy: 'block', picture: 'view', closing: null })
const now = ref(Date.now()), readSize = () => ({ width: window.innerWidth, height: window.innerHeight }), size = shallowRef(readSize()), { message, tell } = createMessage()
provide(SHOWN, { session, scene, view, now, size, tell, isRunning: ref(false), trackChanges: () => 0 })

function take(what: { given?: string, told: Told }): void {
  if (what.given !== undefined) {
    const before = session.value?.status.sessionId, next = JSON.parse(what.given) as Results
    given.value = next
    seen.value = next.seen && unpack(next.seen)
    scene.value = next.scene === null ? null : JSON.parse(next.scene) as ShownScene
    if ((next.seen?.status ?? what.told.record)?.sessionId !== before) Object.assign(view, { picked: null, pointed: null })
  }
  told.value = what.told
  now.value = Date.now()
}

const listeners = new AbortController(), { signal } = listeners
let end = () => {}
onMounted(() => { end = window.electron?.onResults?.(take) ?? end })
window.addEventListener('resize', () => { size.value = readSize() }, { signal })
// Some parts measure their words: once more when the letters are there
void Promise.all(['400 13px Geist', '500 13px Geist', '400 13px "Geist Mono"'].map(font => document.fonts.load(font))).then(() => { size.value = readSize() })
// First it lets go of a trial that is picked. Held down it closes a list, and not the window behind that, too
window.addEventListener('keydown', ({ key, repeat, defaultPrevented }) => {
  if (key !== 'Escape' || repeat || defaultPrevented || isPanelOpen()) return
  if (view.picked !== null) view.picked = null
  else window.electron?.closeResults?.()
}, { signal })
// With the X a note that somebody is typing is kept, as when he goes elsewhere
window.addEventListener('beforeunload', () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() }, { signal })
followTheme(signal)

const animal = computed(() => (told.value.record ?? session.value?.status)?.animal ?? '')
watchEffect(() => {
  const { startedAt, rehearsal } = session.value?.status ?? {}
  if (startedAt === undefined) return
  const words = [rehearsal ? `Rehearsal of ${given.value!.name}` : given.value!.name, animal.value, `${dayWords(startedAt, now.value)} ${timeOf(startedAt, false)}`]
  document.title = `${words.filter(Boolean).join(', ')} - Results`
})
onBeforeUnmount(() => {
  listeners.abort()
  end()
})
</script>

<template>
  <div class="notebook control results">
    <ResultsPage v-if="given && session" :key="session.status.sessionId" :given="given" :told="told" :animal="animal" />
    <Message :text="message" />
  </div>
</template>

<style scoped>
/* It can be made smaller than the control window: nobody reads it from across the room */
.results { --far: clamp(46px, min(7.6vw, 16vh - 45px), 150px); min-width: 0; }
</style>
