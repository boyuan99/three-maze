<script setup lang="ts">
// What surrounds a world and what happens at its edges: two sections of the world's data sheet.
import { computed, shallowRef, watch } from 'vue'
import { fromCm, toCm } from '../../../compiler/units.ts'
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import type { World } from '../../../experiment/types.ts'
import { lengthsIn } from '../../core/numbers.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import ColorInput from '../parts/ColorInput.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Words from '../../../ui/parts/Words.vue'
import { vTip } from '../../../ui/tip.ts'
import PairRow from './PairRow.vue'
import { skyPreview } from './skyPreview.ts'
import type { SkyPreview } from './skyPreview.ts'
import { environmentOf, FOG_KINDS, fogAs, pictureName, reachOf, sightIn, tidyEnvironment } from './surroundings.ts'
import type { FogKind } from './surroundings.ts'
import { stepOf } from './things.ts'

const ui = useDesigner()
const { world } = ui
const edit = useEdit()
const unit = computed(() => ui.file.value.units.length)
const around = computed(() => world.value.environment ?? {})
const openSky = () => { ui.bench.dialog = { name: 'sky' } }

// ---- background and fog ----
const background = computed(() => around.value.background ?? DEFAULTS.background)
const colours = computed(() => [...new Set(Object.values(world.value.materials ?? {}).flatMap(material => material.color ?? []))])
const setBackground = edit.field<string>('Background', (draft, value) => { environmentOf(draft.world).background = value })

const fog = computed(() => around.value.fog)
const setFogKind = (kind: FogKind) => edit.apply('Fog', (draft) => {
  const next = fogAs(draft.world.environment?.fog, kind, background.value, reachOf(ui.scene.value.ir?.world), draft.unit)
  if (next) environmentOf(draft.world).fog = next
  else delete draft.world.environment?.fog
  tidyEnvironment(draft.world)
})
const setFog = <T,>(key: 'color' | 'near' | 'far' | 'density') =>
  edit.field<T>('Fog', (draft, value) => { Object.assign(draft.world.environment!.fog!, { [key]: value }) })

// ---- the sky ----
const skybox = computed(() => around.value.skybox)
const sky = shallowRef<SkyPreview | null>(null)
watch(() => skybox.value?.image, async (image) => {
  if (!image) {
    sky.value = null
    return
  }
  sky.value = { name: pictureName(image), preview: null }
  const found = await skyPreview(ui.model.assets, image).catch(() => null) // one that cannot be read is a remark of its own (TM601)
  if (found && skybox.value?.image === image) sky.value = found
}, { immediate: true })
const turnSky = edit.field<number>('Turn the sky', (draft, value) => {
  const box = draft.world.environment?.skybox
  if (!box) return
  if (value) box.yaw = value
  else delete box.yaw
})
const removeSky = () => edit.apply('Remove the sky', (draft) => {
  delete draft.world.environment?.skybox
  tidyEnvironment(draft.world)
})

// ---- at an edge ----
const FALLS = [
  { value: 'none', label: 'Stays', tip: 'An open edge stops the animal as a wall would' },
  { value: 'gravity', label: 'Falls', tip: 'It falls until it lands on a floor below' },
] as const
const setFall = (fall: World['fall']) => edit.apply('What happens at an edge', (draft) => { draft.world.fall = fall })
const gravity = computed(() => world.value.gravity ?? fromCm(DEFAULTS.gravity, unit.value))
const setGravity = edit.field<number>('Gravity', (draft, value) => {
  if (toCm(value, draft.unit) === DEFAULTS.gravity) delete draft.world.gravity
  else draft.world.gravity = value
})
</script>

<template>
  <Section title="Around it">
    <Row label="Background"><ColorInput :value="background" label="Background" :used="colours" v-on="setBackground" /></Row>
    <Row label="Sky" class="is-wide">
      <template v-if="sky">
        <button v-tip="`${sky.name}: press to choose another`" type="button" class="sky" @click="openSky">
          <img v-if="sky.preview" :src="sky.preview" alt="" class="sky__picture"><Icon v-else name="cloud-sun" :size="14" />
          <span class="clip">{{ sky.name }}</span>
        </button>
        <IconButton icon="x" label="Remove the sky" :size="22" :icon-size="11" @click="removeSky" />
      </template>
      <button v-else type="button" class="link is-value" @click="openSky">Choose a sky</button>
    </Row>
    <Row v-if="skybox" label="Sky turned" tip="To the left; the landmarks in it turn with it">
      <NumberInput :value="skybox.yaw ?? 0" label="Sky turned" unit="°" :min="-180" :max="180" v-on="turnSky" />
    </Row>
    <Row label="Fog" :open="fog !== undefined"><Words :value="fog?.type ?? 'off'" :options="FOG_KINDS" label="Fog" @change="setFogKind" /></Row>
    <template v-if="fog">
      <Row label="Its colour" open>
        <ColorInput :value="fog.color" label="Colour of the fog" :used="[background, ...colours]" v-on="setFog<string>('color')" />
      </Row>
      <PairRow v-if="fog.type === 'linear'" label="Between" tip="Where it begins, and where it hides everything">
        <NumberInput
          :value="fog.near" axis="from" label="Fog begins" :units="lengthsIn(unit)" :min="0" :max="fog.far" :step="stepOf(unit)" v-on="setFog<number>('near')"
        />
        <NumberInput
          :value="fog.far" axis="to" label="Fog is complete" :units="lengthsIn(unit)" :unit="unit" :min="fog.near" :step="stepOf(unit)"
          v-on="setFog<number>('far')"
        />
      </PairRow>
      <Row v-else label="Density" :tip="`At ${sightIn(fog.density)} ${unit} a twentieth of a thing is left to see`">
        <NumberInput
          :value="fog.density" label="Density of the fog" :unit="`/${unit}`" :min="0" :step="fog.density > 0.05 ? 0.01 : 0.001" :digits="5"
          v-on="setFog<number>('density')"
        />
      </Row>
    </template>
  </Section>
  <Section title="At an open edge">
    <Row label="The animal"><Words :value="world.fall" :options="FALLS" label="What the animal does at an edge" @change="setFall" /></Row>
    <Row v-if="world.fall === 'gravity'" label="Gravity">
      <NumberInput :value="gravity" label="Gravity" :unit="`${unit}/s²`" :max="-stepOf(unit, 0.1)" :step="stepOf(unit, 10)" v-on="setGravity" />
    </Row>
  </Section>
</template>

<style scoped>
/* A short label leaves the room to the name of the sky */
.is-wide :deep(.row__label) { width: 36px; }
.sky {
  display: inline-flex; align-items: center; gap: 8px; min-width: 0; height: 23px; padding: 0 5px; border-radius: var(--radius-s); color: var(--ink);
}
.sky:hover { background: var(--wash); }
.sky__picture { width: 32px; height: 16px; border-radius: 2px; object-fit: cover; box-shadow: 0 0 0 1px var(--swatch-edge); }
</style>
