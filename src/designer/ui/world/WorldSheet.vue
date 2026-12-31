<script setup lang="ts">
// The data sheet on the right of the World workspace: of the thing that is selected, of several, or
// of the world itself when nothing is. Each kind of thing has a sheet of its own; they share their
// parts (./sheet.ts, MeasureRow.vue and the others) and what is styled here.
import { computed, nextTick, ref, watch } from 'vue'
import type { Component } from 'vue'
import { isPlaced, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import MaterialSheet from '../look/MaterialSheet.vue'
import TextureSheet from '../look/TextureSheet.vue'
import { useSize } from '../size.ts'
import BoxSheet from './BoxSheet.vue'
import GroupSheet from './GroupSheet.vue'
import LightSheet from './LightSheet.vue'
import PanelSheet from './PanelSheet.vue'
import RoundSheet from './RoundSheet.vue'
import SeveralSheet from './SeveralSheet.vue'
import SpawnSheet from './SpawnSheet.vue'
import { thingOf } from './things.ts'
import type { ThingKind } from './things.ts'
import WallSheet from './WallSheet.vue'
import WorldItself from './WorldItself.vue'
import ZoneSheet from './ZoneSheet.vue'

const SHEETS: Record<ThingKind, Component> = {
  wall: WallSheet, floor: BoxSheet, box: BoxSheet, cylinder: RoundSheet, ball: RoundSheet, panel: PanelSheet, group: GroupSheet,
  zone: ZoneSheet, spawn: SpawnSheet, light: LightSheet,
}
const ui = useDesigner()
const page = ref<HTMLElement | null>(null)
const size = useSize(page)
/** Pixels, for what is drawn on a sheet; until the page is there, those of the usual sheet. */
const width = computed(() => Math.max(200, size.value.width || 272))

interface Shown {
  sheet: Component
  props: Record<string, unknown>
  /** Whose sheet it is: with another one everything in it begins anew. */
  key: string
}
const shown = computed((): Shown => {
  // States are chosen in the Task workspace; here they are nothing
  const refs = ui.selection.value.filter(target => !target.startsWith('state:') && !target.startsWith('world:'))
  const placed = refs.filter(isPlaced)
  if (placed.length > 1) return { sheet: SeveralSheet, props: { targets: placed, width: width.value }, key: `several ${placed.join(' ')}` }
  const [only] = (placed.length ? placed : refs) as Ref[]
  if (only) {
    const { kind, id } = parseRef(only)
    if (kind === 'material') return { sheet: MaterialSheet, props: { id }, key: only }
    if (kind === 'texture') return { sheet: TextureSheet, props: { id }, key: only }
    const thing = thingOf(ui.scope.value, only)
    if (thing) return { sheet: SHEETS[thing.kind], props: { target: only, width: width.value }, key: only }
  }
  return { sheet: WorldItself, props: { width: width.value }, key: `world ${ui.worldId.value}` }
})
// Another thing's sheet begins at its top; one more of several things does not move the page
watch(() => shown.value.sheet === SeveralSheet ? 'several' : shown.value.key, () => {
  void nextTick(() => page.value?.closest('.scroll')?.scrollTo({ top: 0 }))
})
</script>

<template>
  <div ref="page" class="sheet">
    <!-- A sheet belongs to its thing: what is being typed in one must never end up in the next -->
    <component :is="shown.sheet" v-bind="shown.props" :key="shown.key" />
  </div>
</template>

<style scoped>
.sheet { min-width: 0; }
/* As high as the highest of them (drawing.ts): a number stays where it is while it changes the drawing over it */
.sheet :deep(.sheet__drawing) { min-height: 148px; margin: 12px 0 0; }
</style>
