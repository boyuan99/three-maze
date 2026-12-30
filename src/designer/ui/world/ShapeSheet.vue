<script setup lang="ts">
// The frame of the data sheets of all shapes: the head, what the checks say, the drawing with the material
// on it, collisions, the surface, the notes. A sheet gives its drawing and, in the slot, the rows that say
// how large the shape is and where it stands.
import { computed } from 'vue'
import { capital } from '../../../experiment/words.ts'
import SurfaceFields from '../look/SurfaceFields.vue'
import Section from '../../../ui/parts/Section.vue'
import CollisionRow from './CollisionRow.vue'
import Drawing from './Drawing.vue'
import type { Drawing as Drawn } from './drawing.ts'
import NotesField from './NotesField.vue'
import Remarks from './Remarks.vue'
import type { Sheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'

const props = defineProps<{ sheet: Sheet, drawing: Drawn }>()
const { refs, things, frame, remarks } = props.sheet
const shape = computed(() => things.value[0])
const material = computed(() => {
  const node = shape.value?.node
  return node && node.type !== 'group' ? node.material : null
})
</script>

<template>
  <template v-if="shape">
    <SheetHead :refs="refs" :kind="capital(shape.kind)" :groups="shape.groups.map(g => g.id)" />
    <Remarks :remarks="remarks" />
    <Drawing :drawing="drawing" :material="material" class="sheet__drawing" />
    <Section title="Geometry" :aside="frame">
      <slot />
      <CollisionRow :sheet="sheet" />
    </Section>
    <SurfaceFields :refs="refs" />
    <NotesField :sheet="sheet" />
  </template>
</template>
