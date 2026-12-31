<script setup lang="ts">
// Images from outside become materials: how large each one is on the wall (guessed: as high as a wall,
// or once on a cue panel), what it is called, and what it looks like in a corridor. An image larger
// than some graphics cards take is made smaller on the way in, unless the person wants it whole.
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { Id } from '../../../experiment/types.ts'
import { idFrom } from '../../app/names.ts'
import { NEW_SHAPE } from '../../app/workbench.ts'
import { lengthsIn, sizeIn } from '../../core/numbers.ts'
import { ref as refOf } from '../../core/refs.ts'
import { freeId, toId } from '../../core/tree.ts'
import { reasonOf } from '../../core/words.ts'
import { patternOfFile, patternPeriod, patternTitle } from '../../generators/index.ts'
import { assetPathFor } from '../../files/assets.ts'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Icon from '../../../ui/parts/Icon.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import OnOff from '../../../ui/parts/OnOff.vue'
import Row from '../../../ui/parts/Row.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import Words from '../../../ui/parts/Words.vue'
import { aimName, useAim } from './aim.ts'
import CorridorView from './CorridorView.vue'
import Figure from '../../../ui/parts/Figure.vue'
import LightRows from './LightRows.vue'
import { smallCopy } from './pictures.ts'
import type { SmallCopy } from './pictures.ts'
import { addSkin, shapesBehind } from './surfaces.ts'
import { MOST_PIXELS, shrunk } from './takeImages.ts'
import type { TakenImage } from './takeImages.ts'
import { lightOfPixels, tileOfPixels } from './tiles.ts'
import type { Tile } from './tiles.ts'
import { ON_A_FACE } from './words.ts'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{ images: readonly TakenImage[] }>()
const emit = defineEmits<{ close: [] }>()
const ui = useDesigner()
const { model } = ui
const aim = useAim()
const unit = computed(() => ui.file.value.units.length)

interface Entry {
  image: TakenImage
  name: Id
  /** null while it is being read, and if it cannot be. */
  seen: SmallCopy | null
  isBroken: boolean
  /** What it shows if it is a pattern from this program. */
  pattern: string
  repeats: boolean
  /** cm */
  wide: number
  high: number
  smaller: boolean
  url: string
}
const close = () => emit('close')
const only = shapesBehind(ui.world.value, aim.value)
/** A single cue panel is what the image is for: it fills the panel. */
const onPanel = only.length > 0 && only.every(shape => shape.type === 'plane')
const taken = new Set(Object.keys(ui.world.value.materials ?? {}))
const entries = reactive(props.images.map((image): Entry => {
  const name = freeId(toId(image.name.replace(/\.[^.]*$/, ''), 'image'), taken)
  taken.add(name)
  const url = URL.createObjectURL(new Blob([image.bytes as unknown as BlobPart], { type: image.type }))
  return { image, name, seen: null, isBroken: false, pattern: '', repeats: !onPanel, wide: 10, high: 10, smaller: true, url }
}))
for (const entry of entries) {
  const { bytes, type } = entry.image
  smallCopy(bytes, type).then((seen) => {
    // A pattern that was made here says itself how large it is; anything else is as high as a wall
    const recipe = patternOfFile(bytes), size = recipe && patternPeriod(recipe)
    entry.high = size?.[1] ?? NEW_SHAPE.wallHeight
    entry.wide = size?.[0] ?? Number((entry.high * seen.width / seen.height).toFixed(2))
    entry.pattern = recipe ? patternTitle(recipe) : ''
    entry.seen = seen
  }, () => {
    entry.isBroken = true
    // With nothing else to add there is nothing to ask
    if (!entries.every(e => e.isBroken)) return
    ui.notify(`${entries.map(e => e.image.name).join(', ')}: not an image that can be read`, { tone: 'bad' })
    close()
  })
}
const at = ref(0)
const entry = computed(() => entries[at.value]!)
const good = computed(() => entries.filter(e => e.seen))
const isLarge = (e: Entry) => e.seen !== null && Math.max(e.seen.width, e.seen.height) > MOST_PIXELS
const large = computed(() => isLarge(entry.value))
const copy = computed(() => entry.value.seen?.copy ?? null)
const light = computed(() => copy.value && lightOfPixels(copy.value.data))
const pixels = computed(() => copy.value && tileOfPixels(copy.value.data, copy.value.width, copy.value.height, [1, 1]))
/** On the walls of the corridor: repeated, or once along the whole wall. */
const tile = computed((): Tile | null => {
  const { repeats, wide, high } = entry.value
  return pixels.value && { ...pixels.value, period: repeats ? [wide, high] : [100, 10] }
})
const quick = ref(false)

const setWide = (value: number) => {
  const { seen } = entry.value
  entry.value.wide = toCm(value, unit.value)
  if (seen) entry.value.high = Number((entry.value.wide * seen.height / seen.width).toFixed(2))
}
/** Width and height when the width was taken hold of. */
let before = { wide: 0, high: 0 }
const field = {
  change: setWide, move: setWide,
  start() {
    const { wide, high } = entry.value
    before = { wide, high }
    quick.value = true
  },
  end() { quick.value = false },
  cancel() {
    Object.assign(entry.value, before)
    quick.value = false
  },
}
onBeforeUnmount(() => { for (const { url } of entries) URL.revokeObjectURL(url) })

const busy = ref(false)
async function add(use: boolean): Promise<void> {
  busy.value = true
  try {
    const skins = await Promise.all(good.value.map(async (e) => {
      const { name, bytes, type } = isLarge(e) && e.smaller ? await shrunk(e.image) : e.image
      const image = model.assets.add(assetPathFor(name), { bytes, type })
      return { image, period: e.repeats ? [e.wide, e.high] as const : null, name: e.name }
    }))
    const refs = use ? aim.value : []
    model.doc.edit(skins.length === 1 ? `Add ${skins[0]!.name}` : `Add ${skins.length} images`, (draft) => {
      const ids = skins.map(skin => addSkin(draft, skin, skin.name))
      for (const shape of shapesBehind(draft.world, refs)) shape.material = ids[0]!
      return use ? refs : [refOf('material', ids.at(-1)!)]
    })
    close()
  } catch (error) {
    ui.notify(reasonOf(error), { tone: 'bad' })
    busy.value = false
  }
}
/** One image and something to put it on: that is what one wants then. */
const primary = computed(() => aim.value.length > 0 && entries.length === 1)
</script>

<template>
  <Dialog
    :title="entries.length === 1 ? 'Add an image' : `Add ${good.length || entries.length} images`"
    lead="Each image becomes a material and is copied beside the experiment." :width="1000" @close="close"
  >
    <div v-if="entries.length > 1" class="strip" role="radiogroup" aria-label="Images">
      <button
        v-for="(e, i) in entries" :key="i" v-tip="e.image.name" type="button" role="radio" class="strip__one"
        :class="{ 'is-on': i === at }" :aria-checked="i === at" @click="at = i"
      >
        <img v-if="!e.isBroken" :src="e.url" alt="">
        <span v-else class="strip__broken"><Icon name="image-broken" :size="20" /></span>
        <span class="clip">{{ e.name }}</span>
      </button>
    </div>
    <div class="work">
      <section class="fields">
        <Row label="File"><span v-whole class="mono clip file">{{ entry.image.name }}</span></Row>
        <p v-if="entry.isBroken" class="note is-bad">This file is not an image that can be read.</p>
        <template v-else>
          <Row label="Name">
            <TextInput
              :key="at" :value="entry.name" label="Name of the material" mono align="right"
              @change="text => { entry.name = idFrom(text) || entry.name }"
            />
          </Row>
          <Row label="On a face">
            <Words :value="entry.repeats" label="On a face" :options="ON_A_FACE" @change="value => { entry.repeats = value }" />
          </Row>
          <template v-if="entry.repeats">
            <Row label="Width" tip="The length on the wall that the image covers before it repeats. The height follows from its proportions.">
              <NumberInput
                data-first :value="fromCm(entry.wide, unit)" label="Width on the wall" :unit="unit" :units="lengthsIn(unit)" :min="fromCm(0.1, unit)"
                :step="fromCm(0.5, unit)" v-on="field"
              />
            </Row>
            <Row label="Height"><Figure :value="sizeIn(unit, fromCm(entry.high, unit))" :unit="unit" /></Row>
          </template>
          <p v-else class="note">Stretched to fit every face it is put on, as a poster on a cue panel.</p>
          <p v-if="entry.pattern" class="note">{{ entry.pattern }}, made here: it can be changed as a pattern.</p>
          <template v-if="entry.seen">
            <Row label="Pixels"><Figure :value="`${entry.seen.width}\u00d7${entry.seen.height}`" :warned="large" /></Row>
            <template v-if="large">
              <p class="note is-warned">Some graphics cards take at most {{ MOST_PIXELS }} pixels along a side.</p>
              <Row label="Make it smaller">
                <OnOff :value="entry.smaller" label="Make it smaller" @change="value => { entry.smaller = value }" />
              </Row>
            </template>
            <LightRows :light="light!" />
          </template>
        </template>
      </section>
      <section class="views">
        <CorridorView
          v-if="tile" :tile="tile" :sky="ui.world.value.environment?.background" :quick="quick"
        />
        <img v-if="!entry.isBroken" class="whole" :src="entry.url" :alt="entry.image.name">
      </section>
    </div>
    <template #foot>
      <Button @click="close">Cancel</Button>
      <Button v-if="primary" kind="line" :disabled="!good.length" @click="add(false)">Only add it</Button>
      <Button kind="primary" :disabled="!good.length" :busy="busy" @click="add(primary)">
        {{ primary ? `Use on ${aimName(aim)}` : entries.length === 1 ? 'Add the image' : `Add ${good.length} images` }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.strip { display: flex; gap: 12px; padding: 4px 3px 14px; margin: 0 -3px; overflow-x: auto; }
.strip__one {
  flex: none; width: 92px; font-size: var(--text-label); line-height: 20px; color: var(--ink-2); text-align: left; border-radius: 0;
}
.strip__one img {
  display: block; width: 92px; height: 60px; margin-bottom: 4px; object-fit: cover; box-shadow: 0 0 0 1px var(--swatch-edge);
}
.strip__one span { display: block; }
.strip__one .strip__broken {
  display: grid; place-items: center; width: 92px; height: 60px; margin-bottom: 4px;
  background: var(--red-wash); color: var(--red); box-shadow: 0 0 0 1px var(--red);
}
.strip__one:hover img { box-shadow: 0 0 0 1px var(--ink-3); }
.strip__one.is-on { color: var(--blue); font-weight: var(--medium); }
.strip__one.is-on img { box-shadow: 0 0 0 1px var(--plate), 0 0 0 3px var(--blue); }
/* As in PatternDialog.vue */
.work {
  display: grid; grid-template-columns: clamp(216px, 100% - 656px, 272px) minmax(0, 636px); justify-content: space-between; column-gap: 20px;
  min-height: 380px;
}
.fields { border-top: 1px solid var(--rule-firm); align-self: start; }
.file { padding-right: 5px; }
.note { padding: 7px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); border-bottom: 1px solid var(--rule); }
.note.is-warned { color: var(--yellow); }
.note.is-bad { color: var(--red); border: 0; }
.whole { display: block; max-width: 100%; max-height: 124px; margin-top: 14px; box-shadow: 0 0 0 1px var(--swatch-edge); }
</style>
