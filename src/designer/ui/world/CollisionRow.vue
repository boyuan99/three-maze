<script setup lang="ts">
// Whether the animal bumps into the things or passes through them.
import { computed } from 'vue'
import { setOnNodes } from '../../core/commands.ts'
import { shapesOf } from '../../core/tree.ts'
import OnOff from '../../../ui/parts/OnOff.vue'
import Row from '../../../ui/parts/Row.vue'
import type { Sheet } from './sheet.ts'
import { common } from './things.ts'

const props = defineProps<{ sheet: Sheet }>()
const { edit, refs, things, locked, named } = props.sheet
/** null: some do and some do not; undefined: none of them has a volume. */
const collides = computed(() => {
  const solid = things.value.flatMap(({ node }) => node ? shapesOf(node) : []).filter(node => node.type !== 'plane')
  return solid.length ? common(solid.map(node => node.collider !== 'none')) : undefined
})
const set = (on: boolean) =>
  edit.apply(`Collisions of ${named.value}`, draft => setOnNodes(draft, refs.value, 'collider', on ? undefined : 'none'))
</script>

<template>
  <Row label="Collisions" tip="Off: the animal sees it and passes through it">
    <OnOff v-if="collides !== undefined" :value="collides" label="Collisions" :disabled="locked" @change="set" />
    <span v-else class="quiet never">never, a panel is flat</span>
  </Row>
</template>

<style scoped>
.never { padding-right: 5px; font-size: var(--text-label); }
</style>
