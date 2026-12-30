<script setup lang="ts">
// A look round a maze or a world of an experiment of v1 over the whole page (view.look), as the experiment draws it, from outside or from the start
// (src/console/look.ts). The strip below it is that of the walk in the scene designer. It ends when a session begins: nothing else draws then.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Look } from '../../console/look.ts'
import Picker from '../../ui/parts/Picker.vue'
import Words from '../../ui/parts/Words.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import { useKeys } from '../keyboard.ts'
import PressButton from '../parts/PressButton.vue'
import { floorInWords } from './list.ts'

const { view, isOn, rest, screens, focus } = useControl()
const what = view.look!, from = computed(() => view.look?.from ?? 'outside')
/** Its floor is measured a moment after the list was read */
const maze = computed(() => 'maze' in what ? rest.mazeBy(what.maze) : null)
/** As it was when the look began, also if the scene designer saves it meanwhile */
const design = 'entry' in what ? rest.drawingOf(what.entry) : null, name = design ? rest.entryBy(design.id)!.name : ''
const world = computed(() => view.look && 'world' in view.look ? view.look.world : ''), worlds = design ? rest.entryBy(design.id)!.design!.worlds.map(value => ({ value, label: value })) : []
const FROM = [{ value: 'outside', label: 'From outside' }, { value: 'start', label: 'At the start' }] as const
const HOW = {
  outside: 'Drag or the arrow keys turn it, the wheel or + and \u2212 come nearer, Shift and the arrows move it',
  start: 'Drag to look about, or the arrow keys: left and right turn, up and down walk'
}

const place = ref<HTMLElement | null>(null), look = shallowRef<Look | null>(null), isLoading = ref(true)
let isGone = false
onMounted(async () => {
  const config = maze.value?.config, { eyeHeight } = rest.rig.now.value?.picture ?? {}
  if (!config && !design) return close()
  // three.js and the physics come only now. The picture at the start has the shape of the screen on which the animal sees it
  const { createLook } = await import('../../console/look.ts'), { width, height } = screens.chosen.value?.bounds ?? { width: 16, height: 9 }
  if (isGone) return
  look.value = createLook(place.value!, {
    ...design ? { design, world: world.value, ...eyeHeight && { eyeHeight } } : { maze: config! }, aspect: width / height, from: from.value, onChange: ({ words }) => { isLoading.value = words.startsWith('Loading') }
  })
})
watch([from, world], ([now, world]) => { if (view.look) look.value?.begin(now, world || undefined) })
onBeforeUnmount(() => {
  isGone = true
  look.value?.close()
})
function close(): void {
  view.look = null
  void focus('look')
}
watch(isOn, (is) => { if (is) view.look = null })
useKeys({ escape: () => { close(); return true } })
</script>

<template>
  <main class="look" data-theme="dark" :aria-label="`${maze?.name ?? name}, as the experiment draws it`">
    <div ref="place" class="look__view" data-key="look" :aria-busy="isLoading || undefined" />
    <footer class="look__foot">
      <h1 class="look__name" data-key="name" tabindex="-1">{{ maze?.name ?? name }}</h1><span v-if="maze" class="look__size">{{ floorInWords(maze) }}</span>
      <Picker v-if="worlds.length > 1" :value="world" :options="worlds" label="World" align="left" data-key="look world" @change="Object.assign(view.look!, { world: $event })" />
      <Words :value="from" :options="FROM" label="Seen from" @change="view.look!.from = $event" />
      <span v-whole class="look__how clip">{{ HOW[from] }}</span><span class="push" />
      <PressButton label="Back to the list" keys="Escape" data-key="close-look" @press="close" />
    </footer>
  </main>
</template>

<style scoped>
.look { display: flex; flex-direction: column; flex: 1; min-height: 0; background: var(--dark-screen); color: var(--ink-2); }
.look__view { flex: 1; min-height: 0; overflow: hidden; }
.look__view :deep(.look__words) { font: var(--regular) var(--text-body)/20px var(--sans); }
.look__foot { display: flex; align-items: center; gap: 16px; flex: none; height: 52px; padding: 0 calc(var(--edge) - 8px) 0 var(--edge); background: var(--page); }
.look__name { font: 400 var(--text-dialog)/32px var(--serif); letter-spacing: -0.01em; color: var(--ink); }
.look__name:focus-visible { outline: none; }
.look :is(.look__name, .look__size, .words) { flex: none; white-space: nowrap; }
.look__foot :deep(.picker) { flex: none; max-width: 220px; }
.look__size { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
.look__how { font-size: var(--text-label); color: var(--ink-3); }
</style>
