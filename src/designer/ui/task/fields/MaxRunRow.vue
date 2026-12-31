<script setup lang="ts">
// How often one value can come in a row at most, where each comes equally often: as often as it happens, or a number.
import { computed } from 'vue'
import { leastRun } from '../../../../experiment/ranges.ts'
import type { Scalar } from '../../../../experiment/types.ts'
import type { FieldListeners } from '../../edit.ts'
import IconButton from '../../../../ui/parts/IconButton.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import Row from '../../../../ui/parts/Row.vue'

const props = defineProps<{ values: readonly Scalar[], maxRun: number | undefined, field: FieldListeners<number> }>()
defineEmits<{ change: [maxRun: number | undefined] }>()
/** What many labs allow. */
const USUAL = 3
const least = computed(() => leastRun(props.values))
</script>

<template>
  <!-- One value alone comes in every trial -->
  <Row
    v-if="maxRun !== undefined || least < Infinity" label="At most in a row"
    tip="So many trials one after another can have the same value, also from one block to the next"
  >
    <template v-if="maxRun !== undefined">
      <NumberInput :value="maxRun" label="At most in a row" :min="least" whole v-on="field" />
      <IconButton icon="x" label="No limit" :size="20" :icon-size="11" @click="$emit('change', undefined)" />
    </template>
    <button v-else type="button" class="link is-value" @click="$emit('change', Math.max(USUAL, least))">Set a number</button>
  </Row>
</template>
