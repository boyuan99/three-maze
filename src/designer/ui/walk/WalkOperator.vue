<script setup lang="ts">
// What the experiment offers the operator of a session, to be tried while walking: a number for each of its
// settings, and its buttons, in a panel over the strip.
import { computed, ref } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { stepOf } from '../../task/settings.ts'
import type { Offers } from '../../walk/reading.ts'
import Button from '../../../ui/parts/Button.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Popover from '../../../ui/parts/Popover.vue'
import Row from '../../../ui/parts/Row.vue'
import { vWhole } from '../../../ui/whole.ts'
import { useWalk } from './useWalk.ts'

defineProps<{ offers: Offers }>()
const { reading, perform } = useWalk()
const opener = ref<InstanceType<typeof IconButton> | null>(null)
const open = ref(false)
/** Nothing can be done any more; the line under the picture says so. */
const isOver = computed(() => reading.value!.ended !== null)

/** A number that is being dragged: the task gets it when the mouse lets go. */
const held = ref<{ id: Id, value: number } | null>(null)
const valueOf = (id: Id) => (held.value?.id === id ? held.value.value : Number(reading.value!.waits[id] ?? reading.value!.variables[id]))
const set = (id: Id, value: number) => perform({ set: { [id]: value } })
const field = (id: Id) => ({
  change: (value: number) => set(id, value),
  move: (value: number) => { held.value = { id, value } },
  async end() {
    if (held.value) await set(id, held.value.value)
    held.value = null
  },
  cancel: () => { held.value = null },
})
</script>

<template>
  <IconButton
    ref="opener" icon="sliders-horizontal" label="For the operator" tip-side="top" aria-haspopup="dialog" :aria-expanded="open"
    class="opener" :class="{ 'is-open': open }" @click="open = !open"
  />
  <Popover v-if="open" :anchor="opener!.$el" side="top" label="For the operator" @close="open = false">
    <div class="offers">
      <p class="offers__title">What the operator can do in a session</p>
      <template v-for="{ id, label, unit, min, max } in offers.settings" :key="id">
        <Row>
          <template #label><span v-whole class="offers__label clip">{{ label }}</span></template>
          <NumberInput
            :value="valueOf(id)" :label="label" :unit="unit" :min="min" :max="max" :disabled="isOver"
            :step="stepOf({ label, min, max }, valueOf(id))" v-on="field(id)"
          />
        </Row>
        <p v-if="reading!.waits[id] !== undefined" class="offers__waits">From the next trial on, now {{ reading!.variables[id] }} {{ unit }}</p>
      </template>
      <div v-if="offers.buttons.length" class="offers__buttons">
        <Button v-for="{ id, label } in offers.buttons" :key="id" kind="line" :disabled="isOver" @click="perform({ press: id })">
          <span v-whole class="clip">{{ label }}</span>
        </Button>
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.opener.is-open { background: var(--wash); color: var(--ink); }
.offers { width: 312px; padding: 4px 8px 8px; }
.offers__title { font-size: var(--text-label); line-height: 24px; color: var(--ink-3); }
.offers :deep(.row__label) { flex: 1; width: auto; min-width: 0; color: var(--ink-2); }
.offers :deep(.row__value) { flex: none; }
.offers__label { display: block; }
.offers__waits { font-size: var(--text-label); line-height: 20px; text-align: right; color: var(--ink-3); }
.offers__buttons { display: grid; gap: 6px; margin-top: 10px; }
.offers__buttons :deep(.button) { min-width: 0; }
</style>
