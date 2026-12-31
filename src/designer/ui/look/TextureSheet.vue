<script setup lang="ts">
// The data sheet of a texture: the image large, how it lies on a wall, its light, and the materials
// that show it. A texture that was made here is changed as the pattern it is, on the sheet of its
// material; one that several materials show is changed for all of them.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { addMaterial, remove } from '../../core/commands.ts'
import { ref as refOf } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Figure from '../../../ui/parts/Figure.vue'
import LargePicture from './LargePicture.vue'
import LightRows from './LightRows.vue'
import { isChanging, lightOfLook, lookOf } from './patternEdit.ts'
import type { Look } from './patternEdit.ts'
import { usePictures } from './pictures.ts'
import SheetHead from './SheetHead.vue'
import { countWearers, duplicateIn, materialsWith, named, periodCm } from './surfaces.ts'
import TextureFields from './TextureFields.vue'
import Wearers from './Wearers.vue'
import { titleOf, whyMissing } from './words.ts'

const props = defineProps<{ id: Id }>()
const ui = useDesigner()
const { model } = ui
const pictures = usePictures()
const texture = computed(() => ui.world.value.textures?.[props.id])
const unit = computed(() => ui.file.value.units.length)
const look = computed((): Look => {
  const { image, period } = texture.value!
  return lookOf(pictures.of(image), image, periodCm(period, unit.value))
})
const light = computed(() => lightOfLook(look.value, undefined, isChanging(look.value)))
const users = computed(() => {
  const uses = countWearers(ui.world.value)
  return materialsWith(ui.world.value, props.id).map((id) => {
    const n = uses.get(id)
    return { ref: refOf('material', id), name: id, place: n ? `on ${n}` : 'not used' }
  })
})

function deleteIt(): void {
  const names = users.value.map(u => u.name)
  const take = () => model.doc.edit(`Delete ${props.id}`, draft => remove(draft, [refOf('texture', props.id)]))
  if (!names.length) {
    take()
    return
  }
  const [show, their] = names.length === 1 ? ['shows', 'its'] : ['show', 'their']
  void ui.ask({
    title: `Delete ${props.id}?`, text: `${named(names, 'materials')} ${show} it. Without it only ${their} colour is left.`,
    answers: [{ value: 'stay', label: 'Cancel' }, { value: 'delete', label: 'Delete', danger: true }],
  }).then((answer) => { if (answer === 'delete') take() })
}
const duplicate = () =>
  model.doc.edit(`Duplicate ${props.id}`, draft => [refOf('texture', duplicateIn(draft, 'textures', props.id))])
const wrap = () => model.doc.edit(`Material for ${props.id}`, draft =>
  [refOf('material', addMaterial(draft, { texture: props.id }, props.id))])
const SPACE = 'Images are read as sRGB, the colour space of photographs and drawings. '
  + 'A display that follows sRGB gives the light written here.'
</script>

<template>
  <div v-if="texture">
    <SheetHead kind="Texture" :target="refOf('texture', id)">
      <IconButton icon="copy-simple" label="Duplicate" @click="duplicate" />
      <IconButton icon="trash" label="Delete" keys="Delete" @click="deleteIt" />
    </SheetHead>
    <LargePicture :look="look" :unit="unit" :height="120" />
    <p v-if="look.kind === 'missing'" class="note is-bad">{{ whyMissing(look) }}</p>
    <Section title="Image" :aside="look.kind === 'pattern' ? titleOf(look) : ''">
      <TextureFields :id="id" :look="look" />
      <LightRows v-if="light" :light="light" :exact="look.kind === 'pattern'" />
      <Row label="Colours" :tip="SPACE"><Figure value="sRGB" /></Row>
    </Section>
    <Wearers :users="users" none="No material shows it." />
    <button v-if="!users.length" type="button" class="link make" @click="wrap">Make a material of it</button>
  </div>
</template>

<style scoped>
.note { padding: 8px 0 0; font-size: var(--text-label); line-height: 17px; }
.note.is-bad { color: var(--red); }
.make { font-size: var(--text-label); }
</style>
