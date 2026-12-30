<script setup lang="ts">
// The materials of the world as samples in a row, all at one scale: each picture is a piece of wall
// 10 cm high, as the dimension beside the first one says. A press selects a material (the 3D view
// marks what wears it) and offers it to the things that were selected before; two presses open it for
// change; dragged onto a wall it is given to the wall, or to all that are selected if the wall is one
// of them (WorldPlate.vue takes it: dragging selects nothing).
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { Id, Material } from '../../../experiment/types.ts'
import { ref as refOf } from '../../core/refs.ts'
import { useDesigner, useFiles } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Empty from '../../../ui/parts/Empty.vue'
import Icon from '../../../ui/parts/Icon.vue'
import Menu from '../../../ui/parts/Menu.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { vTip } from '../../../ui/tip.ts'
import { useSize } from '../size.ts'
import { aimName, useAim } from './aim.ts'
import ImageDialog from './ImageDialog.vue'
import { MATERIAL_DATA, useMaterialActions } from './materialActions.ts'
import { useLooks } from './patternEdit.ts'
import SurfacePicture from './SurfacePicture.vue'
import { holdsImages, MOST_MB, readImages } from './takeImages.ts'
import type { TakenImage } from './takeImages.ts'
import { describeLook, detailsOf } from './words.ts'
import { countWearers, unusedIn, wearersOf } from './surfaces.ts'
import { vWhole } from '../../../ui/whole.ts'

/** What a sample shows, cm. */
const [WIDE, HIGH] = [14, 10]

const ui = useDesigner()
const { chooseImages } = useFiles()
const { bench, model } = ui
const looks = useLooks()
const aim = useAim()
const actions = useMaterialActions()

const size = useSize(useTemplateRef<HTMLElement>('body'))
/** Pixels per cm: samples as large as the tray allows, the words beside them where it is low. */
const layout = computed(() => {
  const { width, height } = size.value, isNarrow = width < 640
  return height < 126 ? { perCm: 5, beside: true, isNarrow } : { perCm: height < 158 || isNarrow ? 7 : 10, beside: false, isNarrow }
})

interface Sample {
  id: Id
  material: Material
  uses: number
  selected: boolean
}
const samples = computed((): Sample[] => {
  const uses = countWearers(ui.world.value)
  return Object.entries(ui.world.value.materials ?? {}).map(([id, material]) =>
    ({ id, material, uses: uses.get(id) ?? 0, selected: ui.selection.value.includes(refOf('material', id)) }))
})
/** What "Remove unused" takes away; a texture is not seen in the tray, so the button names it. */
const unused = computed(() => {
  const { materials, textures } = unusedIn(ui.world.value)
  return [...materials, ...textures.map(id => `the texture ${id}`)]
})
const unusedWords = computed(() => {
  const more = unused.value.length - 6
  return `Nothing uses: ${unused.value.slice(0, 6).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
})
/** Whether everything aimed at wears it already. */
const worn = (id: Id) => {
  const wearers = new Set(wearersOf(ui.world.value, id).map(w => w.ref))
  return aim.value.every(ref => wearers.has(ref))
}

// ---- as a list box ----
const list = useTemplateRef<HTMLElement>('list')
const active = computed(() => samples.value.find(s => s.selected)?.id ?? null)
const choose = (id: Id) => model.doc.select([refOf('material', id)])
// Chosen here, in the list on the left or just made: it is brought into view
watch(active, async (id) => {
  await nextTick()
  if (id) list.value?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
}, { immediate: true, flush: 'post' })
/** How many samples a step up or down passes; 0 when all stand in one row. */
const perRow = () => {
  const cards = [...list.value?.querySelectorAll<HTMLElement>('.sample') ?? []]
  return Math.max(0, cards.findIndex(card => card.offsetTop > cards[0]!.offsetTop))
}
function onKey(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const all = samples.value
  const at = all.findIndex(s => s.id === active.value)
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow(), ArrowUp: -perRow() }[event.key]
  if (step !== undefined) choose(all[at < 0 ? 0 : Math.max(0, Math.min(all.length - 1, at + step))]!.id)
  else if (event.key === 'Home') choose(all[0]!.id)
  else if (event.key === 'End') choose(all.at(-1)!.id)
  else if (event.key === 'Enter' && active.value) actions.change(active.value)
  else if (event.key === ' ' && active.value) give(active.value)
  else if ((event.key === 'Delete' || event.key === 'Backspace') && active.value) actions.remove(active.value)
  else return
  event.preventDefault()
  event.stopPropagation()
}
function give(id: Id): void {
  if (aim.value.length) ui.setMaterial(aim.value, id)
  else ui.notify('Select something in the world first, or drag the material onto it')
}

function onDragStart(event: DragEvent, id: Id): void {
  event.dataTransfer!.setData(MATERIAL_DATA, id)
  event.dataTransfer!.effectAllowed = 'copy'
  const picture = (event.currentTarget as HTMLElement).querySelector('.surface')
  if (picture) event.dataTransfer!.setDragImage(picture, 20, 20)
}

const menu = ref<{ at: { x: number, y: number }, items: MenuItem[] } | null>(null)
function openMenu(event: MouseEvent, sample: Sample): void {
  choose(sample.id)
  menu.value = { at: { x: event.clientX, y: event.clientY }, items: actions.menu(sample.id) }
}

// ---- new ones ----
const images = ref<TakenImage[] | null>(null)
const takeFile = async () => {
  const taken = await chooseImages()
  if (taken.length) images.value = taken
}
const NEW = [
  { icon: 'paint-bucket', label: 'Plain colour', run: () => actions.addColour() },
  { icon: 'grid-nine', label: 'Pattern', run: () => { bench.dialog = { name: 'pattern' } } },
  { icon: 'image', label: 'Image from a file', tip: 'PNG, JPEG or WebP. Images can also be dropped here', run: takeFile },
]
const over = ref(false)
function onDragOver(event: DragEvent): void {
  if (!holdsImages(event.dataTransfer)) return
  event.preventDefault()
  event.dataTransfer!.dropEffect = 'copy'
  over.value = true
}
async function onDrop(event: DragEvent): Promise<void> {
  over.value = false
  const files = [...event.dataTransfer?.files ?? []]
  if (!files.length || files.some(file => /\.json$/i.test(file.name))) return
  event.preventDefault()
  const { images: taken, others, large } = await readImages(files)
  if (others.length) ui.notify(`${others.join(', ')}: not a PNG, JPEG or WebP image`, { tone: 'bad' })
  if (large.length) ui.notify(`${large.join(', ')}: larger than ${MOST_MB} MB`, { tone: 'bad' })
  if (taken.length) images.value = taken
}
</script>

<template>
  <div
    ref="body" class="materials" :class="{ 'is-over': over, 'is-beside': layout.beside, 'is-narrow': layout.isNarrow }"
    :style="{ '--wide': `${WIDE * layout.perCm}px`, '--high': `${HIGH * layout.perCm}px` }"
    @dragover="onDragOver" @dragleave.self="over = false" @drop="onDrop"
  >
    <div v-if="samples.length" class="materials__samples scroll">
      <svg class="materials__scale" width="30" :height="HIGH * layout.perCm + 2" aria-hidden="true">
        <path :d="`M22.5 1V${HIGH * layout.perCm + 1}M18.5 5l8-8M18.5 ${HIGH * layout.perCm + 5}l8-8`" />
        <text :transform="`translate(15 ${HIGH * layout.perCm / 2 + 1}) rotate(-90)`" text-anchor="middle">{{ HIGH }} cm</text>
      </svg>
      <div
        ref="list" class="materials__list" role="listbox" tabindex="0" aria-label="Materials"
        :aria-activedescendant="active ? `sample-${active}` : undefined" @keydown="onKey"
      >
        <div
          v-for="sample in samples" :id="`sample-${sample.id}`" :key="sample.id" :data-id="sample.id" class="sample" role="option"
          draggable="true" :class="{ 'is-selected': sample.selected, 'is-unused': !sample.uses }" :aria-selected="sample.selected"
          @click="choose(sample.id)" @dblclick="actions.change(sample.id)" @contextmenu.prevent.stop="openMenu($event, sample)"
          @dragstart="onDragStart($event, sample.id)"
        >
          <SurfacePicture
            v-tip="detailsOf(looks.of(sample.id), sample.material.color)" class="sample__picture" :look="looks.of(sample.id)"
            :tint="sample.material.color" :opacity="sample.material.opacity"
            :width="WIDE * layout.perCm" :height="HIGH * layout.perCm" :per-cm="layout.perCm" lazy
          />
          <div class="sample__words">
            <span v-whole class="sample__name">{{ sample.id }}</span>
            <span v-tip="sample.uses === 1 ? 'One thing wears it' : `${sample.uses || 'No'} things wear it`" class="sample__uses">
              {{ sample.uses || 'not used' }}
            </span>
            <button
              v-if="sample.selected && aim.length && !worn(sample.id)" v-whole type="button" class="sample__give link"
              @dblclick.stop @click.stop="give(sample.id)"
            >
              Give it to {{ aimName(aim) }}
            </button>
            <span v-else class="sample__light">
              {{ sample.selected && aim.length ? `on ${aimName(aim)}` : describeLook(looks.of(sample.id), sample.material.color) }}
            </span>
          </div>
        </div>
      </div>
    </div>
    <Empty v-else title="No materials yet" class="materials__empty">
      A material says how a surface looks: one colour, a pattern or an image. What wears none is plain white.
      <template #actions>
        <Button v-for="it in NEW" :key="it.label" :icon="it.icon" @click="it.run()">{{ it.label }}</Button>
      </template>
    </Empty>
    <aside v-if="samples.length" class="materials__side scroll">
      <h3 class="materials__title">New</h3>
      <button v-for="it in NEW" :key="it.label" v-tip="it.tip" type="button" class="materials__action" @click="it.run()">
        <Icon :name="it.icon" />{{ it.label }}
      </button>
      <button
        v-if="unused.length" v-tip="unusedWords" type="button" class="materials__action is-apart" @click="actions.dropUnused()"
      >
        <Icon name="trash" />Remove {{ unused.length }} unused
      </button>
    </aside>
    <Menu v-if="menu" :items="menu.items" :anchor="menu.at" label="Material" @close="menu = null" />
    <ImageDialog v-if="images" :images="images" @close="images = null" />
  </div>
</template>

<style scoped>
.materials { position: relative; flex: 1; display: flex; min-width: 0; min-height: 0; }
.materials.is-over::after {
  content: 'Drop the image to add it'; position: absolute; inset: 0 4px 4px; z-index: 2; display: grid; place-items: center;
  border: 1px solid var(--blue); background: var(--blue-wash); color: var(--blue);
}
.materials__samples { position: relative; flex: 1; min-width: 0; padding: 7px 12px 6px 46px; }
.materials__scale { position: absolute; left: 14px; top: 9px; overflow: visible; }
.materials__scale path { fill: none; stroke: var(--tick); }
.materials__scale text { font: var(--regular) var(--text-note)/1 var(--mono); fill: var(--ink-3); }
.materials__list { display: flex; flex-wrap: wrap; gap: 10px 16px; padding: 3px; margin: 0 -3px; outline: none; }
.sample { width: var(--wide); }
.sample__picture { transition: box-shadow var(--quick) var(--ease); }
.sample:hover .sample__picture { box-shadow: 0 0 0 1px var(--ink-3); }
.sample.is-selected .sample__picture { box-shadow: 0 0 0 1px var(--plate), 0 0 0 3px var(--blue); }
.materials__list:focus-visible .sample.is-selected .sample__picture { box-shadow: 0 0 0 1px var(--plate), 0 0 0 4px var(--blue); }
.materials__list:focus-visible:not(:has(.is-selected)) { outline: 2px solid var(--blue); border-radius: var(--radius-s); }
.sample__words {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 0 8px; padding-top: 5px;
  font-size: var(--text-label); line-height: 17px;
}
.sample__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }
.sample__uses { font: var(--regular) var(--text-note)/17px var(--mono); color: var(--ink-3); white-space: nowrap; }
.sample__light, .sample__give {
  grid-column: 1 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-3); text-align: left;
}
.sample__give { color: var(--blue); }
.sample.is-selected .sample__name { color: var(--blue); font-weight: var(--medium); }
.sample.is-unused .sample__name, .sample.is-unused .sample__uses { color: var(--ink-3); font-style: italic; }
.sample.is-unused .sample__uses { font-family: var(--sans); }
.sample.is-unused:not(:hover, .is-selected) .sample__picture { opacity: 0.55; }
.is-beside .sample { display: flex; gap: 10px; width: 188px; }
.is-beside .sample__words { flex: 1; min-width: 0; align-content: center; padding: 0; }
.materials__empty { padding: 14px 20px; max-width: 520px; }
.materials__side { flex: none; width: 184px; padding: 6px 8px 8px 12px; border-left: 1px solid var(--rule); }
.is-narrow .materials__side { width: 160px; padding-left: 6px; }
.is-beside .materials__side .materials__title { display: none; }
.materials__title { padding: 0 8px; font-weight: var(--semibold); line-height: 22px; color: var(--ink); }
.materials__action {
  display: flex; align-items: center; gap: 8px; width: 100%; height: 26px; padding: 0 8px; border-radius: var(--radius-m);
  font-size: var(--text-label); color: var(--ink-2); white-space: nowrap;
}
.materials__action .icon { color: var(--ink-3); }
.materials__action:hover { background: var(--wash); color: var(--ink); }
.materials__action.is-apart { margin-top: 8px; }
</style>
