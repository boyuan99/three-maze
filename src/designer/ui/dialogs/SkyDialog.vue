<script setup lang="ts">
// What is seen above the walls. The chosen sky stands at the top as a panorama around the start, with
// the walls that hide a part of it; below it are three ways to a sky: photographs that ship with the
// app, one that is drawn with chosen landmarks, and an EXR file. The image is copied beside the
// experiment when the sky is used, in one step that can be taken back.
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { DEFAULT_RIG } from '../../analysis/index.ts'
import { reasonOf } from '../../core/words.ts'
import { assetPathFor } from '../../files/assets.ts'
import { CUE_SKIES, cueSkyExr, exrSize, readSkyLibrary, readSkyNote, wrapAngle } from '../../skies/index.ts'
import type { CueSky, LibrarySky } from '../../skies/index.ts'
import { useDesigner, useFiles } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Empty from '../../../ui/parts/Empty.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import OnOff from '../../../ui/parts/OnOff.vue'
import Words from '../../../ui/parts/Words.vue'
import { vTip } from '../../../ui/tip.ts'
import { coverAround, eyeAtStart, visibleSky } from '../look/panorama.ts'
import Panorama from '../look/Panorama.vue'
import { percent } from '../look/patternValues.ts'
import SkyDrawing from '../look/SkyDrawing.vue'
import { pictureOfDrawn, pictureOfExr, pictureOfUrl } from '../look/skyPictures.ts'
import type { SkyPicture } from '../look/skyPictures.ts'
import { presetAt, presetOf, thingsIn, withCue, without } from '../look/skyThings.ts'
import type { SkyThing, SkyView } from '../look/skyThings.ts'
import { coloursOf } from '../look/surfaces.ts'
import { MOST_MB, MOST_PIXELS, readImages } from '../look/takeImages.ts'
import type { TakenImage } from '../look/takeImages.ts'
import { environmentOf, tidyEnvironment } from '../world/surroundings.ts'

const ui = useDesigner()
const { chooseImages } = useFiles()
const { model, bench } = ui
const close = () => { bench.dialog = null }

type Choice =
  | { kind: 'none' }
  | { kind: 'photo', sky: LibrarySky }
  | { kind: 'drawn' }
  /** A file brought along, or the image the experiment has already (`path`). */
  | { kind: 'file', name: string, bytes: Uint8Array, path?: string }

// ---- around the start ----
const eye = computed(() => ui.scene.value.ir ? eyeAtStart(ui.scene.value.ir.world, DEFAULT_RIG.eyeHeight) : null)
const ahead = computed(() => eye.value?.heading ?? 0)
const cover = computed(() => ui.scene.value.ir && eye.value ? coverAround(ui.scene.value.ir.world, eye.value, 720) : null)
const visible = computed(() => cover.value ? visibleSky(cover.value) : null)

// ---- the sky that is chosen ----
const tab = ref<'photo' | 'drawn' | 'file'>('photo')
const choice = shallowRef<Choice>({ kind: 'none' })
/** The drawing begins with landmarks as their names say: ahead of the animal at the start, to its left. */
const design = shallowRef<CueSky>(presetAt(CUE_SKIES[2]!.id, ahead.value))
const thing = shallowRef<SkyThing | null>(null)
/** What the sky the world has already is, by its name or its drawing: chosen again, its file is used again. */
let present: { photo?: string, drawn?: CueSky | null } = {}
/** null until it is there. */
const library = shallowRef<readonly LibrarySky[] | null>(null)
const picture = shallowRef<SkyPicture | null>(null)
const failure = ref('')

const before = ui.world.value.environment?.skybox
const turned = ref(before?.yaw ?? 0)
const lighting = ref(before?.lighting ?? false)

const view = computed((): SkyView => ({ ahead: ahead.value, turned: turned.value, cover: cover.value }))

// ---- pictures ----
let asked = 0
async function show(load: () => SkyPicture | Promise<SkyPicture>): Promise<void> {
  const mine = ++asked
  failure.value = ''
  try {
    const next = await load()
    if (mine === asked) picture.value = next
  } catch (error) {
    if (mine !== asked) return
    picture.value = null
    // What the reader of EXR files says is meant for programmers
    failure.value = choice.value.kind === 'file' ? 'Not an EXR image that can be read' : reasonOf(error)
  }
}
const dragging = ref(false)
let frame = 0
watch([choice, design, dragging], () => {
  const { value: it } = choice
  if (it.kind === 'photo') void show(() => pictureOfUrl(it.sky.preview))
  else if (it.kind === 'file') void show(() => pictureOfExr(it.bytes))
  else if (it.kind === 'drawn') {
    // At most one drawing per frame; a small one while something is being dragged
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => { void show(() => pictureOfDrawn(design.value, dragging.value ? 512 : 1024)) })
  }
})

// ---- the sky the world has now ----
onMounted(async () => {
  const skies = await readSkyLibrary()
  library.value = skies
  if (!before) return
  try {
    const { bytes } = await model.assets.bytes(before.image)
    const drawn = readSkyNote(bytes)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer))
    const known = skies.find(sky => sky.sha256 === [...digest].map(b => b.toString(16).padStart(2, '0')).join(''))
    present = { drawn, photo: known?.id }
    // Somebody was quicker and chose another one already
    if (choice.value.kind !== 'none') return
    if (drawn) design.value = drawn
    choice.value = drawn ? { kind: 'drawn' } : known ? { kind: 'photo', sky: known }
      : { kind: 'file', name: before.image.split('/').at(-1)!, bytes, path: before.image }
    tab.value = drawn ? 'drawn' : known ? 'photo' : 'file'
  } catch (error) {
    failure.value = `The sky ${before.image} cannot be read: ${reasonOf(error)}`
  }
})

// ---- photographs ----
const HOURS = [
  { value: 'any', label: 'Any hour' }, { value: 'day', label: 'Day' }, { value: 'dusk', label: 'Dusk' },
  { value: 'night', label: 'Night' },
] as const
const KINDS = [
  { value: 'any', label: 'All' }, { value: 'sky', label: 'Only sky' }, { value: 'landscape', label: 'Land' },
  { value: 'city', label: 'City' }, { value: 'room', label: 'Inside' },
] as const
const hour = ref<(typeof HOURS)[number]['value']>('any')
const land = ref<(typeof KINDS)[number]['value']>('any')
const chosenPhoto = computed(() => choice.value.kind === 'photo' ? choice.value.sky.id : null)
const NO_LIBRARY = 'The library of photographs cannot be read. Draw a sky, or take one from a file.'
const photos = computed(() => (library.value ?? []).filter(sky =>
  (hour.value === 'any' || sky.hour === hour.value) && (land.value === 'any' || sky.kind === land.value)))

/** Its turn puts what the note calls ahead before the animal at the start, as the drawn ones stand. */
function takePhoto(sky: LibrarySky): void {
  turned.value = wrapAngle(ahead.value)
  choice.value = { kind: 'photo', sky }
}

// ---- drawn ----
function take(id: string): void {
  turned.value = 0
  design.value = presetAt(id, ahead.value)
  thing.value = thingsIn(design.value, view.value)[0]?.thing ?? null
  choice.value = { kind: 'drawn' }
}
let saved = { design: design.value, turned: turned.value }
function gesture(step: 'start' | 'end' | 'cancel'): void {
  if (step === 'start') saved = { design: design.value, turned: turned.value }
  dragging.value = step === 'start'
  if (step === 'cancel') [design.value, turned.value] = [saved.design, saved.turned]
}
const change = (next: CueSky) => {
  design.value = next
  choice.value = { kind: 'drawn' }
}
function openTab(next: typeof tab.value): void {
  tab.value = next
  // Drawing begins with something to see; the other two wait for a choice
  if (next === 'drawn' && choice.value.kind !== 'drawn') choice.value = { kind: 'drawn' }
}
const removeCue = (index: number) => {
  change(without(design.value, { kind: 'cue', index }))
  thing.value = null
}

// ---- from a file ----
function takeFile(images: readonly TakenImage[]): void {
  const [image] = images
  if (!image) return
  tab.value = 'file'
  turned.value = 0
  choice.value = { kind: 'file', name: image.name, bytes: image.bytes }
}
const chooseFile = async () => takeFile(await chooseImages({ sky: true }))
const over = ref(false)
async function onDrop(event: DragEvent): Promise<void> {
  over.value = false
  const files = [...event.dataTransfer?.files ?? []]
  if (!files.length) return
  event.preventDefault()
  event.stopPropagation()
  const { images, large } = await readImages(files, { sky: true })
  if (images.length) takeFile(images)
  else failure.value = large.length ? `${large[0]} is larger than ${MOST_MB} MB.` : 'A sky is an EXR file, twice as wide as it is high.'
}
const size = computed(() => choice.value.kind === 'file' ? exrSize(choice.value.bytes) : null)
/** What is wrong with a file's picture, if anything. */
const doubt = computed(() => {
  if (choice.value.kind !== 'file') return ''
  if (!size.value) return 'Not an EXR image that can be read'
  const { width, height } = size.value
  if (Math.abs(width / height - 2) > 0.01) return 'not twice as wide as high, so directions are stretched'
  return width > MOST_PIXELS ? 'large: 2048 across are plenty and load faster' : ''
})

// ---- what is chosen, in words ----
const words = computed(() => {
  const { value: it } = choice
  switch (it.kind) {
    case 'none': return { title: 'No sky', note: 'Above the walls the background colour is seen, the same in every direction.' }
    // Its note says what stands where
    case 'photo': return { title: it.sky.title, note: wrapAngle(turned.value - ahead.value) ? 'Turned another way than its card says.' : it.sky.note }
    case 'drawn': {
      const preset = CUE_SKIES.find(p => p.id === presetOf(design.value))
      if (!preset) return { title: 'Drawn sky', note: 'Your own drawing. It can be opened and changed again.' }
      // Its note says where the landmarks are
      const same = !turned.value && JSON.stringify(design.value.cues) === JSON.stringify(presetAt(preset.id, ahead.value).cues)
      return { title: preset.title, note: same ? preset.note : 'The same landmarks, turned another way.' }
    }
    case 'file': {
      const pixels = size.value ? `${size.value.width}\u2009\u00d7\u2009${size.value.height} px` : ''
      return { title: it.name, note: [pixels, doubt.value].filter(Boolean).join(': ') }
    }
  }
})
// ---- using it ----
const busy = ref(false)
/** The path of the chosen sky, which is added to the images of the experiment if it is new. */
async function image(): Promise<string> {
  const { value: it } = choice
  const add = (path: string, bytes: Uint8Array) => model.assets.add(path, { bytes, type: 'image/x-exr' })
  // The one the world has already: only its turn or its light may differ
  if (before && (it.kind === 'photo' ? it.sky.id === present.photo : it.kind === 'drawn' && design.value === present.drawn)) return before.image
  if (it.kind === 'photo') {
    const response = await fetch(it.sky.file)
    if (!response.ok) throw new Error(`${it.sky.title} cannot be loaded (${response.status})`)
    return add(`assets/${it.sky.id}.exr`, new Uint8Array(await response.arrayBuffer()))
  }
  if (it.kind === 'file') return it.path ?? add(assetPathFor(it.name), it.bytes)
  // Drawing the large picture takes a moment: let the button say so first
  await new Promise(resolve => setTimeout(resolve, 30))
  return add(`assets/${presetOf(design.value) ?? 'drawn-sky'}.exr`, cueSkyExr(design.value))
}
async function use(): Promise<void> {
  busy.value = true
  try {
    const path = await image()
    model.doc.edit(`Sky: ${words.value.title}`, ({ world }) => {
      environmentOf(world).skybox = { image: path, ...turned.value ? { yaw: turned.value } : {}, ...lighting.value ? { lighting: true } : {} }
    })
    close()
  } catch (error) {
    ui.notify(reasonOf(error), { tone: 'bad' })
    busy.value = false
  }
}
function clear(): void {
  model.doc.edit('No sky', ({ world }) => {
    delete world.environment?.skybox
    tidyEnvironment(world)
  })
  close()
}
const LIGHT_TIP = 'The sky also gives light to glossy materials. Matt ones need lamps, the others look the same in any light.'
const TABS = [
  { value: 'photo', label: 'Photographs' }, { value: 'drawn', label: 'Drawn' }, { value: 'file', label: 'From a file' },
] as const
/** Pixels: the dialog's own width without its margins, less in a narrow window. */
const WIDTH = Math.min(950, innerWidth - 82)
</script>

<template>
  <Dialog
    title="Sky" lead="What the animal sees above the walls, from the start of the maze." :width="1000" :height="900" @close="close"
  >
    <div class="sky">
      <div>
        <Panorama
          :picture="picture" :width="WIDTH" :ahead="ahead" :turned="turned" :cover="cover" :turns="choice.kind !== 'none'"
          :empty="failure ? 'This sky cannot be shown' : undefined"
          :cues="choice.kind === 'drawn' && tab === 'drawn' ? design.cues : undefined"
          :chosen="thing?.kind === 'cue' ? thing.index : null" @gesture="gesture" @turn="degrees => { turned = degrees }"
          @choose="index => { thing = index === null ? null : { kind: 'cue', index } }"
          @cue="(index, cue) => change(withCue(design, index, cue))" @remove="removeCue"
        />
        <div class="about">
          <strong class="about__title clip">{{ words.title }}</strong>
          <span class="about__note clip" :class="{ 'is-warned': doubt, 'is-bad': failure }">{{ failure || words.note }}</span>
          <template v-if="choice.kind !== 'none'">
            <span class="about__label">Turned</span>
            <NumberInput
              class="about__field" :value="turned" label="Turned to the left" unit="&deg;" :min="-180" :max="180" :step="5"
              @change="value => { turned = wrapAngle(value) }" @start="gesture('start')" @move="value => { turned = wrapAngle(value) }"
              @end="gesture('end')" @cancel="gesture('cancel')"
            />
            <span v-tip="LIGHT_TIP" class="about__label">Lights glossy surfaces</span>
            <OnOff
              class="about__switch" :value="lighting" label="The sky lights glossy surfaces" @change="value => { lighting = value }"
            />
          </template>
          <span v-else-if="visible !== null" class="about__label">{{ percent(visible) }} of the sky is seen from the start</span>
        </div>
      </div>
      <div class="ways">
        <Words class="ways__tabs" :value="tab" :options="TABS" label="Where the sky comes from" @change="openTab" />
        <template v-if="tab === 'photo'">
          <Words :value="hour" :options="HOURS" label="Hour" @change="value => { hour = value }" /><i class="ways__rule" />
          <Words :value="land" :options="KINDS" label="What is around" @change="value => { land = value }" />
        </template>
        <span v-else-if="visible !== null" class="quiet">{{ percent(visible) }} of the sky is seen from the start</span>
      </div>
      <div :key="tab" class="content scroll">
        <div v-if="tab === 'photo'" class="photos" role="listbox" aria-label="Photographs">
          <button
            v-for="sky in photos" :key="sky.id" type="button" class="photo" role="option" :class="{ 'is-on': sky.id === chosenPhoto }"
            :aria-selected="sky.id === chosenPhoto" @click="takePhoto(sky)"
          >
            <span class="photo__view" :style="{ backgroundImage: `url('${sky.preview}')` }" />
            <span class="photo__title">
              <span class="clip">{{ sky.title }}</span>
              <small v-tip="`${sky.source.name} by ${sky.source.author}, Poly Haven, ${sky.source.license}`">
                {{ sky.kind === 'room' ? 'inside' : sky.hour }}
              </small>
            </span>
            <span class="photo__note">{{ sky.note }}</span>
          </button>
          <p v-if="library && !photos.length" class="quiet">
            {{ library.length ? 'No photograph is like that.' : NO_LIBRARY }}
          </p>
        </div>
        <SkyDrawing
          v-else-if="tab === 'drawn'" :sky="design" :chosen="thing" :view="view" :used="coloursOf(ui.world.value)"
          @change="change" @gesture="gesture" @choose="next => { thing = next }" @preset="take"
        />
        <div v-else class="file" :class="{ 'is-over': over }" @dragover.prevent="over = true" @dragleave="over = false" @drop="onDrop">
          <Empty :title="choice.kind === 'file' ? choice.name : 'A sky of your own'">
            An equirectangular EXR image: the whole sphere, twice as wide as it is high, its horizon in the middle. 2048 pixels
            across are plenty. Poly Haven has hundreds of them, free to use.
            <template #actions>
              <span class="file__line">
                <Button kind="line" icon="folder-open" @click="chooseFile">
                  {{ choice.kind === 'file' ? 'Choose another' : 'Choose a file' }}
                </Button>
                <span>or drop it here</span>
              </span>
            </template>
          </Empty>
        </div>
      </div>
    </div>
    <template #foot>
      <Button v-if="before" kind="danger" icon="trash" class="left" @click="clear">Take the sky away</Button>
      <Button @click="close">Cancel</Button>
      <Button kind="primary" :disabled="choice.kind === 'none' || !picture" :busy="busy" @click="use">Use this sky</Button>
    </template>
  </Dialog>
</template>

<style scoped>
.sky { display: grid; grid-template-rows: auto auto minmax(140px, 1fr); height: 100%; }
.about { display: flex; align-items: center; gap: 10px; height: 34px; font-size: var(--text-label); }
.about__title { flex: 0 1 auto; font-weight: var(--semibold); font-size: var(--text-body); color: var(--ink); }
.about__note { flex: 1 1 0; color: var(--ink-3); }
.about__note.is-warned { color: var(--yellow); }
.about__note.is-bad { color: var(--red); }
.about__label { flex: none; margin-left: 10px; color: var(--ink-3); }
.about__field { flex: none; }
.about__switch { flex: none; margin: 0 -8px 0 -8px; }
.ways { display: flex; align-items: center; height: 36px; border-top: 1px solid var(--rule-firm); font-size: var(--text-label); }
.ways__tabs { margin: 0 auto 0 -8px; }
.ways__tabs :deep(.word) { font-size: var(--text-body); }
.ways__rule { width: 1px; height: 14px; margin: 0 8px; background: var(--rule-firm); }
/* The bar has its place in the margin: what is here ends where the panorama does */
.content { min-height: 0; margin: 0 -24px; padding: 0 18px 4px 24px; scrollbar-gutter: stable; }
.photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px 16px; padding: 4px 0; }
.photo {
  display: block; align-self: start; min-width: 0; container-type: inline-size; text-align: left; font-size: var(--text-label); line-height: 17px;
  border-radius: 0;
}
/* The middle of the panorama a quarter to the right, without most of the ground and the top of the sky */
.photo__view {
  display: block; height: 34.5cqw; background-size: 100cqw 50cqw; background-position: 25cqw -3.5cqw; box-shadow: 0 0 0 1px var(--swatch-edge);
}
.photo:hover .photo__view { box-shadow: 0 0 0 1px var(--ink-3); }
.photo.is-on .photo__view { box-shadow: 0 0 0 1px var(--plate), 0 0 0 3px var(--blue); }
.photo__title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding-top: 6px; color: var(--ink); white-space: nowrap; }
.photo.is-on .photo__title { color: var(--blue); font-weight: var(--medium); }
.photo__title small { font-size: var(--text-note); font-weight: var(--regular); color: var(--ink-3); }
.photo__note { display: block; color: var(--ink-3); }
.file { max-width: 560px; padding: 8px 0; }
.file.is-over { background: var(--blue-wash); box-shadow: 0 0 0 8px var(--blue-wash); }
.file__line { display: flex; align-items: center; gap: 12px; margin-left: 9px; }
.left { margin-right: auto; margin-left: -9px; }
</style>
