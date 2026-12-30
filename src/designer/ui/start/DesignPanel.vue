<script setup lang="ts">
// A chosen design, laid open: its picture and the animal's view, what it is good for, the plan of every
// world with its lengths, and the button that opens it. The plans are drawn from the experiment file
// itself, so they show what will open.
import { computed, ref, shallowRef, watch } from 'vue'
import { readExperiment } from '../../../experiment/index.ts'
import type { ExperimentFile } from '../../../experiment/types.ts'
import type { PlanDrawing } from '../../analysis/index.ts'
import type { GalleryEntry } from '../../gallery/index.ts'
import Button from '../../../ui/parts/Button.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Row from '../../../ui/parts/Row.vue'
import Words from '../../../ui/parts/Words.vue'
import { LOOKS, sizeText } from './designs.ts'
import type { DesignLook } from './designs.ts'
import { drawingsOf } from './plans.ts'
import PlanView from './PlanView.vue'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{ design: GalleryEntry, opening: boolean }>()
const emit = defineEmits<{ open: [], close: [] }>()

const look = ref<DesignLook>('picture')
/** Pictures that have arrived, and those that are missing: without one there is nothing to choose, without both no frame. */
const there = ref(new Set<string>())
const missing = ref(new Set<string>())
const kinds = computed(() => LOOKS.map(({ value }) => value).filter(kind => !missing.value.has(props.design[kind])))
const shown = computed(() => kinds.value.length === 1 ? kinds.value[0] : look.value)
const file = shallowRef<ExperimentFile | null>(null)
const failed = ref('')
let asked = 0
watch(() => props.design.file, async (url) => {
  const mine = ++asked
  file.value = null
  failed.value = ''
  try {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const read = readExperiment(await response.text())
    if (mine !== asked) return
    file.value = read.file
    if (!read.file) failed.value = 'Its file cannot be read.'
  } catch {
    if (mine === asked) failed.value = 'Its file is not there.'
  }
}, { immediate: true })

const worlds = computed((): Array<{ name: string, drawing: PlanDrawing | null, first: boolean }> => {
  if (!file.value) return []
  const drawings = drawingsOf(file.value), names = Object.keys(file.value.worlds), first = file.value.initialWorld
  return [first, ...names.filter(name => name !== first)].filter(name => names.includes(name))
    .map(name => ({ name, drawing: drawings[name] ?? null, first: name === first }))
})
const states = computed(() => Object.keys(file.value?.task?.stateMachine.states ?? {}).length)
</script>

<template>
  <aside class="panel" :aria-label="design.title">
    <div v-if="kinds.length" class="panel__frame">
      <img
        v-for="kind in kinds" :key="design[kind]" :src="design[kind]" alt="" draggable="false"
        class="panel__picture" :class="{ 'is-shown': kind === shown && there.has(design[kind]) }"
        @load="there.add(design[kind])" @error="missing.add(design[kind])"
      >
    </div>
    <!-- Another design begins at its top -->
    <div :key="design.id" class="panel__body scroll">
      <Words
        v-if="kinds.length === 2" :value="look" :options="LOOKS" label="Picture" class="panel__looks"
        @change="value => { look = value }"
      />
      <div class="panel__text" :class="{ 'is-first': !kinds.length }">
        <h2 class="panel__name">{{ design.title }}</h2>
        <p class="panel__lead">{{ design.lead }}</p>
        <p class="panel__about">{{ design.about }}</p>
        <Row label="Size" class="panel__row"><span class="mono">{{ sizeText(design.size) }}</span></Row>
        <Row v-if="design.worlds > 1" label="Worlds" class="panel__row"><span class="mono">{{ design.worlds }}</span></Row>
        <Row v-if="design.switching" label="Switching" class="panel__row">
          <span v-whole class="panel__words clip">{{ design.switching }}</span>
        </Row>
        <Row v-if="states" label="Task" class="panel__row">
          <span class="mono">{{ states }}</span><span class="panel__unit">{{ states === 1 ? 'state' : 'states' }}</span>
        </Row>
      </div>
      <figure v-for="world in worlds" :key="world.name" class="panel__plan">
        <figcaption v-if="worlds.length > 1" class="panel__world">
          <span v-whole class="clip">{{ world.name }}</span><span v-if="world.first">sessions start here</span>
        </figcaption>
        <!-- The lengths of the plan give its scale already -->
        <PlanView
          v-if="world.drawing" :drawing="world.drawing" :most="worlds.length > 1 ? 0.7 : 0.8"
          :bar="!world.drawing.dimensions.length"
        />
        <p v-else class="quiet">This world has nothing to draw.</p>
      </figure>
      <p v-if="failed" class="panel__failed">{{ failed }}</p>
    </div>
    <footer class="panel__foot">
      <Button
        kind="primary" :busy="opening" :disabled="!!failed" class="panel__open" @click="emit('open')"
        :tip="{ text: 'A copy opens; the design itself stays as it is', keys: 'Enter', side: 'top' }"
      >
        Open this design
      </Button>
    </footer>
    <IconButton icon="x" label="Close" keys="Escape" class="panel__close" @click="emit('close')" />
  </aside>
</template>

<style scoped src="./panel.css" />
<style scoped>
.panel__frame {
  position: relative; flex: none; overflow: hidden; aspect-ratio: 16 / 10; max-height: 40vh; background: var(--wash);
}
.panel__picture {
  position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0;
  transition: opacity var(--slow) var(--ease);
}
.panel__picture.is-shown { opacity: 1; }
.panel__looks { padding: 6px calc(var(--edge) - 8px) 0; }
/* Without a picture the name stands beside the button that closes the panel */
.panel__text.is-first .panel__name { padding-right: 32px; }
.panel__about { margin: 8px 0 16px; line-height: 20px; text-wrap: pretty; }
.panel__words { color: var(--ink); }
.panel__unit { padding-left: 6px; font-size: var(--text-label); color: var(--ink-3); }
.panel__plan { --paper: var(--page); margin-top: 16px; }
.panel__world {
  display: flex; justify-content: space-between; gap: 12px; padding: 0 var(--edge); font-size: var(--text-label);
  color: var(--ink-3);
}
.panel__world .clip { font: var(--medium) var(--text-label)/20px var(--mono); color: var(--ink); }
.panel__failed { padding: 16px var(--edge); color: var(--red); }
</style>
