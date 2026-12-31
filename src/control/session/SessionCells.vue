<script setup lang="ts">
// The four cells of a session (cells.ts) beside its picture: in words while it starts, else as figures.
import { vWhole } from '../../ui/whole.ts'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import FilePath from '../parts/FilePath.vue'
import type { CellWords } from './cells.ts'

defineProps<{
  cells: readonly CellWords[]
  isInWords?: boolean
  /** As parts/Cells.vue has them */
  old?: boolean
  held?: boolean
}>()
</script>

<template>
  <Cells :kind="isInWords ? 'words' : 'far'" :old="old" :held="held">
    <Cell
      v-for="{ key, label, value, aside, isAsideWarned, more, first, isFirstWarned, tone, sign, clock, share } in cells" :key="key" :label="label" :value="value" :aside="aside" :is-aside-warned="isAsideWarned"
      :tone="tone" :sign="sign" :clock="clock" :share="share" :data-key="`cell ${key}`"
    >
      <template v-if="isInWords && value !== null" #value><span v-whole class="clip">{{ value }}</span></template>
      <b v-if="first" :class="{ 'is-warned': isFirstWarned }">{{ first }}</b>{{ first && more ? ', ' : '' }}<FilePath v-if="key === 'Data'" :path="more ?? ''" /><template v-else>{{ more }}</template>
    </Cell>
  </Cells>
</template>
