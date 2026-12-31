<script setup lang="ts">
// The editor of a drawn sky beside its panorama: where to begin, the four colours of sky and ground,
// what stands in it, and the numbers of the thing that is chosen. Directions are as seen from the
// start; each landmark says whether the walls let the animal see it (./skyThings.ts).
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import type { Color } from '../../../experiment/types.ts'
import { CUE_SHAPES, CUE_SKIES } from '../../skies/index.ts'
import type { CueSky, SkyCue } from '../../skies/index.ts'
import ColorInput from '../parts/ColorInput.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import { vTip } from '../../../ui/tip.ts'
import CueGlyph from './CueGlyph.vue'
import { THUMB, thumbsOfPresets } from './skyPictures.ts'
import {
  azimuthFor, CUE_LIMITS, directionFromStart, lifted, presetOf, sameThing, seenFrom, SHAPE_NAMES, thingsIn, withCue, withLandmark,
  withMountains, without, withStars,
} from './skyThings.ts'
import type { SkyThing, SkyView } from './skyThings.ts'

const props = defineProps<{
  sky: CueSky
  chosen: SkyThing | null
  view: SkyView
  used: readonly Color[]
}>()
const emit = defineEmits<{
  change: [sky: CueSky]
  /** A field is being dragged, or let go. */
  gesture: [step: 'start' | 'end' | 'cancel']
  choose: [thing: SkyThing | null]
  preset: [id: string]
}>()

/** Listeners of a field: every value makes another sky, also while it is dragged. */
function field<T>(make: (sky: CueSky, value: T) => CueSky) {
  const change = (value: T) => emit('change', make(props.sky, value))
  const tell = (step: 'start' | 'end' | 'cancel') => () => emit('gesture', step)
  return { change, move: change, start: tell('start'), end: tell('end'), cancel: tell('cancel') }
}
const COLOURS = [
  { key: 'zenith', label: 'Straight up' }, { key: 'horizon', label: 'Over the horizon' }, { key: 'ground', label: 'Under it' },
  { key: 'nadir', label: 'Straight down' },
] as const
const setColour = (key: (typeof COLOURS)[number]['key']) => field<Color>((sky, color) => ({ ...sky, [key]: color }))
/** A value of the mountains or of the stars. */
const setIn = <T>(thing: 'skyline' | 'stars', key: string) =>
  field<T>((sky, value) => ({ ...sky, [thing]: { ...sky[thing]!, [key]: value } }))

const thumbs = thumbsOfPresets()
const preset = computed(() => presetOf(props.sky))
const presets = useTemplateRef<HTMLElement>('presets')
watch(preset, async () => {
  await nextTick()
  presets.value?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}, { immediate: true, flush: 'post' })
const things = computed(() => thingsIn(props.sky, props.view))
const raised = computed(() => lifted(props.sky, props.view))
const hidden = computed(() => things.value.filter(it => it.thing.kind === 'cue' && it.seen !== 'whole').length)
const HIDDEN = { whole: 'seen from the start', part: 'partly hidden', none: 'hidden' } as const
const WHY = {
  part: 'From the start the walls hide a part of it.', none: 'From the start the walls hide it. Set it higher, or turn the sky.',
} as const
const SHAPE_OPTIONS = CUE_SHAPES.map(shape => ({ value: shape, label: SHAPE_NAMES[shape] }))
const WHERE = [{ value: false, label: 'Over the horizon' }, { value: true, label: 'Everywhere' }]

function add(next: CueSky, thing: SkyThing): void {
  emit('change', next)
  emit('choose', thing)
}
const addMenu = computed((): MenuItem[] => [
  { title: 'A landmark' },
  ...CUE_SHAPES.map(shape => ({
    label: SHAPE_NAMES[shape], run: () => add(withLandmark(props.sky, shape, props.view), { kind: 'cue', index: props.sky.cues.length }),
  })),
  'rule',
  { label: 'Mountains', icon: 'mountains', disabled: !!props.sky.skyline, run: () => add(withMountains(props.sky), { kind: 'skyline' }) },
  { label: 'Stars', icon: 'star', disabled: !!props.sky.stars, run: () => add(withStars(props.sky), { kind: 'stars' }) },
])
function remove(thing: SkyThing): void {
  emit('change', without(props.sky, thing))
  emit('choose', null)
}

// ---- the chosen one ----
const index = computed(() => props.chosen?.kind === 'cue' ? props.chosen.index : -1)
const cue = computed(() => props.sky.cues[index.value] ?? null)
const setCue = <K extends keyof SkyCue>(key: K) => field<SkyCue[K]>((sky, value) => withCue(sky, index.value, { [key]: value }))
const setDirection = field<number>((sky, value) => withCue(sky, index.value, { azimuth: azimuthFor(value, props.view) }))
/** Whether the walls hide it, in the head of its fields. */
const cueSeen = computed(() => {
  if (!cue.value) return ''
  const seen = seenFrom(cue.value, props.view)
  return seen === 'whole' ? HIDDEN.whole : `${HIDDEN[seen]} by the walls`
})
/** Another arrangement of the same kind. */
const other = (thing: 'skyline' | 'stars') => setIn<number>(thing, 'seed').change(1 + Math.floor(Math.random() * 9999))
</script>

<template>
  <div class="drawing">
    <div ref="presets" class="presets scroll" role="group" aria-label="Begin with">
      <button
        v-for="(one, i) in CUE_SKIES" :key="one.id" v-tip="one.note" type="button" class="preset" :class="{ 'is-on': one.id === preset }"
        :aria-pressed="one.id === preset" @click="emit('preset', one.id)"
      >
        <img :src="thumbs[i]" alt="" :width="THUMB.width" :height="THUMB.height"><span class="clip">{{ one.title }}</span>
      </button>
    </div>
    <div class="columns">
      <Section title="Colours">
        <Row v-for="c in COLOURS" :key="c.key" :label="c.label">
          <ColorInput :value="sky[c.key]" :label="c.label" :used="used" v-on="setColour(c.key)" />
        </Row>
      </Section>
      <Section title="In the sky">
        <template #aside>
          <MenuButton :items="addMenu" label="Add something" words class="add"><Icon name="plus" :size="12" />Add</MenuButton>
        </template>
        <div class="things" role="listbox" aria-label="In the sky">
          <div
            v-for="it in things" :key="it.key" class="thing" :class="{ 'is-chosen': sameThing(chosen, it.thing) }" role="option"
            tabindex="0" :aria-selected="sameThing(chosen, it.thing)" @click="emit('choose', it.thing)"
            @keydown.enter.prevent.stop="emit('choose', it.thing)" @keydown.delete.prevent.stop="remove(it.thing)"
          >
            <CueGlyph :shape="it.glyph" /><span class="thing__name">{{ it.name }}</span>
            <span class="thing__place clip">{{ it.place }}</span>
            <span v-if="it.seen !== 'whole'" v-tip="WHY[it.seen]" class="thing__seen">{{ HIDDEN[it.seen] }}</span>
            <IconButton
              icon="x" :label="`Remove ${it.name.toLowerCase()}`" :size="20" :icon-size="11" class="thing__remove"
              @click.stop="remove(it.thing)"
            />
          </div>
          <button v-if="raised" type="button" class="link lift" @click="emit('change', raised)">
            Lift {{ hidden === 1 ? 'it' : 'them' }} over the walls
          </button>
          <p v-if="!things.length" class="none">Nothing: the sky gives no direction. Add a landmark to give it one.</p>
        </div>
      </Section>
      <Section v-if="cue" :title="SHAPE_NAMES[cue.shape]" :aside="cueSeen">
        <Row label="Shape">
          <Picker :value="cue.shape" :options="SHAPE_OPTIONS" label="Shape" @change="setCue('shape').change">
            <template #option="{ option }"><CueGlyph :shape="option.value" /><span class="option">{{ option.label }}</span></template>
          </Picker>
        </Row>
        <Row label="Direction" tip="From straight ahead at the start; positive to the left.">
          <NumberInput :value="directionFromStart(cue, view)" label="Direction" unit="&deg;" :min="-180" :max="180" v-on="setDirection" />
        </Row>
        <Row label="Height" tip="Of its middle over the horizon.">
          <NumberInput
            :value="cue.elevation" label="Height over the horizon" unit="&deg;" :min="CUE_LIMITS.elevation[0]"
            :max="CUE_LIMITS.elevation[1]" v-on="setCue('elevation')"
          />
        </Row>
        <Row label="Size" tip="Across and up, as seen from the middle of the world at the horizon. Higher up the same landmark looks smaller.">
          <NumberInput
            :value="cue.width" axis="across" label="Width" :min="CUE_LIMITS.size[0]" :max="CUE_LIMITS.size[1]" v-on="setCue('width')"
          />
          <NumberInput
            :value="cue.height" axis="up" label="Size upwards" unit="&deg;" :min="CUE_LIMITS.size[0]" :max="CUE_LIMITS.size[1]"
            v-on="setCue('height')"
          />
        </Row>
        <Row label="Colour"><ColorInput :value="cue.color" label="Colour" :used="used" v-on="setCue('color')" /></Row>
      </Section>
      <Section v-else-if="chosen?.kind === 'skyline' && sky.skyline" title="Mountains" aside="different in every direction">
        <Row label="Height" tip="Of the highest peak over the horizon.">
          <IconButton icon="dice-five" label="Other mountains" :size="23" :icon-size="15" class="dice" @click="other('skyline')" />
          <NumberInput
            :value="sky.skyline.height" class="short" label="Height of the mountains" unit="&deg;" :min="1" :max="60"
            v-on="setIn('skyline', 'height')"
          />
        </Row>
        <Row label="Near ridge"><ColorInput :value="sky.skyline.color" label="Near ridge" :used="used" v-on="setIn('skyline', 'color')" /></Row>
        <Row label="Far ridge">
          <ColorInput :value="sky.skyline.far ?? sky.skyline.color" label="Far ridge" :used="used" v-on="setIn('skyline', 'far')" />
        </Row>
      </Section>
      <Section v-else-if="chosen?.kind === 'stars' && sky.stars" title="Stars" aside="flow, but no direction">
        <Row label="Number">
          <IconButton icon="dice-five" label="Other places" :size="23" :icon-size="15" class="dice" @click="other('stars')" />
          <NumberInput
            :value="sky.stars.count" class="short" label="Number of stars" unit="&nbsp;" whole :min="1" :max="4000" :step="20"
            v-on="setIn('stars', 'count')"
          />
        </Row>
        <Row label="Size">
          <NumberInput
            :value="sky.stars.size" label="Size of a star" unit="&deg;" :min="0.2" :max="10" :step="0.1" v-on="setIn('stars', 'size')"
          />
        </Row>
        <Row label="Colour"><ColorInput :value="sky.stars.color" label="Colour of the stars" :used="used" v-on="setIn('stars', 'color')" /></Row>
        <Row label="Where">
          <Picker :value="sky.stars.everywhere" :options="WHERE" label="Where" @change="setIn('stars', 'everywhere').change" />
        </Row>
      </Section>
      <p v-else class="hint">
        Choose a landmark in the list or in the panorama. There it can be dragged to its place and stretched at its edges; arrow keys
        move it by 1&deg;, with Shift by 10&deg;.
      </p>
    </div>
  </div>
</template>

<style scoped>
.presets { display: grid; grid-template-columns: repeat(7, 128px); justify-content: space-between; gap: 6px 0; margin: 0 -3px; padding: 3px 3px 0; }
/* In a low window they stand in one row that goes on to the side, so that the fields below have room */
@media (max-height: 940px) {
  .presets.scroll { overflow: auto hidden; grid-template-columns: none; grid-auto-flow: column; justify-content: start; gap: 20px; }
}
.preset { width: 128px; font-size: var(--text-label); line-height: 19px; color: var(--ink-2); text-align: left; border-radius: 0; }
.preset img { display: block; margin-bottom: 3px; box-shadow: 0 0 0 1px var(--swatch-edge); }
.preset span { display: block; }
.preset:hover img { box-shadow: 0 0 0 1px var(--ink-3); }
.preset.is-on { color: var(--blue); font-weight: var(--medium); }
.preset.is-on img { box-shadow: 0 0 0 1px var(--plate), 0 0 0 3px var(--blue); }
.columns { display: grid; grid-template-columns: minmax(0, 250px) minmax(0, 330px) minmax(264px, 300px); justify-content: space-between; column-gap: 24px; align-items: start; }
.columns > * { min-width: 0; margin-top: 8px; }
.columns :deep(.add) { gap: 5px; height: 24px; margin-right: -8px; }
.thing {
  position: relative; display: flex; align-items: center; gap: 8px; height: 27px; padding: 0 2px 1px 6px; margin: 0 -6px;
  border-radius: var(--radius-s); color: var(--ink-2);
}
/* The rule is as long as that of the heading; the wash of a line goes beyond it */
.thing::after { content: ''; position: absolute; inset: auto 6px 0; height: 1px; background: var(--rule); }
.thing:hover { background: var(--wash); }
.thing.is-chosen { background: var(--blue-wash); color: var(--blue); }
.thing__name { flex: none; }
.thing__place { flex: 1; font-size: var(--text-label); color: var(--ink-3); }
.is-chosen .thing__place { color: inherit; }
.thing__seen { flex: none; font-size: var(--text-label); color: var(--yellow); }
.thing__remove { opacity: 0; }
.thing:hover .thing__remove, .thing:focus-within .thing__remove, .is-chosen .thing__remove { opacity: 1; }
.lift { padding: 6px 0; font-size: var(--text-label); }
.none, .hint { padding: 7px 0; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.hint { margin-top: 14px; }
.option { flex: 1; }
.dice { margin-right: 4px; color: var(--ink-3); }
.short { flex: none; }
</style>
