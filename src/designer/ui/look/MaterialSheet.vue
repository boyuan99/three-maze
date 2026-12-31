<script setup lang="ts">
// The data sheet of a material: a large sample at a stated scale, the pattern or image with its
// fields and figures, how light falls on it, and what wears it.
import { computed } from 'vue'
import type { Id, Material } from '../../../experiment/types.ts'
import { ref as refOf } from '../../core/refs.ts'
import { addLight } from '../../core/commands.ts'
import { tidy } from '../../../ui/numbers.ts'
import type { Scope } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import ColorInput from '../parts/ColorInput.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import LargePicture from './LargePicture.vue'
import LightRows from './LightRows.vue'
import { useMaterialActions } from './materialActions.ts'
import MaterialPattern from './MaterialPattern.vue'
import { isDrawn, lightOfLook, useLooks } from './patternEdit.ts'
import SheetHead from './SheetHead.vue'
import { coloursOf, placeOf, wearersOf } from './surfaces.ts'
import TextureFields from './TextureFields.vue'
import Wearers from './Wearers.vue'
import { whyMissing } from './words.ts'
import { vWhole } from '../../../ui/whole.ts'

const props = defineProps<{ id: Id }>()
const ui = useDesigner()
const { model, bench } = ui
const edit = useEdit()
const looks = useLooks()
const actions = useMaterialActions()

const it = computed(() => ui.world.value.materials?.[props.id])
const look = computed(() => looks.of(props.id))
const used = computed(() => coloursOf(ui.world.value))
const wearers = computed(() => wearersOf(ui.world.value, props.id))
const lit = computed(() => (it.value?.shading ?? 'unlit') !== 'unlit')
/** Lit, but by nothing: a sky lights glossy surfaces only. */
const dark = computed(() => {
  const { lights, environment } = ui.world.value
  const bySky = it.value?.shading === 'standard' && environment?.skybox?.lighting
  return lit.value && !lights?.length && !bySky && (it.value?.emissive ?? '#000000') === '#000000'
})

/** Writes a key of the material, or takes it out where it says what is usual. */
function set<K extends keyof Material>(key: K, usual: Material[K]) {
  return ({ world }: Scope, value: Material[K]): void => {
    const target = world.materials![props.id]!
    if (value === usual) delete target[key]
    else target[key] = value
  }
}
type Field = 'color' | 'opacity' | 'roughness' | 'metalness' | 'emissive'
const field = <K extends Field>(key: K, label: string, usual: NonNullable<Material[K]>) =>
  edit.field<NonNullable<Material[K]>>(`${label} of ${props.id}`, set(key, usual))
const opacity = computed(() => edit.field<number>(`Opacity of ${props.id}`, (draft, value) => set('opacity', 1)(draft, value / 100)))

const SHADINGS = [
  { value: 'unlit', label: 'Always the same light' }, { value: 'lambert', label: 'Matt, needs lights' },
  { value: 'standard', label: 'Glossy, needs lights' },
] as const
function setShading(shading: (typeof SHADINGS)[number]['value']): void {
  edit.apply(`Shading of ${props.id}`, (draft) => {
    set('shading', 'unlit')(draft, shading)
    const target = draft.world.materials![props.id]!
    // What the other kinds of shading do not have goes with them
    if (shading !== 'standard') for (const key of ['roughness', 'metalness'] as const) delete target[key]
    if (shading === 'unlit') delete target.emissive
  })
}
const GLOSS = [
  { key: 'roughness', label: 'Roughness', usual: 1, tip: '0 is as smooth as a mirror, 1 is dull.' },
  { key: 'metalness', label: 'Metal', usual: 0, tip: '0 for paint, card and plastic, 1 for bare metal.' },
] as const
const SIDES = [{ value: 'front', label: 'Front' }, { value: 'back', label: 'Back' }, { value: 'double', label: 'Both sides' }] as const
const setSide = (side: (typeof SIDES)[number]['value']) =>
  edit.apply(`Sides of ${props.id}`, draft => set('side', 'front')(draft, side))
/** Light from everywhere, as strong as makes a matt surface look as an unlit one does. */
const brighten = () => edit.apply('Add ambient light', draft => void addLight(draft, { type: 'ambient', intensity: 3.14 }))
const imageLight = computed(() => look.value.kind === 'image' ? lightOfLook(look.value, it.value?.color) : null)
</script>

<template>
  <div v-if="it">
    <SheetHead kind="Material" :target="refOf('material', id)">
      <IconButton
        v-if="isDrawn(look)" icon="corners-out" label="Open in the pattern editor"
        @click="bench.dialog = { name: 'pattern', material: id }"
      />
      <IconButton icon="copy-simple" label="Duplicate" @click="actions.duplicate(id)" />
      <IconButton icon="trash" label="Delete" keys="Delete" @click="actions.remove(id)" />
      <MenuButton :items="actions.menu(id)" label="More" />
    </SheetHead>
    <LargePicture :look="look" :tint="it.color" :opacity="it.opacity" :unit="ui.file.value.units.length" />

    <Section :title="look.kind === 'plain' ? 'Colour' : look.kind === 'pattern' ? 'Pattern' : 'Image'">
      <template v-if="it.texture" #aside>
        <span class="texture">texture</span>
        <button v-whole type="button" class="link mono clip" @click="model.doc.select([refOf('texture', it.texture)])">
          {{ it.texture }}
        </button>
      </template>
      <div v-if="isDrawn(look)" class="pattern">
        <MaterialPattern :id="id" :look="look" :usual="placeOf(wearers.map(w => w.node))" />
      </div>
      <p v-else-if="look.kind === 'missing'" class="note is-bad">
        {{ whyMissing(look) }} Until then the surface shows its colour only.
      </p>
      <TextureFields v-if="it.texture && look.kind !== 'pattern'" :id="it.texture" :look="look" />
      <LightRows v-if="imageLight" :light="imageLight" />
    </Section>

    <Section title="Shading">
      <Row label="Kind" class="kind" tip="Visual cues usually keep the same light everywhere; lit surfaces change with the lamps of the world.">
        <Picker :value="it.shading ?? 'unlit'" :options="SHADINGS" label="Kind of shading" @change="setShading">
          <template #value="{ option }"><span class="clip">{{ option?.label }}</span></template>
        </Picker>
      </Row>
      <p v-if="dark" class="note is-warned">
        The world has no light, so it is drawn black. <button type="button" class="link" @click="brighten">Add ambient light</button>
      </p>
      <template v-if="it.shading === 'standard'">
        <Row v-for="g in GLOSS" :key="g.key" :label="g.label" :tip="g.tip">
          <NumberInput
            :value="it[g.key] ?? g.usual" :label="g.label" unit="&nbsp;" :min="0" :max="1" :step="0.05"
            v-on="field(g.key, g.label, g.usual)"
          />
        </Row>
      </template>
      <Row v-if="lit" label="Own light" tip="Light the surface gives off by itself; black is none.">
        <ColorInput :value="it.emissive ?? '#000000'" label="Own light" :used="used" v-on="field('emissive', 'Own light', '#000000')" />
      </Row>
      <Row v-if="it.texture" label="Tint" tip="Multiplies the image; white leaves it as it is.">
        <ColorInput :value="it.color ?? '#ffffff'" label="Tint" :used="used" v-on="field('color', 'Tint', '#ffffff')" />
      </Row>
      <Row label="Opacity">
        <NumberInput :value="tidy(100 * (it.opacity ?? 1), 1)" label="Opacity" unit="%" :min="0" :max="100" :step="5" v-on="opacity" />
      </Row>
      <Row label="Seen from" tip="Which side of a surface is drawn. A cue panel is seen from its front only, unless both sides are drawn.">
        <Picker :value="it.side ?? 'front'" :options="SIDES" label="Seen from" @change="setSide" />
      </Row>
    </Section>
    <Wearers
      :users="wearers.map(w => ({ ref: w.ref, name: w.id, place: w.group ?? '' }))"
      none="Nothing wears it. Drag it from the tray onto a wall, or choose it on the wall's data sheet."
    />
  </div>
</template>

<style scoped>
.note { padding: 7px 0; font-size: var(--text-label); line-height: 17px; }
.note, .pattern :deep(.note) { border-bottom: 1px solid var(--rule); }
.note.is-bad { color: var(--red); }
.note.is-warned { color: var(--yellow); }
.texture { padding-right: 6px; }
/* A short label leaves the room to the words */
.kind :deep(.row__label) { width: 36px; }
</style>
