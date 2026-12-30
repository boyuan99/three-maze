<script setup lang="ts">
// Repeats the selected things in a row, a ring or a grid. It lies where the data sheet is, not over the
// page, because the 3D view shows at once what will be made: the copies are really there, as a gesture
// of the document (src/designer/core/document.ts) that ends when one says so, or is taken back.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { Gesture } from '../../core/document.ts'
import { tidy } from '../../../ui/numbers.ts'
import { lengthsIn } from '../../core/numbers.ts'
import { isPlaced } from '../../core/refs.ts'
import { plural as count } from '../../core/words.ts'
import { useDesigner } from '../context.ts'
import { focusFirst } from '../../../ui/focus.ts'
import Button from '../../../ui/parts/Button.vue'
import Figure from '../../../ui/parts/Figure.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import OnOff from '../../../ui/parts/OnOff.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import Words from '../../../ui/parts/Words.vue'
import { useHold } from '../world/holding.ts'
import { nameOf } from '../world/names.ts'
import PairRow from '../world/PairRow.vue'
import { centerFor, copiesOf, firstPlan, MOST, radiusOf, repeatedOf, repeatThings, stepOfRing } from '../world/repeat.ts'
import type { Repeated, RepeatKind, RepeatPlan, RowAxis } from '../world/repeat.ts'
import { stepOf, thingsOf } from '../world/things.ts'

const ui = useDesigner()
const { bench, model } = ui
const { doc } = model
const refs = doc.selection.filter(ref => isPlaced(ref) && !model.isLocked(ref))
/** Null for what has no place, such as ambient light: then the dialog goes again at once. */
const found = repeatedOf(doc.scope, refs)
const what: Repeated = found ?? { middle: [0, 0, 0], size: [0, 0, 0], panels: false }
const plan = reactive(firstPlan(what, last))
const name = nameOf(thingsOf(doc.scope, refs))
const unit = doc.file.units.length
const step = stepOf(unit)
const most = Math.max(2, Math.floor(MOST / refs.length))

const KINDS: ReadonlyArray<{ value: RepeatKind, label: string }> = [
  { value: 'row', label: 'Row' }, { value: 'ring', label: 'Ring' }, { value: 'grid', label: 'Grid' },
]
const AXES: ReadonlyArray<{ value: RowAxis, label: string, tip: string }> = [
  { value: 0, label: 'Across', tip: 'From left to right, along x' }, { value: 2, label: 'Deep', tip: 'From far to near, along z' },
  { value: 1, label: 'Up', tip: 'One on top of the other' },
]

// ---- fields: lengths in the file's unit, kept in cm ----
const inUnit = (cm: number) => tidy(fromCm(tidy(cm), unit))
let before = ''
/** A field of a plan needs no gesture of its own: the whole dialog is one. Escape puts back a number that is being dragged. */
const setting = (set: (value: number) => void) =>
  ({ start() { before = JSON.stringify(plan) }, change: set, move: set, cancel() { Object.assign(plan, JSON.parse(before)) } })
const length = (set: (cm: number) => void) => setting(value => set(toCm(value, unit)))
/** The free space for a distance from middle to middle, and back; a negative distance goes the other way. */
const spaceIn = (every: number, axis: RowAxis) => Math.abs(every) - what.size[axis]
const everyFor = (space: number, every: number, axis: RowAxis) => (every < 0 ? -1 : 1) * Math.max(0, space + what.size[axis])
function turnRow(axis: RowAxis): void {
  // The space between them stays, not the distance: across a wall 11 cm is right, along it 110
  const { row } = plan
  const space = spaceIn(row.every, row.axis)
  Object.assign(row, { axis, every: everyFor(space, row.every, axis) })
}

// ---- the copies, live ----
const copies = computed(() => copiesOf(plan))
const words = computed(() => `Make ${count(copies.value, 'copy', 'copies')}${refs.length > 1 ? ` of ${refs.length} things` : ''}`)
let gesture: Gesture | null = null
const show = () => { if (gesture?.active) gesture.update(draft => repeatThings(draft, refs, plan)) }
const close = () => { bench.dialog = null }
function keep(): void {
  if (!gesture?.active || copies.value < 1) return
  gesture.commit(`Repeat ${name}`)
  Object.assign(last, { kind: plan.kind, grouped: plan.grouped })
  close()
  ui.notify(`${count(copies.value * refs.length, 'thing')} made`, { undo: true })
}

// ---- the page around it ----
const panel = ref<HTMLElement | null>(null)
/** As wide as the data sheet it lies over (DesignerApp.vue). */
const width = computed(() => `min(${ui.widths.value.inspector}px, 35vw)`)
const plate = () => document.querySelector<HTMLElement>('.plate')
const hole = ref('none')
/** Everything but the 3D view is dimmed. */
function measure(): void {
  const box = plate()?.getBoundingClientRect()
  if (!box) return
  const { left, top, bottom } = box, right = Math.min(box.right, panel.value?.offsetLeft ?? Infinity)
  const corners = [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]]
  hole.value = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${corners.map(([x, y]) => `${x}px ${y}px`).join(', ')})`
}
useHold({ panel: () => panel.value, plate, escape: close })
function onKey(event: KeyboardEvent): void {
  event.stopPropagation()
  if (event.key === 'Escape') close()
  else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) keep()
  else return
  event.preventDefault()
}
onMounted(() => {
  if (!found) return close()
  gesture = doc.begin(`Repeat ${name}`)
  show()
  measure()
  addEventListener('resize', measure)
  if (panel.value) focusFirst(panel.value)
})
watch(plan, show, { deep: true })
onBeforeUnmount(() => {
  removeEventListener('resize', measure)
  if (gesture?.active) gesture.cancel()
})
</script>

<script lang="ts">
/** What was chosen last time is offered again. */
const last: Partial<Pick<RepeatPlan, 'kind' | 'grouped'>> = {}
</script>

<template>
  <Teleport to=".designer">
    <div class="hold" :style="{ clipPath: hole }" />
    <section ref="panel" class="repeat" role="dialog" aria-label="Repeat" tabindex="-1" :style="{ width }" @keydown="onKey">
      <header class="repeat__head">
        <div>
          <h2 class="repeat__title">Repeat {{ name }}</h2>
          <p class="repeat__lead">Turn the view to look at it from all sides.</p>
        </div>
        <IconButton icon="x" label="Close without copies" keys="Escape" @click="close" />
      </header>
      <div class="repeat__body scroll">
        <Words :value="plan.kind" :options="KINDS" label="How to repeat it" class="repeat__kinds" @change="kind => { plan.kind = kind }" />
        <Section v-if="plan.kind === 'row'" title="Row">
          <Row label="In all">
            <NumberInput
              :value="plan.row.count" label="In all" whole unit="&nbsp;" :min="2" :max="most" data-first v-on="setting(n => { plan.row.count = n })"
            />
          </Row>
          <Row label="Goes"><Words :value="plan.row.axis" :options="AXES" label="Direction of the row" @change="turnRow" /></Row>
          <Row label="Every" tip="From the middle of one to the middle of the next; negative goes the other way">
            <NumberInput
              :value="inUnit(plan.row.every)" label="Every" :unit="unit" :units="lengthsIn(unit)" :step="step" v-on="length(cm => { plan.row.every = cm })"
            />
          </Row>
          <Row label="Space between">
            <NumberInput
              :value="inUnit(spaceIn(plan.row.every, plan.row.axis))" label="Space between" :unit="unit" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.row.every = everyFor(cm, plan.row.every, plan.row.axis) })"
            />
          </Row>
          <Row v-if="plan.row.axis !== 1" label="Rising by" tip="Each one higher than the one before; negative goes down">
            <NumberInput
              :value="inUnit(plan.row.rise)" label="Rising by" :unit="unit" :units="lengthsIn(unit)" :step="stepOf(unit, 0.1)"
              v-on="length(cm => { plan.row.rise = cm })"
            />
          </Row>
        </Section>
        <Section v-else-if="plan.kind === 'ring'" title="Ring">
          <Row label="In all">
            <NumberInput
              :value="plan.ring.count" label="In all" whole unit="&nbsp;" :min="2" :max="most" data-first v-on="setting(n => { plan.ring.count = n })"
            />
          </Row>
          <PairRow label="Centre">
            <NumberInput
              :value="inUnit(plan.ring.center[0])" axis="x" label="Centre x" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.ring.center = [cm, plan.ring.center[1]] })"
            />
            <NumberInput
              :value="inUnit(plan.ring.center[1])" axis="z" label="Centre z" :unit="unit" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.ring.center = [plan.ring.center[0], cm] })"
            />
          </PairRow>
          <Row label="Radius" tip="The first one stays; the centre moves away from it">
            <NumberInput
              :value="inUnit(radiusOf(plan.ring, what))" label="Radius" :unit="unit" :units="lengthsIn(unit)" :min="stepOf(unit, 0.1)" :step="step"
              v-on="length(cm => { plan.ring.center = centerFor(plan.ring, what, cm) })"
            />
          </Row>
          <Row label="Over" tip="From the first to the last. 360° is the whole ring; negative goes round to the right">
            <NumberInput
              :value="plan.ring.over" label="Over" unit="°" :min="-360" :max="360" :step="15"
              v-on="setting(degrees => { plan.ring.over = degrees || 360 })"
            />
          </Row>
          <Row label="One every">
            <Figure :value="String(tidy(Math.abs(stepOfRing(plan.ring)), 2))" unit="°" />
          </Row>
          <Row label="Turn with it" tip="Each faces the centre as the first one does; otherwise all look the same way">
            <OnOff :value="plan.ring.turns" label="Turn with the ring" @change="on => { plan.ring.turns = on }" />
          </Row>
        </Section>
        <Section v-else title="Grid">
          <PairRow label="In all">
            <NumberInput
              :value="plan.grid.across" axis="x" label="Across" whole :min="1" :max="Math.floor(most / plan.grid.deep)" data-first
              v-on="setting(n => { plan.grid.across = n })"
            />
            <NumberInput
              :value="plan.grid.deep" axis="z" label="Deep" whole :unit="'\u00a0'" :min="1" :max="Math.floor(most / plan.grid.across)"
              v-on="setting(n => { plan.grid.deep = n })"
            />
          </PairRow>
          <PairRow label="Every" tip="From middle to middle; negative goes the other way">
            <NumberInput
              :value="inUnit(plan.grid.everyX)" axis="x" label="Every, across" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.grid.everyX = cm })"
            />
            <NumberInput
              :value="inUnit(plan.grid.everyZ)" axis="z" label="Every, deep" :unit="unit" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.grid.everyZ = cm })"
            />
          </PairRow>
          <PairRow label="Space">
            <NumberInput
              :value="inUnit(spaceIn(plan.grid.everyX, 0))" axis="x" label="Space between, across" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.grid.everyX = everyFor(cm, plan.grid.everyX, 0) })"
            />
            <NumberInput
              :value="inUnit(spaceIn(plan.grid.everyZ, 2))" axis="z" label="Space between, deep" :unit="unit" :units="lengthsIn(unit)" :step="step"
              v-on="length(cm => { plan.grid.everyZ = everyFor(cm, plan.grid.everyZ, 2) })"
            />
          </PairRow>
        </Section>
        <Section v-if="refs.some(ref => ref.startsWith('object:'))" title="Then">
          <Row label="Group them" tip="All of them, with the original, in one group">
            <OnOff :value="plan.grouped" label="Group them" @change="on => { plan.grouped = on }" />
          </Row>
        </Section>
      </div>
      <footer class="repeat__foot">
        <Button @click="close">Cancel</Button>
        <Button kind="primary" :disabled="copies < 1" :tip="{ text: 'Keep them', keys: 'Ctrl+Enter' }" class="repeat__make" @click="keep">
          {{ words }}
        </Button>
      </footer>
    </section>
  </Teleport>
</template>

<style scoped>
.hold { position: fixed; inset: 0; z-index: 40; background: var(--veil); }
.repeat {
  position: fixed; z-index: 41; right: 0; top: var(--bar); bottom: 0; display: flex; flex-direction: column; border-left: 1px solid var(--rule);
  background: var(--page); outline: none; animation: arrive var(--slow) var(--ease);
}
@keyframes arrive { from { opacity: 0; transform: translateX(12px); } }
.repeat__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 12px 4px var(--margin); }
.repeat__title { font: 400 var(--text-dialog)/32px var(--serif); letter-spacing: -0.01em; color: var(--ink); overflow-wrap: anywhere; }
.repeat__lead { font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.repeat__body { flex: 1; min-height: 0; padding: 8px var(--margin) 24px; }
.repeat__kinds { margin: 0 -8px; }
.repeat__foot {
  display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px var(--margin); border-top: 1px solid var(--rule);
}
</style>
