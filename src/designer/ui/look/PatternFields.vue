<script setup lang="ts">
// The fields of a pattern, one ruled row each: its kind, its lengths and angles, its contrast and mean
// light, and its two colours. It knows nothing of the experiment: it tells the pattern that results, as
// a finished one or while a field is dragged (PatternListeners in ./patternEdit.ts), and says what a
// value could not be (`messages`).
import { computed, ref, watch } from 'vue'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { Color, LengthUnit } from '../../../experiment/types.ts'
import { lengthsIn } from '../../core/numbers.ts'
import { contrastOf, patternColors, patternKind, PATTERNS } from '../../generators/index.ts'
import type { PatternField, PatternName, PatternSpec } from '../../generators/index.ts'
import ColorInput from '../parts/ColorInput.vue'
import Figure from '../../../ui/parts/Figure.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Words from '../../../ui/parts/Words.vue'
import { useAnimal } from './animal.ts'
import {
  FIGURES, hundredths, isColoured, percent, swapped, toRodent, valueOf, withColours, withContrast, withKind, withMeanLight, withValue,
} from './patternValues.ts'
import { lookOfPattern } from './patternEdit.ts'
import { speciesById } from './seen.ts'
import SurfacePicture from './SurfacePicture.vue'
import { lightOfPattern } from './tiles.ts'

const props = withDefaults(defineProps<{
  spec: PatternSpec
  unit: LengthUnit
  /** Colours of the experiment, to take again. */
  used: readonly Color[]
  messages: readonly string[]
  /** With the choice of the kind. */
  kinds?: boolean
  /** The tile fills each face once: lengths say nothing about the wall then. */
  once?: boolean
  /** The material's own colour, which multiplies the light. */
  tint?: Color
  /** It is being dragged: its light may be that of a stand-in. */
  quick?: boolean
}>(), { tint: '#ffffff' })
const emit = defineEmits<{ change: [spec: PatternSpec, step?: boolean], start: [], move: [spec: PatternSpec], end: [], cancel: [] }>()

/** The pattern a drag began with: contrast works from there, not from the rounded colours on the way. */
let base = props.spec
function field<T>(make: (spec: PatternSpec, value: T) => PatternSpec) {
  return {
    change: (value: T, step?: boolean) => emit('change', make(props.spec, value), step),
    start() {
      base = props.spec
      emit('start')
    },
    move: (value: T) => emit('move', make(base, value)),
    end: () => emit('end'),
    cancel: () => emit('cancel'),
  }
}

const fields = computed(() => patternKind(props.spec.kind).fields)
const colours = computed(() => patternColors(props.spec))
const isPlain = computed(() => props.spec.kind === 'plain')
/** What 256 steps of light really give; under ten per cent that differs from what was asked for. */
const contrast = computed(() => Number(hundredths(contrastOf(props.spec))))

/** How far a press of an arrow key changes a length, cm. */
const LENGTH_STEP = 0.5
/** A number of the recipe as its field shows it, and back: lengths in the experiment's unit, shares in per cent. */
const outward = (f: PatternField, value: number) =>
  f.type === 'length' ? fromCm(value, props.unit) : f.type === 'share' ? 100 * value : value
const inward = (f: PatternField, value: number) =>
  f.type === 'length' ? toCm(value, props.unit) : f.type === 'share' ? value / 100 : value
const shown = (f: PatternField) => outward(f, valueOf(props.spec, f) as number)
const limits = (f: Extract<PatternField, { min: number }>) =>
  ({ min: outward(f, f.min), max: outward(f, f.max), step: outward(f, f.type === 'length' ? LENGTH_STEP : f.step) })
const write = (f: PatternField) => field<number>((spec, value) => withValue(spec, f.key, inward(f, value)))
const helpOf = (f: PatternField) => props.once && f.type === 'length'
  ? `${f.help} The tile fills each face once here, so only the proportions count.` : f.help
// A blank keeps figures without a unit under the others
const units = { length: () => props.unit as string, angle: () => '\u00b0', share: () => '%', integer: () => '\u00a0', choice: () => '' }
const kindOptions = computed(() => PATTERNS.map(({ kind, title }) => ({ value: kind, label: title })))
const example = (kind: PatternName) => lookOfPattern(withKind(props.spec, kind))
/** More contrast or more light was asked for than there is room for: how much there is. */
const most = ref<{ of: 'contrast' | 'light', limit: number } | null>(null)
type Limited = (spec: PatternSpec, share: number) => { spec: PatternSpec, most: number }
const within = (of: 'contrast' | 'light', make: Limited) => field<number>((spec, value) => {
  const { spec: next, most: limit } = make(spec, value / 100)
  most.value = value / 100 > limit + 0.005 ? { of, limit } : null
  return next
})
const setContrast = within('contrast', withContrast)
const setLight = within('light', (spec, share) => withMeanLight(spec, share, props.tint))
watch(() => props.spec.kind, () => { most.value = null })
const light = computed(() => Number(hundredths(lightOfPattern(props.spec, props.quick, props.tint))))
const lightTip = computed(() => [
  isPlain.value ? 'A share of the light of white' : 'Averaged over the pattern, as a share of the light of white',
  isColoured(props.spec) ? ', to a person' : '',
  isPlain.value ? '. ' : '. Changing it keeps the contrast. ', 'Cues of the same mean light differ in their pattern only.',
].join(''))
/** Both as the animal has them, where that is something else (src/designer/generators/color.ts, DISPLAYS). */
const animal = useAnimal()
const rodent = computed(() => toRodent(props.spec, props.quick, props.tint))
const toIt = computed(() => `To a ${speciesById(animal.species).name}`)
const RODENT_TIP = 'Mice and rats have no cones for red: in front of a display they go by green and blue. How much each counts depends on the display.'
const setColour = (at: 0 | 1) => field<Color>((spec, color) => {
  most.value = null
  const [ground, figure] = patternColors(spec)
  return withColours(spec, at === 0 ? [color, figure] : [ground, color])
})
const [setGround, setFigure] = [setColour(0), setColour(1)]
const another = () => emit('change', withValue(props.spec, 'seed', 1 + Math.floor(Math.random() * 9999)))
</script>

<template>
  <Row v-if="kinds" label="Pattern">
    <Picker :value="spec.kind" :options="kindOptions" label="Kind of pattern" @change="kind => emit('change', withKind(spec, kind))">
      <template #option="{ option }">
        <SurfacePicture :look="example(option.value)" :width="30" :height="20" :per-cm="2.5" /><span class="kind">{{ option.label }}</span>
      </template>
    </Picker>
  </Row>
  <template v-for="f in fields" :key="f.key">
    <Row v-if="f.type === 'choice'" :label="f.label" :tip="f.help">
      <Words
        :value="valueOf(spec, f) as string" :options="f.options" :label="f.label"
        @change="value => emit('change', withValue(spec, f.key, value))"
      />
    </Row>
    <Row v-else :label="f.label" :tip="helpOf(f)">
      <IconButton
        v-if="f.key === 'seed'" icon="dice-five" label="Another arrangement" :size="23" :icon-size="15" class="aside" @click="another"
      />
      <NumberInput
        :class="{ 'is-short': f.key === 'seed' }" :value="shown(f)" :label="f.label" :unit="units[f.type]()"
        :units="lengthsIn(f.type === 'length' ? unit : undefined)" :whole="f.type === 'integer'" v-bind="limits(f)" v-on="write(f)"
      />
    </Row>
  </template>
  <template v-if="!isPlain">
    <Row label="Contrast" tip="Michelson contrast of the two colours, in light: 100 % is black on white. Changing it keeps the mean light.">
      <NumberInput :value="contrast" label="Contrast" unit="%" :min="0" :max="100" :step="5" v-on="setContrast" />
    </Row>
    <p v-if="most?.of === 'contrast'" class="message" role="status">
      At this mean light there is room for {{ percent(most.limit) }} at most.
    </p>
    <Row v-if="rodent" :label="toIt" :tip="RODENT_TIP"><Figure :value="rodent.contrast" unit="%" /></Row>
    <Row label="Mean light" :tip="lightTip">
      <NumberInput :value="light" label="Mean light" unit="%" :min="0" :max="100" :step="5" v-on="setLight" />
    </Row>
    <p v-if="most?.of === 'light'" class="message" role="status">
      The brighter colour is white then: {{ percent(most.limit) }} is the most at this contrast.
    </p>
    <Row v-if="rodent" :label="toIt" :tip="RODENT_TIP"><Figure :value="rodent.light" unit="%" /></Row>
    <Row label="Ground"><ColorInput :value="colours[0]" label="Ground" :used="used" v-on="setGround" /></Row>
    <Row :label="FIGURES[spec.kind]">
      <IconButton
        icon="swap" label="Exchange the two colours" :size="23" :icon-size="14" class="aside" @click="emit('change', swapped(spec))"
      />
      <ColorInput :value="colours[1]" :label="FIGURES[spec.kind]" :used="used" v-on="setFigure" />
    </Row>
  </template>
  <template v-else>
    <Row label="Colour"><ColorInput :value="colours[0]" label="Colour" :used="used" v-on="setGround" /></Row>
    <Row label="Light" :tip="lightTip">
      <NumberInput :value="light" label="Light" unit="%" :min="0" :max="100" :step="5" v-on="setLight" />
    </Row>
    <p v-if="most" class="message" role="status">This hue gives {{ percent(most.limit) }} at most.</p>
    <Row v-if="rodent" :label="toIt" :tip="RODENT_TIP"><Figure :value="rodent.light" unit="%" /></Row>
  </template>
  <p v-for="message in messages" :key="message" class="message" role="status">{{ message }}</p>
</template>

<style scoped>
.kind { flex: 1; }
.aside { margin-right: 4px; color: var(--ink-3); }
.is-short { flex: none; }
.message {
  padding: 6px 0; font-size: var(--text-label); line-height: 17px; color: var(--yellow); border-bottom: 1px solid var(--rule);
}
</style>
