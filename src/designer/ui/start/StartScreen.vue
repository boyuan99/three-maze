<script setup lang="ts">
// The first page, as the title page of a book: on the left the work at hand, in the middle what one
// can begin with, ready-made designs in pictures and the mazes one can build as plans at one scale. A
// chosen one is laid open at the right; the page keeps the plate that was pressed where it is.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { plural } from '../../core/words.ts'
import { emptyExperiment } from '../../core/worlds.ts'
import type { GalleryEntry } from '../../gallery/index.ts'
import { readGallery } from '../../gallery/index.ts'
import { defaultValues, generatorById, GENERATORS } from '../../generators/index.ts'
import type { Generator, ParameterValue, ParameterValues } from '../../generators/index.ts'
import { useDesigner, useFiles } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Empty from '../../../ui/parts/Empty.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Words from '../../../ui/parts/Words.vue'
import DesignPanel from './DesignPanel.vue'
import DesignPlates from './DesignPlates.vue'
import { familiesOf, findDesigns, LOOKS } from './designs.ts'
import type { DesignLook, Family } from './designs.ts'
import { buildForm } from './form.ts'
import { newExperiment } from './make.ts'
import MazePanel from './MazePanel.vue'
import MazePlates from './MazePlates.vue'
import type { Atlas } from './plans.ts'
import StartContents from './StartContents.vue'

const ui = useDesigner()
const files = useFiles()
const { bench } = ui
const framed = !!window.electron?.designer

// ---- designs ----
const entries = shallowRef<readonly GalleryEntry[]>([])
const family = ref<Family>('All')
const query = ref('')
const look = ref<DesignLook>('picture')
const families = computed(() => familiesOf(entries.value).map(({ family: value, count }) =>
  ({ value, label: value, tip: plural(count, 'design') })))
const found = computed(() => findDesigns(entries.value, family.value, query.value))
const count = computed(() => {
  const { length: all } = entries.value, { length: some } = found.value
  return some === all ? String(all) : `${some} of ${all}`
})
const search = ref<HTMLInputElement | null>(null)
/** The page appears whole: designs that arrive a moment later would push the plans away under the pointer. */
const ready = ref(false)
onMounted(async () => {
  entries.value = await readGallery()
  ready.value = true
})

// ---- the chosen one ----
type Chosen = { kind: 'design' | 'maze', id: string }
const chosen = shallowRef<Chosen | null>(null)
const design = computed(() => entries.value.find(({ id }) => chosen.value?.kind === 'design' && chosen.value.id === id) ?? null)
const generator = computed(() => chosen.value?.kind === 'maze' ? generatorById(chosen.value.id) : null)
const page = ref<HTMLElement | null>(null)

/** The plate that the press before this one has chosen. */
let pressed: Chosen | null = null
let doubled = false
/**
 * A double press opens the plate. Its first press may have moved another one, or the panel, under the
 * pointer, so the second is heard as it goes down: what lies there now may make no click of it.
 */
function onPress(event: MouseEvent): void {
  const plate = event.detail === 2 ? pressed : null
  pressed = null
  doubled = !!plate
  if (!plate) return
  event.stopPropagation()
  void (plate.kind === 'design' ? open(plate.id) : make(plate.id))
}
/** The click that follows, wherever it lands, means nothing more. */
function onClick(event: MouseEvent): void {
  if (doubled) event.stopPropagation()
  doubled = false
}

/** Opens the panel for a plate, or closes it, without moving the plate away under the pointer. */
async function choose(next: Chosen | null): Promise<void> {
  pressed = next
  const about = next ?? chosen.value
  const plate = () => page.value?.querySelector<HTMLElement>(`[data-id="${about?.id}"]`) ?? null
  const before = plate()?.getBoundingClientRect().top, wasInside = !!document.activeElement?.closest('.start__panel')
  chosen.value = next
  await nextTick()
  const after = plate()
  if (before !== undefined && after) page.value!.scrollTop += after.getBoundingClientRect().top - before
  if (next) after?.scrollIntoView({ block: 'nearest' })
  // The keyboard goes back from a closed panel to the plate it was about
  else if (wasInside) after?.focus({ preventScroll: true })
}

// ---- opening and making ----
const opening = ref(false)
/** One at a time: a second press while something opens means nothing. */
async function once(work: () => Promise<unknown>): Promise<void> {
  if (opening.value) return
  opening.value = true
  try {
    await work()
  } finally {
    opening.value = false
  }
}
const open = (id: string) => once(() => files.openExample(entries.value.find(entry => entry.id === id)!.file))
/** What was typed for each maze stays while one looks at another. */
const typed = shallowReactive(new Map<string, ParameterValues>())
const valuesOf = (maze: Generator) => typed.get(maze.id) ?? defaultValues(maze)
const values = computed(() => generator.value && valuesOf(generator.value))
const set = (key: string, value: ParameterValue) => typed.set(generator.value!.id, { ...values.value, [key]: value })
const make = (id: string) => once(async () => {
  const maze = generatorById(id), used = valuesOf(maze), { scene } = buildForm(maze, used)
  if (!scene) return
  const { file, options } = newExperiment(maze, used, scene)
  await files.create(file, options)
})
const makeEmpty = () => files.create(emptyExperiment())
function larger(): void {
  const { id } = generator.value!
  bench.dialog = { name: 'generator', generator: id, values: typed.get(id), mode: 'new' }
}

// ---- the page ----
const mazes = GENERATORS.filter(({ kind }) => kind === 'maze').length
const bar = ref<Atlas['bar'] | null>(null)
/** The scale bar over the plans, with a tick at every fifth of it. */
const barPath = computed(() => {
  const { width } = bar.value!, ticks = [1, 2, 3, 4].map(i => `M${Math.round(width * i / 5) + 0.5} 3V7.5`)
  return `M.5 0V7.5H${width + 0.5}V0${ticks.join('')}`
})
/** The places under the titles of the two chapters: the titles themselves stay at an edge, always in view. */
const designs = ref<HTMLElement | null>(null)
const build = ref<HTMLElement | null>(null)
function toBuild(): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  build.value?.scrollIntoView({ behavior: still ? 'auto' : 'smooth' })
  page.value?.querySelector<HTMLElement>('.maze')?.focus({ preventScroll: true })
}
// What was found begins at the top, also for somebody who had scrolled down among all designs
watch([family, query], async () => {
  await nextTick()
  const { value: first } = designs, { value: el } = page
  if (first && el && first.getBoundingClientRect().top < el.getBoundingClientRect().top + 48) first.scrollIntoView()
})

function onKey(event: KeyboardEvent): void {
  if (bench.dialog || bench.palette || ui.question.value || event.defaultPrevented) return
  if (event.key === 'Escape' && chosen.value) {
    if (document.activeElement === search.value) return
    void choose(null)
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && entries.value.length) {
    search.value?.focus()
    search.value?.select()
  } else return
  event.preventDefault()
}
function searchKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  if (query.value) query.value = ''
  else search.value?.blur()
}

// A file held over the window: say that it may be let go anywhere (DesignerApp.vue opens it)
const dropping = ref(0)
const holdsFile = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files')
const onEnter = (event: DragEvent) => { if (holdsFile(event)) dropping.value++ }
const onLeave = (event: DragEvent) => { if (holdsFile(event)) dropping.value = Math.max(0, dropping.value - 1) }
const onDrop = () => { dropping.value = 0 }
onMounted(() => {
  addEventListener('keydown', onKey)
  addEventListener('dragenter', onEnter)
  addEventListener('dragleave', onLeave)
  addEventListener('drop', onDrop, true)
})
onBeforeUnmount(() => {
  removeEventListener('keydown', onKey)
  removeEventListener('dragenter', onEnter)
  removeEventListener('dragleave', onLeave)
  removeEventListener('drop', onDrop, true)
})
</script>

<template>
  <div class="start" :class="{ 'has-panel': chosen, 'is-framed': framed, 'has-designs': entries.length }"
    @mousedown.capture="onPress" @click.capture="onClick"
  >
    <StartContents class="start__side" @empty="makeEmpty" />
    <div class="start__middle">
      <div v-if="framed" class="start__window" />
      <main ref="page" class="start__page scroll"><div v-if="ready" class="start__content">
        <header class="start__head">
          <h1 class="start__title">New experiment</h1>
          <p v-if="entries.length" class="start__lead">
            Open a ready-made design, or <button type="button" class="link" @click="toBuild">build your own</button>
            from its lengths. Everything can be changed afterwards.
          </p>
          <p v-else class="start__lead">Begin with a plan. Every length, wall and zone can be changed afterwards.</p>
        </header>
        <template v-if="entries.length">
          <div class="chapter">
            <h2 class="chapter__title">Ready-made designs<span class="chapter__count">{{ count }}</span></h2>
            <template v-if="families.length > 2">
              <Words
                :value="family" :options="families" label="Family" class="chapter__families"
                @change="value => { family = value }"
              />
              <span class="chapter__family">
                <Picker :value="family" :options="families" label="Family" align="left" @change="value => { family = value }" />
              </span>
            </template>
            <span class="chapter__push" />
            <Words :value="look" :options="LOOKS" label="Pictures" class="chapter__look" @change="value => { look = value }" />
            <IconButton
              icon="paw-print" label="Show what the animal sees" :on="look === 'view'" class="chapter__eye"
              @click="look = look === 'view' ? 'picture' : 'view'"
            />
            <label class="search">
              <Icon name="magnifying-glass" :size="14" />
              <input
                ref="search" v-model="query" class="search__field" placeholder="Find" aria-label="Find a design"
                spellcheck="false" autocomplete="off" @keydown="searchKey"
              >
            </label>
          </div>
          <div ref="designs" class="start__under" />
          <DesignPlates
            v-if="found.length" :designs="found" :chosen="design?.id ?? null" :look="look" class="start__plates"
            @choose="id => choose({ kind: 'design', id })" @open="open"
          />
          <Empty v-else title="No design matches" class="start__plates">
            Try another word, or look in all families.
            <template #actions><Button @click="query = ''; family = 'All'">Show all {{ entries.length }}</Button></template>
          </Empty>
        </template>
        <div class="chapter is-build">
          <!-- At the lower edge it leads down to them; the keyboard has the link above -->
          <h2 class="chapter__title">
            <button type="button" class="chapter__go" tabindex="-1" @click="toBuild">
              Build your own<span class="chapter__count">{{ mazes }}</span>
            </button>
          </h2>
          <span class="chapter__push" />
          <span v-if="bar" class="scale" :aria-label="`Scale: ${bar.cm} cm`">
            <svg :width="bar.width + 1" height="8" aria-hidden="true"><path :d="barPath" /></svg>{{ bar.cm }} cm
          </span>
        </div>
        <div ref="build" class="start__under" />
        <MazePlates
          :chosen="generator?.id ?? null" :most="280" follow class="start__plates"
          @choose="id => choose({ kind: 'maze', id })" @make="make" @scale="value => { bar = value }"
        />
      </div></main>
    </div>
    <DesignPanel
      v-if="design" :design="design" :opening="opening" class="start__panel" @open="open(design.id)" @close="choose(null)"
    />
    <MazePanel
      v-else-if="generator" :generator="generator" :values="values!" :changed="typed.has(generator.id)"
      class="start__panel" @change="set" @reset="typed.delete(generator.id)" @make="make(generator.id)" @close="choose(null)"
      @larger="larger"
    />
    <div v-if="dropping" class="start__drop"><p>Let it go to open it</p></div>
  </div>
</template>

<style scoped>
.start {
  --side: 304px; --sheet-width: 400px; --edge: 72px; display: grid; grid-template-columns: var(--side) minmax(0, 1fr);
  height: 100%; background: var(--plate);
}
.start.has-panel { grid-template-columns: var(--side) minmax(0, 1fr) var(--sheet-width); }
.has-panel { --edge: 48px; }
.start.is-framed { --window: 43px; }
.start__middle { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--plate); }
/* The window's own buttons lie over the upper edge; the rest of it moves the window */
.start__window { flex: none; height: 43px; -webkit-app-region: drag; }
.start__page { flex: 1; min-height: 0; }
.start__content { container-type: inline-size; max-width: 1960px; margin: 0 auto; padding: 0 var(--edge) 72px; }
.start__head { padding: 68px 0 28px; }
.is-framed .start__head { padding-top: 25px; }
.start__title {
  margin-left: -2px; font: 400 clamp(48px, 4.4vw, var(--text-title))/1 var(--serif); letter-spacing: -0.02em;
  color: var(--ink);
}
.start__lead { margin-top: 14px; font-size: var(--text-lead); line-height: 22px; color: var(--ink-3); }
.chapter {
  position: sticky; z-index: 2; top: 0; display: flex; align-items: center; gap: 24px; height: 48px;
  margin: 0 calc(-1 * var(--edge)); padding: 0 var(--edge); background: var(--plate);
}
/* The next chapter's title waits at the lower edge until one gets there */
.chapter.is-build { bottom: 0; container-type: scroll-state; }
@container scroll-state(stuck: bottom) {
  .chapter.is-build::after { top: 0; bottom: auto; background: var(--rule); }
}
.has-designs .chapter.is-build { margin-top: 56px; }
.chapter::after {
  content: ''; position: absolute; left: var(--edge); right: var(--edge); bottom: 0; height: 1px;
  background: var(--rule-firm);
}
.chapter__title { flex: none; font-size: var(--text-lead); font-weight: var(--semibold); color: var(--ink); }
.chapter__go:hover { color: var(--blue); }
/* As wide as '26 of 26': the families stay under the pointer that goes through them */
.chapter__count {
  display: inline-block; min-width: calc(8ch + 8px); padding-left: 8px; font: var(--regular) var(--text-note)/20px var(--mono);
  color: var(--ink-3);
}
.chapter__push { flex: 1; }
.chapter__families, .chapter__look { flex: none; }
.search {
  display: flex; align-items: center; gap: 8px; flex: 0 1 152px; min-width: 88px; height: 28px; padding: 0 8px;
  border-radius: var(--radius-m); background: var(--wash); color: var(--ink-3); cursor: text;
}
.search:hover { color: var(--ink); }
.search:focus-within { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); }
.search__field { flex: 1; min-width: 0; color: var(--ink); outline: none; }
.search__field:focus-visible { outline: none; }
.start__plates { margin-top: 24px; }
/* As far below the upper edge as a chapter's title is high */
.start__under { scroll-margin-top: 48px; }
.scale {
  display: flex; align-items: flex-end; flex: none; gap: 10px; font: var(--regular) var(--text-note)/12px var(--mono);
  color: var(--ink-3);
}
.scale path { fill: none; stroke: var(--tick); }
.start__drop {
  position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; background: var(--veil); pointer-events: none;
  box-shadow: inset 0 0 0 2px var(--blue);
}
.start__drop p { font: 400 var(--text-dialog)/32px var(--serif); color: var(--blue); }

/* Less room, first beside an open panel: the switches fold into smaller ones */
.chapter__eye, .chapter__family { display: none; }
@container (max-width: 1240px) {
  .chapter { gap: 10px; }
  .search { min-width: 80px; }
  .chapter__look { display: none; }
  .chapter__eye { display: grid; }
}
@container (max-width: 980px) {
  .chapter__families { display: none; }
  .chapter__family { display: inline-flex; flex: none; }
}
@container (max-width: 460px) {
  .chapter__count, .chapter__eye { display: none; }
}

@media (min-width: 1900px) { .start { --side: 336px; --sheet-width: 480px; --plate-width: 340px; --edge: 96px; } }
@media (max-width: 1400px) {
  .start { --side: 264px; --sheet-width: 360px; --edge: 40px; }
  .has-panel { --edge: 32px; --plate-width: 250px; }
}
@media (max-width: 1100px) { .start { --side: 232px; --sheet-width: 340px; --edge: 28px; } }
/* Too narrow for three columns: an open panel takes the place of the column at the left */
@media (max-width: 980px) {
  .start.has-panel { grid-template-columns: minmax(0, 1fr) var(--sheet-width); }
  .has-panel .start__side { display: none; }
}
</style>
