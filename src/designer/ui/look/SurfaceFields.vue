<script setup lang="ts">
// The section "Surface" of a data sheet: what the things wear, and the pattern of that material with
// its fields. Changing the pattern changes the material wherever it is worn, which the section says;
// "Only here" gives these things a copy of their own first.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { ref as refOf } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Swatch from '../parts/Swatch.vue'
import { vTip } from '../../../ui/tip.ts'
import LargePicture from './LargePicture.vue'
import MaterialPattern from './MaterialPattern.vue'
import { isDrawn, useLooks } from './patternEdit.ts'
import { addSkin, alsoOn, countWearers, placeOf, shapesBehind, splitOff, wornBy } from './surfaces.ts'
import TextureFields from './TextureFields.vue'
import { whyMissing } from './words.ts'

const props = defineProps<{ refs: readonly Ref[] }>()
const ui = useDesigner()
const { model, bench } = ui
const looks = useLooks()

const shapes = computed(() => shapesBehind(ui.world.value, props.refs))
const worn = computed(() => wornBy(ui.world.value, props.refs))
/** The one material they all wear; null: none; undefined: they differ. */
const material = computed(() => worn.value.length === 1 ? worn.value[0]!.material : undefined)
const it = computed(() => material.value ? ui.world.value.materials?.[material.value] ?? null : null)
const look = computed(() => material.value && it.value ? looks.of(material.value) : null)
const others = computed(() => material.value ? alsoOn(ui.world.value, material.value, props.refs) : '')

const options = computed(() => {
  const count = countWearers(ui.world.value)
  const list: { value: Id | null, label: string, hint: string }[] = [{ value: null, label: 'None (plain white)', hint: '' }]
  for (const id of Object.keys(ui.world.value.materials ?? {})) list.push({ value: id, label: id, hint: String(count.get(id) ?? 'not used') })
  return list
})

function split(): void {
  const id = material.value
  if (!id) return
  model.doc.edit(`Own copy of ${id}`, draft => void splitOff(draft, id, props.refs))
}
/** A grey to begin with, on these things only. */
function newColour(close: () => void): void {
  close()
  model.doc.edit('New colour', (draft) => {
    const id = addSkin(draft, { color: '#808080' }, 'colour')
    for (const shape of shapesBehind(draft.world, props.refs)) shape.material = id
  })
}
function newPattern(close: () => void): void {
  close()
  bench.dialog = { name: 'pattern' }
}
const open = (id: Id) => model.doc.select([refOf('material', id)])
/** Of the things selected, those that wear one of the materials. */
const only = (id: Id | null) => model.doc.select(shapes.value.filter(s => (s.material ?? null) === id).map(s => refOf('object', s.id)))
</script>

<template>
  <Section v-if="shapes.length" title="Surface">
    <template #aside>
      <template v-if="others">
        <span v-tip="'Changing it changes it there too'" class="clip">{{ others }}</span>
        <button
          v-tip="'Gives these things a copy of their own, which can be changed without the others'" type="button" class="link only"
          @click="split"
        >Only here</button>
      </template>
      <template v-else-if="material && shapes.length > 1">the same on {{ shapes.length === 2 ? 'both' : `all ${shapes.length}` }}</template>
    </template>
    <Row label="Material">
      <Picker :value="material" :options="options" label="Material" mono @change="id => ui.setMaterial(refs, id)">
        <template #value="{ option }">
          <Swatch v-if="option" :material="option.value" :size="12" />
          <span class="clip" :class="{ mixed: !option }">{{ option ? option.value ?? 'none' : 'mixed' }}</span>
        </template>
        <template #option="{ option }">
          <Swatch :material="option.value" :size="16" /><span class="clip">{{ option.label }}</span>
        </template>
        <template #foot="{ close }">
          <div class="foot">
            <button type="button" class="foot__item" @click="newPattern(close)">New pattern</button>
            <button type="button" class="foot__item" @click="newColour(close)">New colour</button>
          </div>
        </template>
      </Picker>
      <IconButton
        v-if="material" icon="arrow-square-out" label="Open its data sheet" :size="23" :icon-size="14" class="open" @click="open(material)"
      />
    </Row>
    <template v-if="material === undefined">
      <Row v-for="w in worn" :key="w.material ?? ''">
        <button v-tip="'Select only these'" type="button" class="part" @click="only(w.material)">
          <Swatch :material="w.material" :size="12" /><span class="clip">{{ w.material ?? 'none' }}</span>
          <span class="part__count">{{ w.count }} of {{ shapes.length }}</span>
        </button>
      </Row>
    </template>
    <!-- What was said about one material is not true of the next -->
    <MaterialPattern v-else-if="isDrawn(look)" :id="material!" :key="material!" :look="look" :usual="placeOf(shapes)" />
    <template v-else-if="look">
      <p v-if="look.kind === 'missing'" class="note is-bad">{{ whyMissing(look) }}</p>
      <TextureFields v-if="it!.texture" :id="it!.texture" :look="look" brief />
      <LargePicture v-if="look.kind === 'image'" :look="look" :tint="it!.color" :unit="ui.file.value.units.length" :height="68" />
    </template>
    <p v-else class="note">Drawn plain white, the same in any light. Choose a material, or make a new one there.</p>
  </Section>
</template>

<style scoped>
.only { flex: none; margin-left: 8px; }
.open { margin-right: -4px; color: var(--ink-3); }
.note { padding: 7px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.is-bad { color: var(--red); }
.part {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 26px; padding: 0 5px; margin: 0 -5px;
  border-radius: var(--radius-s); font: var(--regular) var(--text-figure)/26px var(--mono);
}
.part:hover { background: var(--wash); }
.part__count {
  margin-left: auto; font: var(--regular) var(--text-label)/26px var(--sans); color: var(--ink-3); white-space: nowrap;
}
/* The last letter leans over the end of the word, where it would be cut off */
.mixed { padding-right: 2px; }
/* It stays in view under a list of forty materials */
.foot {
  position: sticky; bottom: 0; display: flex; gap: 4px; margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--rule);
  background: var(--plate);
}
.foot__item {
  flex: 1; height: 28px; padding: 0 8px; border-radius: var(--radius-m); color: var(--ink-2); text-align: left; white-space: nowrap;
}
.foot__item:hover { background: var(--wash); color: var(--ink); }
</style>
