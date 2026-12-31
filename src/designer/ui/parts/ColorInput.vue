<script setup lang="ts">
// A colour: a swatch and its '#rrggbb', which can be typed; a press on the swatch opens the picker.
// Greys come first there, because most stimuli are grey, and the light the colour gives is written
// out. Tells the same things as NumberInput, so it works with useEdit().field(). The field and its panel
// are two roots: see MenuButton.vue.
import { computed, ref, watch } from 'vue'
import { luminance } from '../../generators/color.ts'
import { greyOfLight, hexOfHsv, hsvOf, readHex } from '../colour.ts'
import type { Hsv } from '../colour.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { useDrag } from '../../../ui/drag.ts'
import { vTip } from '../../../ui/tip.ts'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Popover from '../../../ui/parts/Popover.vue'
import TextInput from '../../../ui/parts/TextInput.vue'

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  value: string | null
  label: string
  /** Other colours of the experiment, to take again. */
  used?: readonly string[]
}>(), { used: () => [] })
const emit = defineEmits<{ change: [value: string, step?: boolean], start: [], move: [value: string], end: [], cancel: [] }>()

const button = ref<HTMLElement | null>(null)
const open = ref(false)
const hex = computed(() => props.value ?? '#808080')
// Kept apart from the hex text: black has no hue, but the slider must not jump while one drags over it
const hsv = ref<Hsv>(hsvOf(hex.value))
watch(hex, (next) => { if (hexOfHsv(hsv.value) !== next) hsv.value = hsvOf(next) })
const light = computed(() => 100 * luminance(hex.value))
const others = computed(() => [...new Set(props.used)].filter(c => c !== props.value).slice(0, 16))

type Track = 'plane' | 'hue' | 'grey'
let held: { track: Track, box: DOMRect, before: Hsv } | null = null
function at(event: PointerEvent): void {
  if (!held) return
  const { track, box } = held
  const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
  const y = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))
  if (track === 'grey') {
    const grey = greyOfLight(Math.round(x * 100) / 100)
    hsv.value = { ...hsvOf(grey), h: hsv.value.h }
    emit('move', grey)
    return
  }
  hsv.value = track === 'hue' ? { ...hsv.value, h: x * 359.99 } : { ...hsv.value, s: x, v: 1 - y }
  emit('move', hexOfHsv(hsv.value))
}
const { hold } = useDrag({
  move: at,
  end: () => emit('end'),
  cancel() {
    hsv.value = held!.before
    emit('cancel')
  },
})
function down(track: Track, event: PointerEvent): void {
  if (!hold(event)) return
  held = { track, box: (event.currentTarget as HTMLElement).getBoundingClientRect(), before: hsv.value }
  emit('start')
  at(event)
}
const type = (text: string) => {
  const next = readHex(text)
  if (next) emit('change', next)
}
const check = (text: string) => readHex(text) ? null : 'Six digits, such as #808080'
</script>

<template>
  <span class="color" v-bind="$attrs">
    <button
      ref="button" type="button" class="color__swatch" :class="{ 'is-mixed': value === null }" :style="{ background: value ?? undefined }" :aria-label="`${label}: choose`"
      aria-haspopup="dialog" :aria-expanded="open" @click="open = !open"
    />
    <TextInput :value="value ?? ''" :label="label" placeholder="mixed" mono class="color__text" :check="check" @change="type" />
  </span>
  <Popover v-if="open" :anchor="button" align="end" :label="label" @close="open = false">
    <!-- The tracks are for the pointer: what they give can be typed as light or as #rrggbb, too -->
    <div class="wheel">
      <div class="wheel__light">
        <span>Light</span>
        <NumberInput
          :value="Math.round(light * 10) / 10" label="Light, percent of white" unit="%" :min="0" :max="100" :digits="1"
          @change="(value, step) => emit('change', greyOfLight(value / 100), step)" @start="emit('start')" @move="value => emit('move', greyOfLight(value / 100))"
          @end="emit('end')" @cancel="emit('cancel')"
        />
      </div>
      <div v-tip="'Greys, in even steps of light'" class="wheel__grey" aria-hidden="true" @pointerdown="down('grey', $event)">
        <i v-for="n in 21" :key="n" :style="{ background: greyOfLight((n - 1) / 20) }" />
        <b v-if="hsv.s < 0.02" class="wheel__pin" :style="{ left: `${light}%` }" />
      </div>
      <div class="wheel__plane" aria-hidden="true" :style="{ '--hue': hexOfHsv({ h: hsv.h, s: 1, v: 1 }) }" @pointerdown="down('plane', $event)">
        <b class="wheel__dot" :style="{ left: `${100 * hsv.s}%`, top: `${100 - 100 * hsv.v}%`, background: hex }" />
      </div>
      <div class="wheel__hue" aria-hidden="true" @pointerdown="down('hue', $event)"><b class="wheel__pin" :style="{ left: `${hsv.h / 3.6}%` }" /></div>
      <div v-if="others.length" class="wheel__used">
        <button v-for="c in others" :key="c" type="button" :style="{ background: c }" :aria-label="`${c}, light ${formatNumber(100 * luminance(c), 0)} %`" @click="emit('change', c)" />
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.color { display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 0; }
.color__swatch { flex: none; width: 16px; height: 16px; border-radius: var(--radius-s); box-shadow: inset 0 0 0 1px var(--swatch-edge); }
.color__swatch:hover { box-shadow: inset 0 0 0 1px var(--ink-3); }
.color__swatch.is-mixed { background: linear-gradient(to bottom right, transparent calc(50% - 0.5px), var(--tick) calc(50% - 0.5px) calc(50% + 0.5px), transparent calc(50% + 0.5px)); }
/* As wide as seven signs, so that the last one ends where the other values of a sheet end */
.color__text { flex: none; width: 63px; }
.color__text :deep(.text-input__field::placeholder) { font: italic var(--regular) var(--text-label)/26px var(--sans); }
.wheel { width: 232px; padding: 8px; }
.wheel__light { display: flex; align-items: center; justify-content: space-between; font-size: var(--text-label); color: var(--ink-3); margin-bottom: 4px; }
.wheel__light > :last-child { max-width: 110px; }
.wheel__grey { position: relative; display: flex; height: 20px; border-radius: var(--radius-s); box-shadow: 0 0 0 1px var(--swatch-edge); touch-action: none; }
.wheel__grey i { flex: 1; }
.wheel__grey i:first-child { border-radius: var(--radius-s) 0 0 var(--radius-s); }
.wheel__grey i:nth-last-child(1 of i) { border-radius: 0 var(--radius-s) var(--radius-s) 0; }
/* The one place with gradients: they are the thing to choose from, not decoration */
.wheel__plane {
  position: relative; height: 128px; margin-top: 10px; border-radius: var(--radius-s); touch-action: none; box-shadow: 0 0 0 1px var(--swatch-edge);
  background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue));
}
.wheel__hue {
  position: relative; height: 12px; margin-top: 10px; border-radius: var(--radius-s); touch-action: none;
  background: linear-gradient(to right, #f00, #ff0 16.7%, #0f0 33.3%, #0ff 50%, #00f 66.7%, #f0f 83.3%, #f00);
}
.wheel__dot { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 6px; border: 2px solid #fff; box-shadow: 0 0 0 1px rgb(17 17 17 / 0.5); pointer-events: none; }
.wheel__pin { position: absolute; top: -3px; bottom: -3px; width: 6px; margin-left: -3px; border-radius: 3px; border: 2px solid #fff; box-shadow: 0 0 0 1px rgb(17 17 17 / 0.5); pointer-events: none; }
.wheel__used { display: grid; grid-template-columns: repeat(8, 1fr); gap: 6px; margin-top: 12px; }
.wheel__used button { height: 18px; border-radius: var(--radius-s); box-shadow: inset 0 0 0 1px var(--swatch-edge); }
</style>
