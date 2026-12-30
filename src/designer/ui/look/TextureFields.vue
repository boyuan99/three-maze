<script setup lang="ts">
// How an image lies on a wall: whether it repeats, how large one tile is, how it is smoothed. The
// size of a pattern is its own field (PatternFields.vue); here it is only shown.
import { computed } from 'vue'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { Id, Texture } from '../../../experiment/types.ts'
import { tidy } from '../../../ui/numbers.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { lengthsIn } from '../../core/numbers.ts'
import { assetPathFor } from '../../files/assets.ts'
import { imageFault } from '../../files/imageFault.ts'
import { patternPeriod } from '../../generators/index.ts'
import { useDesigner, useFiles } from '../context.ts'
import { useEdit } from '../edit.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Words from '../../../ui/parts/Words.vue'
import { vTip } from '../../../ui/tip.ts'
import Figure from '../../../ui/parts/Figure.vue'
import type { Look } from './patternEdit.ts'
import { periodOf } from './surfaces.ts'
import { MOST_PIXELS } from './takeImages.ts'
import { ON_A_FACE } from './words.ts'

const props = defineProps<{
  id: Id
  look: Look
  /** Only how it lies on the wall. */
  brief?: boolean
}>()
const ui = useDesigner()
const { chooseImages } = useFiles()
const edit = useEdit()
const unit = computed(() => ui.file.value.units.length)
const texture = computed(() => ui.world.value.textures?.[props.id])
const name = computed(() => texture.value?.image.split('/').at(-1) ?? '')
const isPattern = computed(() => props.look.kind === 'pattern')
const pixels = computed(() => props.look.kind === 'image' ? props.look : null)
const large = computed(() => pixels.value !== null && Math.max(pixels.value.width, pixels.value.height) > MOST_PIXELS)
const aspect = computed(() => pixels.value ? pixels.value.height / pixels.value.width : 1)

const write = (label: string, change: (texture: Texture) => void) =>
  edit.apply(label, ({ world }) => { change(world.textures![props.id]!) })
function setRepeat(repeats: boolean): void {
  write(repeats ? `Repeat ${props.id}` : `Fill faces with ${props.id}`, (it) => {
    if (!repeats) delete it.period
    else {
      // As high as a wall, or at the size of the pattern
      const { look } = props, { wallHeight } = NEW_SHAPE
      const own = look.kind === 'pattern' ? patternPeriod(look.spec) : null
      it.period = periodOf(own ?? [wallHeight / aspect.value, wallHeight], unit.value)
    }
  })
}
/** Along with the height, so that the image keeps its proportions; the field of the height changes the height alone. */
const width = computed(() => edit.field<number>(`Size of ${props.id}`, ({ world }, value) => {
  const it = world.textures![props.id]!, [w, h] = it.period!
  it.period = [value, tidy(value * h / w, 4)]
}))
const height = computed(() => edit.field<number>(`Height of ${props.id}`, ({ world }, value) => {
  const it = world.textures![props.id]!
  it.period = [it.period![0], value]
}))
const stretched = computed(() => {
  const period = texture.value?.period
  if (!period || !pixels.value) return false
  return Math.abs(period[1] / period[0] / aspect.value - 1) > 0.005
})
const unstretch = () => write(`Proportions of ${props.id}`, (it) => { it.period = [it.period![0], tidy(it.period![0] * aspect.value, 4)] })
/** How large one pixel of the image is on the wall. */
const grain = computed(() => {
  const period = texture.value?.period
  return period && pixels.value ? 10 * toCm(period[0], unit.value) / pixels.value.width : null
})

const FILTERS = [
  { value: 'trilinear', label: 'Smooth and calm', hint: 'usual' }, { value: 'linear', label: 'Smooth, shimmers far away' },
  { value: 'nearest', label: 'Sharp pixels' },
] as const
const setFilter = (filter: (typeof FILTERS)[number]['value']) => write(`Smoothing of ${props.id}`, (it) => {
  if (filter === 'trilinear') delete it.filter
  else it.filter = filter
})

async function replace(): Promise<void> {
  const [image] = await chooseImages()
  if (!image) return
  const fault = imageFault(image.bytes, image.type)
  if (fault) return ui.notify(`${image.name} cannot be used: ${fault}`, { tone: 'bad' })
  const path = ui.model.assets.add(assetPathFor(image.name), image)
  write(`Another image for ${props.id}`, (it) => { it.image = path })
}
</script>

<template>
  <template v-if="texture">
    <Row v-if="!brief || look.kind === 'missing'" label="File">
      <span v-tip="texture.image" class="mono clip name">{{ name }}</span>
      <IconButton icon="arrows-clockwise" label="Use another image" :size="23" :icon-size="14" @click="replace" />
    </Row>
    <Row v-if="pixels && !brief" label="Pixels" :tip="grain ? `One pixel is ${Number(grain.toPrecision(2))} mm on the wall.` : undefined">
      <Figure :value="`${pixels.width}\u00d7${pixels.height}`" :warned="large" />
    </Row>
    <p v-if="large" class="note is-warned">
      Some graphics cards take at most {{ MOST_PIXELS }} pixels along a side. Use a smaller image.
    </p>
    <Row label="On a face">
      <Words :value="texture.period !== undefined" :options="ON_A_FACE" label="On a face" @change="setRepeat" />
    </Row>
    <template v-if="texture.period && !isPattern">
      <Row label="Width" tip="The length one tile covers. The height follows, so that the image keeps its proportions.">
        <NumberInput
          :value="texture.period[0]" label="Width of a tile" :unit="unit" :units="lengthsIn(unit)" :min="fromCm(0.1, unit)"
          :step="fromCm(0.5, unit)" v-on="width"
        />
      </Row>
      <Row label="Height">
        <IconButton
          v-if="stretched" icon="arrows-in" label="Back to the proportions of the image" :size="23" :icon-size="14" class="aside"
          @click="unstretch"
        />
        <NumberInput
          class="short" :value="texture.period[1]" label="Height of a tile" :unit="unit" :units="lengthsIn(unit)" :min="fromCm(0.1, unit)"
          :step="fromCm(0.5, unit)" :mark="stretched ? 'warning' : null" v-on="height"
        />
      </Row>
    </template>
    <Row v-if="!brief" label="Smoothing" tip="How the image is drawn when it is far away or seen at a slant.">
      <Picker :value="texture.filter ?? 'trilinear'" :options="FILTERS" label="Smoothing" @change="setFilter">
        <template #value="{ option }"><span class="clip">{{ option?.label }}</span></template>
      </Picker>
    </Row>
  </template>
</template>

<style scoped>
.name { padding-right: 2px; }
.note.is-warned { color: var(--yellow); }
.note { padding: 6px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); border-bottom: 1px solid var(--rule); }
.aside { margin-right: 4px; color: var(--ink-3); }
.short { flex: none; }
</style>
