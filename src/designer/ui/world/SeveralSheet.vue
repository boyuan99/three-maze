<script setup lang="ts">
// The data sheet of several things at once: how they stand to one another, the figures they share
// ('mixed' where they differ; what is typed there goes to all of them), and what one does with many:
// line up, space out, turn, mirror, group, repeat.
import { computed } from 'vue'
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import type { Light } from '../../../experiment/types.ts'
import { capital } from '../../../experiment/words.ts'
import { lengthsIn, sizeIn } from '../../core/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import SurfaceFields from '../look/SurfaceFields.vue'
import ActionLine from '../../../ui/parts/ActionLine.vue'
import ColorInput from '../parts/ColorInput.vue'
import Figure from '../../../ui/parts/Figure.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import CollisionRow from './CollisionRow.vue'
import CommandButtons from './CommandButtons.vue'
import Drawing from './Drawing.vue'
import { planOf } from './drawing.ts'
import { footprintsAmong } from './footprints.ts'
import { intensityStep, writeLight } from './lights.ts'
import { lightName } from './lines.ts'
import MeasureRow from './MeasureRow.vue'
import PairRow from './PairRow.vue'
import PlaceRow from './PlaceRow.vue'
import Remarks from './Remarks.vue'
import { useSheet } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import SizeRow from './SizeRow.vue'
import { setSpacing, spacingOf } from './spacing.ts'
import type { Axis } from './spacing.ts'
import { allHave, common, spanOf, stepOf } from './things.ts'
import type { Measure } from './things.ts'

const props = defineProps<{ targets: readonly Ref[], width: number }>()
const sheet = useSheet(() => props.targets)
const { ui, edit, things, unit, locked, named, remarks, shapes } = sheet
const have = (measure: Measure) => allHave(things.value, measure)
const only = (kind: string) => things.value.every(thing => thing.kind === kind)
const rows = computed(() => {
  const list: Array<{ measure: Measure, label: string, tip?: string }> = []
  const add = (measure: Measure, label: string, tip?: string) => { if (have(measure)) list.push({ measure, label, tip }) }
  add('length', 'Length')
  if (!have('depth')) add('width', 'Width')
  add('diameter', 'Diameter')
  add('height', 'Height')
  add('thickness', 'Thickness')
  if (only('floor')) add('top', 'Top at')
  else if (only('spawn')) add('base', 'Feet at')
  else if (only('light')) add('base', 'Height')
  else add('base', 'Base', 'The height of the lowest point of each')
  add('turned', only('wall') ? 'Direction' : only('spawn') ? 'Heading' : 'Turned')
  return list
})
const names = computed(() => things.value.slice(0, 40)
  .map(({ kind, id }) => kind === 'light' ? lightName(ui.world.value, Number(id)) : id).join(', '))
const span = computed(() => spanOf(things.value))
const drawing = computed(() => {
  const world = ui.scene.value.ir?.world
  return world && span.value ? planOf(footprintsAmong(world, props.targets), props.width, unit.value) : null
})

// ---- the space between them ----
const AXIS_NAMES = ['x', 'y', 'z'] as const
const spacing = computed(() => spacingOf(things.value))
const spread = (axis: Axis) =>
  edit.field<number>(`Space between ${named.value}`, (draft, value) => setSpacing(draft, props.targets, axis, value))

// ---- lights have a look of their own ----
const lights = computed(() => only('light') ? things.value.map(thing => thing.light!) : [])
const light = <T,>(what: string, change: (light: Light, value: T) => void) => edit.field<T>(`${what} of ${named.value}`, (draft, value) => {
  for (const ref of props.targets) writeLight(draft, ref, l => change(l, value))
})
const setColor = light<string>('Colour', (l, value) => { l.color = value })
const setIntensity = light<number>('Intensity', (l, value) => { l.intensity = value })
/** The finest step any of them takes. */
const step = computed(() => Math.min(...lights.value.map(l => intensityStep(l, unit.value))))

const ACTIONS = ['group', 'duplicate', 'array', 'delete'] as const
</script>

<template>
  <template v-if="things.length">
    <SheetHead :refs="targets" :kind="names" :title="capital(named)" />
    <Remarks :remarks="remarks" />
    <Drawing v-if="drawing" :drawing="drawing" class="sheet__drawing" />
    <Section v-if="lights.length" title="Light">
      <Row label="Colour">
        <ColorInput :value="common(lights.map(l => l.color ?? DEFAULTS.lightColor))" label="Colour" v-on="setColor" />
      </Row>
      <Row label="Intensity">
        <NumberInput
          :value="common(lights.map(l => l.intensity ?? DEFAULTS.intensity))" label="Intensity" unit="&nbsp;" :min="0" :step="step"
          v-on="setIntensity"
        />
      </Row>
    </Section>
    <Section v-if="rows.length || shapes.length || have('width')" title="Geometry" aside="each">
      <SizeRow v-if="have('width') && have('depth')" :sheet="sheet" />
      <MeasureRow v-for="row in rows" :key="row.measure" :sheet="sheet" :measure="row.measure" :label="row.label" :tip="row.tip" />
      <CollisionRow v-if="shapes.length" :sheet="sheet" />
    </Section>
    <Section title="Arrange" aside="together">
      <Row v-if="span" label="Span" tip="The box around all of them: across, up, deep">
        <Figure :value="sizeIn(unit, ...span)" :unit="unit" />
      </Row>
      <PlaceRow :sheet="sheet" label="Middle" tip="Of all of them: they move as one" />
      <component
        :is="spacing.length > 1 ? PairRow : Row" v-if="spacing.length" :label="spacing.length > 1 ? 'Space' : 'Space between'"
        tip="The free space from one to the next; the first stays where it is"
      >
        <NumberInput
          v-for="({ axis, gap }, i) in spacing" :key="axis" :value="gap" :axis="AXIS_NAMES[axis]"
          :label="`Space between, along ${AXIS_NAMES[axis]}`"
          :unit="i === spacing.length - 1 ? unit : ''" :units="lengthsIn(unit)" :step="stepOf(unit, 0.5)" :disabled="locked" v-on="spread(axis)"
        />
      </component>
      <Row label="Line up">
        <CommandButtons :ids="['align-left', 'align-center-x', 'align-right']" />
        <CommandButtons :ids="['align-far', 'align-center-z', 'align-near']" />
      </Row>
      <Row label="Equal gaps" tip="The outer two stay where they are"><CommandButtons :ids="['distribute-x', 'distribute-z']" /></Row>
      <Row label="Turn, mirror">
        <CommandButtons :ids="['turn-left', 'turn-right']" />
        <CommandButtons :ids="['mirror-x', 'mirror-z']" />
      </Row>
    </Section>
    <SurfaceFields v-if="shapes.length" :refs="shapes" />
    <div class="actions">
      <ActionLine
        v-for="id in ACTIONS" :key="id" :icon="ui.command(id).icon ?? ''" :label="ui.command(id).title" :keys="ui.command(id).keys?.[0]"
        :danger="id === 'delete'" :disabled="!ui.can(id)" @click="ui.run(id)"
      />
    </div>
  </template>
</template>

<style scoped>
.actions { margin-top: 20px; border-top: 1px solid var(--rule-firm); }
</style>
