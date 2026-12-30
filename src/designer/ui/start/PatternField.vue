<script setup lang="ts">
// The look of a surface in a maze form: a piece of the wall and the pattern's name; a press opens the
// kinds of pattern with the numbers and colours of the chosen one. Everything is drawn as it changes.
import { computed, ref } from 'vue'
import { lengthsIn } from '../../core/numbers.ts'
import { patternColors, patternKind, PATTERNS, patternTitle } from '../../generators/index.ts'
import type { PatternField as Field, PatternSpec } from '../../generators/index.ts'
import ColorInput from '../parts/ColorInput.vue'
import Icon from '../../../ui/parts/Icon.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Popover from '../../../ui/parts/Popover.vue'
import Row from '../../../ui/parts/Row.vue'
import Words from '../../../ui/parts/Words.vue'
import { FIGURES, valueOf, withColours, withValue } from '../look/patternValues.ts'
import { vTip } from '../../../ui/tip.ts'
import { asKind, shortTitle, swatchStyle } from './swatches.ts'

const props = defineProps<{
  value: PatternSpec
  label: string
  /** Only the piece of wall, without its name. */
  bare?: boolean
}>()
const emit = defineEmits<{ change: [value: PatternSpec] }>()

const button = ref<HTMLElement | null>(null)
const open = ref(false)
/** The pattern when one of its numbers or colours was taken hold of. */
let before = props.value

const kind = computed(() => patternKind(props.value.kind))
const colors = computed(() => patternColors(props.value))
/** One example of every kind, in the colours chosen now, to choose from. */
const kinds = computed(() => PATTERNS.map(({ kind: name, title }) => ({ name, title, spec: asKind(props.value, name) })))

const set = (key: string, value: string | number) => emit('change', withValue(props.value, key, value))
const setColor = (index: number, color: string) => {
  const [ground, figure] = colors.value
  emit('change', withColours(props.value, index === 0 ? [color, figure] : [ground, color]))
}
/** A field that is dragged gives its value back if the drag is broken off. */
const dragged = <T>(change: (value: T) => void) =>
  ({ change, move: change, start: () => { before = props.value }, cancel: () => emit('change', before) })
const UNITS: Partial<Record<Field['type'], string>> = { length: 'cm', angle: '\u00b0' }
/** The two colours under the names the data sheet of a material gives them, too. */
const colorNames = computed(() => ['Ground', FIGURES[props.value.kind]])

// Keys meant for the fields in here are not shortcuts of the page; Escape closes the panel
const keep = (event: KeyboardEvent) => { if (event.key !== 'Escape') event.stopPropagation() }
</script>

<template>
  <button
    ref="button" v-tip="open ? null : patternTitle(value)" type="button" class="look" :class="{ 'is-open': open, 'is-bare': bare }"
    :aria-label="`${label}: ${patternTitle(value)}`" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open"
  >
    <span class="look__piece" :style="swatchStyle(value)" />
    <template v-if="!bare">
      <span class="look__title clip">{{ shortTitle(value) }}</span><Icon name="caret-down" :size="12" class="look__caret" />
    </template>
  </button>
  <Popover v-if="open" :anchor="button" align="end" :label="label" @close="open = false">
    <div class="pattern" @keydown="keep">
      <div class="pattern__kinds" role="radiogroup" :aria-label="`${label}: kind of pattern`">
        <button
          v-for="one in kinds" :key="one.name" type="button" role="radio" :aria-checked="one.name === value.kind"
          class="kind" :class="{ 'is-on': one.name === value.kind }" :data-first="one.name === value.kind ? '' : undefined"
          @click="one.name !== value.kind && emit('change', one.spec)"
        >
          <span class="kind__piece" :style="swatchStyle(one.spec, 2.4)" />{{ one.title }}
        </button>
      </div>
      <Row v-for="field in kind.fields" :key="`${value.kind} ${field.key}`" class="line" :label="field.label" :tip="field.help">
        <Words
          v-if="field.type === 'choice'" :value="String(valueOf(value, field))" :options="field.options" :label="field.label"
          @change="choice => set(field.key, choice)"
        />
        <NumberInput
          v-else-if="field.type === 'share'" :label="field.label" unit="%"
          :value="Number((100 * Number(valueOf(value, field))).toFixed(2))"
          :min="100 * field.min" :max="100 * field.max" :step="100 * field.step"
          v-on="dragged<number>(share => set(field.key, Number((share / 100).toFixed(4))))"
        />
        <NumberInput
          v-else :label="field.label" :unit="UNITS[field.type] ?? ''" :units="lengthsIn(field.type === 'length' ? 'cm' : undefined)"
          :value="Number(valueOf(value, field))" :whole="field.type === 'integer'"
          :min="field.min" :max="field.max" :step="field.step"
          v-on="dragged<number>(number => set(field.key, number))"
        />
      </Row>
      <Row v-if="value.kind === 'plain'" label="Colour" open>
        <ColorInput :value="value.color" label="Colour" v-on="dragged<string>(color => setColor(0, color))" />
      </Row>
      <template v-else>
        <Row v-for="(name, index) in colorNames" :key="index" class="line" :label="name" :open="index === 1">
          <ColorInput
            :value="colors[index]" :label="name" :used="colors" v-on="dragged<string>(color => setColor(index, color))"
          />
        </Row>
      </template>
      <p v-if="kind.kind !== 'plain'" class="pattern__foot">{{ kind.summary }}</p>
    </div>
  </Popover>
</template>

<style scoped>
.look {
  display: inline-flex; align-items: center; gap: 10px; width: 184px; min-width: 0; height: 24px; padding: 0 5px;
  margin-right: 2px; border-radius: var(--radius-s); color: var(--ink);
}
.look:hover, .look.is-open { background: var(--wash); }
.look.is-bare { width: auto; padding: 0; margin: 0; }
.look__title { flex: 1; }
.look__piece { flex: none; width: 48px; height: 16px; border-radius: 2px; box-shadow: 0 0 0 1px var(--swatch-edge); }
.look.is-bare .look__piece { width: 36px; }
.look.is-bare:hover .look__piece, .look.is-bare.is-open .look__piece { box-shadow: 0 0 0 1px var(--ink-3); }
.look__caret { color: var(--ink-3); }
.pattern { width: 268px; padding: 8px; }
.pattern__kinds { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin: -4px -4px 8px; }
.kind {
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0 2px; border-radius: var(--radius-m);
  font-size: var(--text-note); line-height: 16px; color: var(--ink-3);
}
.kind:hover { background: var(--wash); color: var(--ink); }
.kind__piece { width: 54px; height: 30px; border-radius: 2px; box-shadow: 0 0 0 1px var(--swatch-edge); }
.kind.is-on { color: var(--blue); font-weight: var(--medium); }
.kind.is-on .kind__piece { box-shadow: 0 0 0 2px var(--plate), 0 0 0 3.5px var(--blue); }
.pattern__foot { padding: 6px 0 0; font-size: var(--text-note); line-height: 16px; color: var(--ink-3); }
</style>
