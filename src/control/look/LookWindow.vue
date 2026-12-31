<script setup lang="ts">
// The window of Look (address /look): a look round a maze or a world of an experiment of v1, as the experiment draws it, from outside or from the start
// (src/console/look.ts). The strip below it is that of the walk in the scene designer. The control window says what is looked at (openLook.ts), also
// when it is something else later. Its X and Escape close this window alone.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import { createLook } from '../../console/look.ts'
import type { From, Look } from '../../console/look.ts'
import { floorOf } from '../../console/mazes.ts'
import type { LookedAt } from '../../electron.d.ts'
import '../../ui/base.css'
import { isPanelOpen } from '../../ui/focus.ts'
import Picker from '../../ui/parts/Picker.vue'
import Words from '../../ui/parts/Words.vue'
import { vWhole } from '../../ui/whole.ts'
import { floorInWords } from '../rest/list.ts'
import { followTheme } from '../shell/theme.ts'
import '../window.css'

const what = shallowRef<LookedAt | null>(null), from = ref<From>('outside'), world = ref('')
const size = computed(() => what.value?.maze ? floorInWords({ floor: floorOf(what.value.maze) }) : ''), worlds = computed(() => (what.value?.design ? what.value.worlds : []).map(value => ({ value, label: value })))
const FROM = [{ value: 'outside', label: 'From outside' }, { value: 'start', label: 'At the start' }] as const
const HOW = {
  outside: 'Drag or arrow keys turn it, wheel or + and \u2212 come nearer, Shift and arrows move it. Escape closes the window',
  start: 'Drag to look about, or arrow keys: left and right turn, up and down walk. Escape closes the window'
}

const place = ref<HTMLElement | null>(null), isLoading = ref(true)
let look: Look | null = null
function show(next: LookedAt | null): void {
  look?.close()
  look = null
  what.value = next
  from.value = 'outside'
  if (!next) return
  const { aspect } = next, how = { aspect, onChange: ({ words }: { words: string }) => { isLoading.value = words.startsWith('Loading') } }
  world.value = next.design ? next.world : ''
  look = createLook(place.value!, next.design ? { design: next.design, world: next.world, eyeHeight: next.eyeHeight, ...how } : { maze: next.maze, ...how })
}
function goTo(next: From, there: string): void {
  from.value = next
  world.value = there
  look?.begin(next, there || undefined)
}

const listeners = new AbortController(), { signal } = listeners
let end = () => {}
onMounted(() => { end = window.electron?.onLook?.(show) ?? end })
// Held down it closes the list of the worlds, and not the window behind that, too
window.addEventListener('keydown', ({ key, repeat, defaultPrevented }) => { if (key === 'Escape' && !repeat && !defaultPrevented && !isPanelOpen()) window.electron?.closeLook?.() }, { signal })
followTheme(signal)
watchEffect(() => { document.title = [what.value?.name, worlds.value.length > 1 && world.value, 'Look'].filter(Boolean).join(' - ') })
onBeforeUnmount(() => {
  listeners.abort()
  end()
  look?.close()
})
</script>

<template>
  <main class="notebook control look" :aria-label="what ? `${what.name}, as the experiment draws it` : 'Look'">
    <div ref="place" class="look__view" data-key="view" :aria-busy="(what && isLoading) || undefined" />
    <!-- A press here leaves the arrow keys to the picture -->
    <footer v-if="what" class="look__foot" @mousedown.prevent>
      <h1 v-whole class="look__name clip" data-key="name">{{ what.name }}</h1><span v-if="size" class="look__size">{{ size }}</span>
      <Picker v-if="worlds.length > 1" :value="world" :options="worlds" label="World" align="left" data-key="world" @change="goTo(from, $event)" />
      <Words :value="from" :options="FROM" label="Seen from" @change="goTo($event, world)" />
      <span v-whole class="look__how clip">{{ HOW[from] }}</span>
    </footer>
  </main>
</template>

<style scoped>
.look { min-width: 0; }
.look__view { flex: 1; min-height: 0; overflow: hidden; background: var(--dark-screen); }
.look__view :deep(.look__words) { font: var(--regular) var(--text-body)/20px var(--sans); }
.look__foot { display: flex; align-items: center; gap: 16px; flex: none; height: 52px; padding: 0 var(--edge); border-top: 1px solid var(--rule); }
.look__name { flex: 0 1 auto; min-width: 96px; font: 400 var(--text-dialog)/32px var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.look__foot :is(.look__size, .words) { flex: none; white-space: nowrap; }
.look__foot :deep(.picker) { flex: none; max-width: 220px; }
.look__size { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
.look__how { flex: 1 9 0; min-width: 0; font-size: var(--text-label); color: var(--ink-3); }
</style>
