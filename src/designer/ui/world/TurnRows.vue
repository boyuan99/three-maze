<script setup lang="ts">
// How a shape is turned: one angle while it stands upright, three when it leans. Few things in a maze
// lean, so tilting one is in the menu of its sheet (sheetMenu() in ./menus.ts).
import { computed } from 'vue'
import type { Vec3 } from '../../../experiment/types.ts'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import MeasureRow from './MeasureRow.vue'
import type { Sheet } from './sheet.ts'
import { isTilted, rotationOf, writeRotation } from './things.ts'

const props = defineProps<{ sheet: Sheet }>()
const { things, locked, refs, edit, named } = props.sheet
const thing = computed(() => things.value[0]!)
const turns = computed<Vec3>(() => rotationOf(thing.value.node))
const AXES = [{ axis: 0, name: 'x' }, { axis: 1, name: 'y' }, { axis: 2, name: 'z' }] as const
const field = (axis: 0 | 1 | 2) =>
  edit.field<number>(`Turn ${named.value}`, (draft, value) => writeRotation(draft, refs.value[0]!, axis, value))
const upright = () => edit.apply(`Stand ${named.value} upright`, (draft) => {
  writeRotation(draft, refs.value[0]!, 0, 0)
  writeRotation(draft, refs.value[0]!, 2, 0)
})
</script>

<template>
  <template v-if="isTilted(thing)">
    <Row
      v-for="{ axis, name } in AXES" :key="axis" :label="axis === 0 ? 'Turned about' : ''"
      :tip="axis === 0 ? 'Turns about its own axes, one after the other: x, y, z' : undefined" :open="axis < 2"
    >
      <button v-if="axis === 1 && !locked" type="button" class="link upright" @click="upright">Stand it upright</button>
      <NumberInput :value="turns[axis]" :axis="name" :label="`Turned about ${name}`" unit="°" :disabled="locked" v-on="field(axis)" />
    </Row>
  </template>
  <MeasureRow v-else :sheet="sheet" measure="turned" label="Turned" />
</template>

<style scoped>
.upright { margin-right: auto; font-size: var(--text-label); white-space: nowrap; }
</style>
