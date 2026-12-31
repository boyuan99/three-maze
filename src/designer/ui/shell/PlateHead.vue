<script setup lang="ts">
// Over the 3D view: from where one looks, in words what the view cube says in a drawing, and whether one
// sees the drawing or what the animal sees. Front and Back are one word, and so are Right and Left: it
// says which of the two one sees, and pressed again it goes to the other.
import { computed, nextTick } from 'vue'
import { capital } from '../../../experiment/words.ts'
import type { View } from '../../app/workbench.ts'
import { useDesigner } from '../context.ts'
import Words from '../../../ui/parts/Words.vue'

const { bench, command } = useDesigner()
type Side = 'front' | 'back' | 'right' | 'left'
/** The sides, each with the one across from it. */
const ACROSS: Readonly<Record<Side, Side>> = { front: 'back', back: 'front', right: 'left', left: 'right' }
const isSide = (view: View): view is Side => view in ACROSS
/** The word for a view, with the key of the one that a press gives. */
const wordFor = (value: View, text: string, gives = value) =>
  ({ value, label: capital(value), tip: { text, keys: command(`view-${gives}`).keys?.[0] } })
function wordForSide(side: Side) {
  const shown = bench.view === ACROSS[side] ? ACROSS[side] : side, across = ACROSS[shown], again = `Press again: from the ${across}`
  return shown === bench.view ? wordFor(shown, again, across) : wordFor(shown, `From the ${shown}. ${again}`)
}
const views = computed(() => [
  wordFor('perspective', 'Turn with the cube or the right button'), wordFor('top', 'From above'), wordForSide('front'), wordForSide('right'),
])
/** A press on the word that holds already; not the second half of a double-click, which means one press. */
async function again(event: MouseEvent): Promise<void> {
  if (event.detail > 1 || !isSide(bench.view) || !(event.target as HTMLElement).closest('.is-on')) return
  event.stopPropagation() // the word itself would take it back
  const group = event.currentTarget as HTMLElement, byKey = event.detail === 0
  bench.view = ACROSS[bench.view]
  // It is another button now, and the keyboard stays with it
  await nextTick()
  if (byKey) group.querySelector<HTMLElement>('.is-on')?.focus()
}
const LOOKS = [
  { value: 'studio', label: 'Studio', tip: 'A drawing to build with' }, { value: 'stimulus', label: 'Stimulus', tip: 'Exactly what the animal sees' },
] as const
</script>

<template>
  <div class="head">
    <Words class="head__group" :value="bench.view" :options="views" label="View" @change="view => { bench.view = view }" @click.capture="again" />
    <Words class="head__group" :value="bench.shading" :options="LOOKS" label="Look" @change="shading => { bench.shading = shading }" />
  </div>
</template>

<style scoped>
/* On one line with the first tool, and at the right edge with the view cube and the legend; two lines where the plate is narrow */
.head { position: absolute; left: 68px; right: 12px; top: 12px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; pointer-events: none; }
.head__group { flex: none; height: 28px; pointer-events: auto; background: var(--plate); border-radius: var(--radius-m); }
</style>
