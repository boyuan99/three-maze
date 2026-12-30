<script setup lang="ts">
// Before a material goes that something wears: what those things should wear instead. They are drawn
// plain white if nothing is chosen for them.
import { computed, ref } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { ref as refOf } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Swatch from '../parts/Swatch.vue'
import { named, replaceMaterial, wearersOf } from './surfaces.ts'

const { world, model, notify, bench } = useDesigner()
/** The material that goes. */
const id: Id = bench.dialog?.name === 'delete-material' ? bench.dialog.material : ''
const close = () => { bench.dialog = null }
const wearers = computed(() => wearersOf(world.value, id))
const one = computed(() => wearers.value.length === 1)
const lead = computed(() => `${named(wearers.value.map(w => w.id), 'things')} ${one.value ? 'wears' : 'wear'} it.`)
const by = ref<Id | null>(null)
const options = computed(() => [{ value: null as Id | null, label: 'None (plain white)' },
  ...Object.keys(world.value.materials ?? {}).filter(other => other !== id).map(other => ({ value: other as Id | null, label: other }))])
function remove(): void {
  const next = by.value, n = wearers.value.length
  close()
  model.doc.edit(`Delete ${id}`, (draft) => {
    replaceMaterial(draft, id, next)
    return next === null ? [] : [refOf('material', next)]
  })
  const now = n === 1 ? 'What wore it now wears' : `The ${n} things that wore it now wear`
  notify(`${id} is deleted. ${now} ${next ?? 'none'}`, { undo: true })
}
</script>

<template>
  <Dialog :title="`Delete ${id}?`" :lead="lead" :width="460" @close="close">
    <Row :label="one ? 'It gets instead' : 'They get instead'">
      <Picker data-first :value="by" :options="options" label="What they wear instead" @change="other => { by = other }">
        <template #value="{ option }">
          <Swatch v-if="option" :material="option.value" :size="12" /><span class="clip">{{ option?.label }}</span>
        </template>
        <template #option="{ option }">
          <Swatch :material="option.value" :size="16" /><span class="clip">{{ option.label }}</span>
        </template>
      </Picker>
    </Row>
    <template #foot>
      <Button @click="close">Cancel</Button>
      <Button kind="danger" @click="remove">Delete</Button>
    </template>
  </Dialog>
</template>
