<script setup lang="ts">
// The screens as they stand on the desk; a press chooses the one for the stimulus. One stop for the Tab key: the arrow keys go along them.
import { computed, nextTick, ref } from 'vue'
import { size } from '../../console/words.ts'
import type { Screen } from '../../electron.d.ts'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import { rateOf } from './cells.ts'

const { screens } = useControl(), buttons = ref<HTMLButtonElement[]>([])
const all = computed(() => [...screens.all.value].sort(({ bounds: a }, { bounds: b }) => a.x - b.x || a.y - b.y)), isOn = ({ id }: Screen) => id === screens.chosen.value?.id
const inWords = (one: Screen) => `Screen ${screens.numberOf(one)}, ${screens.whereIs(one)}: ${[one.name, size([one.pixels.width, one.pixels.height]), rateOf(one)].filter(Boolean).join(', ')}`

async function go(event: KeyboardEvent, at: number): Promise<void> {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key], next = by && Math.max(0, Math.min(at + by, all.value.length - 1))
  if (next === undefined) return
  event.preventDefault()
  event.stopPropagation()
  await screens.choose(all.value[next]!.id)
  await nextTick()
  buttons.value[next]?.focus()
}
</script>

<template>
  <span v-if="all.length > 1" class="screens" role="radiogroup" aria-label="Screen for the stimulus">
    <button
      v-for="(one, at) in all" :key="one.id" ref="buttons" v-tip="inWords(one)" type="button" role="radio" class="screen" :class="{ 'is-on': isOn(one) }" :aria-checked="isOn(one)" :tabindex="isOn(one) ? 0 : -1"
      :aria-label="`Screen ${screens.numberOf(one)}`" :data-key="`screen ${screens.numberOf(one)}`" data-keeps-focus @click="screens.choose(one.id)" @keydown="go($event, at)"
    >
      {{ screens.numberOf(one) }}
    </button>
  </span>
</template>

<style scoped>
.screens { display: flex; gap: 4px; margin-left: auto; }
.screen { display: grid; place-items: center; width: 44px; height: 25px; border: 1px solid var(--rule-firm); border-radius: 2px; font: var(--regular) var(--text-note)/1 var(--mono); letter-spacing: 0; color: var(--ink-3); }
.screen:hover { background: var(--wash); color: var(--ink); }
.screen.is-on { border: 2px solid var(--blue); background: var(--blue-wash); color: var(--blue); font-weight: var(--medium); }
</style>
