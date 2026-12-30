<script setup lang="ts">
// The data sheet of a group: where it is as a whole, how large it is, and what is in it.
import { computed, ref } from 'vue'
import { describe } from '../../app/describe.ts'
import { sizeIn } from '../../core/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import SurfaceFields from '../look/SurfaceFields.vue'
import Entry from '../../../ui/parts/Entry.vue'
import Figure from '../../../ui/parts/Figure.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import CollisionRow from './CollisionRow.vue'
import Drawing from './Drawing.vue'
import { planOf } from './drawing.ts'
import { footprintsAmong } from './footprints.ts'
import MeasureRow from './MeasureRow.vue'
import NotesField from './NotesField.vue'
import PlaceRow from './PlaceRow.vue'
import Remarks from './Remarks.vue'
import { useSheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import { spanOf } from './things.ts'
import TurnRows from './TurnRows.vue'

/** So many at first; the rest on demand. */
const FEW = 12
const props = defineProps<{ target: Ref, width: number }>()
const sheet = useSheet(() => [props.target])
const { ui, things, unit, frame, remarks, shapes } = sheet
const group = computed(() => things.value[0])
const children = computed(() => group.value?.node?.type === 'group' ? group.value.node.children : [])
const all = ref(false)
const shown = computed(() => children.value.slice(0, all.value ? undefined : FEW)
  .flatMap(child => describe(ui.scope.value, `object:${child.id}`) ?? []))
const span = computed(() => spanOf(things.value))
const drawing = computed(() => {
  const world = ui.scene.value.ir?.world
  return world ? planOf(footprintsAmong(world, [props.target]), props.width, unit.value) : null
})
const hover = (id: string | null) => ui.viewport.value?.setHover(id === null ? null : `object:${id}`)
const choose = (id: string) => ui.model.doc.select([`object:${id}`])
</script>

<template>
  <template v-if="group">
    <SheetHead :refs="[target]" kind="Group" :groups="group.groups.map(g => g.id)" />
    <Remarks :remarks="remarks" />
    <Drawing v-if="drawing" :drawing="drawing" class="sheet__drawing" />
    <Section title="Geometry" :aside="frame">
      <Row label="Spans" tip="The box around everything in it: across, up, deep">
        <Figure :value="span ? sizeIn(unit, ...span) : 'nothing'" :unit="span ? unit : ''" />
      </Row>
      <PlaceRow :sheet="sheet" />
      <MeasureRow v-if="span" :sheet="sheet" measure="base" label="Base" />
      <TurnRows :sheet="sheet" />
      <CollisionRow v-if="shapes.length" :sheet="sheet" />
    </Section>
    <Section title="In it" :aside="String(children.length)">
      <p v-if="!children.length" class="none">Nothing yet. Drag objects into it in the list.</p>
      <Entry
        v-for="child in shown" :key="child.name" :name="child.name" :icon="child.icon" :figure="child.figure"
        role="button" tabindex="0" class="child"
        @click="choose(child.name)" @keydown.enter="choose(child.name)" @pointerenter="hover(child.name)" @pointerleave="hover(null)"
      />
      <button v-if="shown.length < children.length" type="button" class="link more" @click="all = true">
        {{ children.length - shown.length }} more
      </button>
    </Section>
    <SurfaceFields v-if="shapes.length" :refs="shapes" />
    <NotesField :sheet="sheet" />
  </template>
</template>

<style scoped>
.none { padding: 8px 0; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.more { padding: 6px 0; font-size: var(--text-label); }
.child { --gutter: 6px; margin: 0 -6px; border-radius: var(--radius-s); }
</style>
