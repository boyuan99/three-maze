<script setup lang="ts">
// The pattern editor: choose a kind by its picture, set its lengths and colours, and see what becomes
// of it: the tile that is written as an image, and the walls of a corridor as the animal sees them.
// Nothing changes in the experiment before one of the buttons at the foot is pressed; then it is one
// step that can be taken back.
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { fromCm } from '../../../compiler/units.ts'
import type { Color, Id } from '../../../experiment/types.ts'
import { idFrom } from '../../app/names.ts'
import { sizeIn } from '../../core/numbers.ts'
import { ref as refOf } from '../../core/refs.ts'
import { shapesOf } from '../../core/tree.ts'
import { isFloor } from '../../app/describe.ts'
import { averageColor, checkPattern, cyclesPerDegree, patternKind, patternPeriod, PATTERNS } from '../../generators/index.ts'
import type { PatternName, PatternSpec } from '../../generators/index.ts'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import { vTip } from '../../../ui/tip.ts'
import { aimName, useAim } from '../look/aim.ts'
import { useAnimal } from '../look/animal.ts'
import CorridorView from '../look/CorridorView.vue'
import { isDrawn, lightOfLook, lookOfPattern, useLooks } from '../look/patternEdit.ts'
import type { Look, PatternListeners } from '../look/patternEdit.ts'
import PatternFields from '../look/PatternFields.vue'
import LightScale from '../look/LightScale.vue'
import { withKind, withMeanLight } from '../look/patternValues.ts'
import { featureOf } from '../look/scales.ts'
import { distance, finenessOf, speciesById } from '../look/seen.ts'
import { addSkin, coloursOf, countWearers, nameFor, named, setSkin, shapesBehind, splitOff, wearersOf } from '../look/surfaces.ts'
import SurfacePicture from '../look/SurfacePicture.vue'
import { imageOf, lightOfPattern } from '../look/tiles.ts'

const ui = useDesigner()
const { model, bench } = ui
const looks = useLooks()
const aim = useAim()
const animal = useAnimal()
const close = () => { bench.dialog = null }

/** The material being changed, or null for a new one. */
const material: Id | null = bench.dialog?.name === 'pattern' ? bench.dialog.material ?? null : null
let before = looks.of(material)
const firstOf = (look: Look): PatternSpec => material !== null && isDrawn(look) ? look.spec
  : { kind: 'grating', period: 4, orientation: 90 }
const spec = shallowRef<PatternSpec>(checkPattern(firstOf(before)).spec)
if (before.kind === 'reading') {
  // Its image is being read from the disk: the pattern is known in a moment
  const stop = watch(() => looks.of(material), (look) => {
    if (look.kind === 'reading') return
    before = look
    spec.value = checkPattern(firstOf(look)).spec
    stop()
  })
}
const messages = ref<readonly string[]>([])
const dragging = ref(false)
const unit = computed(() => ui.file.value.units.length)

let saved = spec.value
const take = (wanted: PatternSpec) => {
  const fitted = checkPattern(wanted)
  messages.value = fitted.messages
  spec.value = fitted.spec
}
const listeners: PatternListeners = {
  change: take,
  start() {
    saved = spec.value
    dragging.value = true
  },
  move: take,
  end() { dragging.value = false },
  cancel() {
    dragging.value = false
    spec.value = saved
  },
}

// ---- kinds: each remembers what was set in it, so that looking at another loses nothing ----
const visited = reactive(new Map<PatternName, PatternSpec>())
const inKind = (kind: PatternName, like = spec.value) => visited.get(kind) ?? withKind(like, kind)
/** What the pictures of the other kinds take their colours from: they wait until a drag is over. */
const settled = shallowRef(spec.value)
watch([spec, dragging], () => { if (!dragging.value) settled.value = spec.value })
const samples = computed(() => new Map(PATTERNS.map(({ kind }) => [kind, lookOfPattern(inKind(kind, settled.value))])))
const look = computed(() => lookOfPattern(spec.value))
function choose(kind: PatternName): void {
  if (kind === spec.value.kind) return
  const next = inKind(kind)
  visited.set(spec.value.kind, spec.value)
  take(next)
}
const list = ref<HTMLElement | null>(null)
function onKindKey(event: KeyboardEvent): void {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  event.stopPropagation()
  const at = PATTERNS.findIndex(p => p.kind === spec.value.kind)
  choose(PATTERNS[(at + step + PATTERNS.length) % PATTERNS.length]!.kind)
  requestAnimationFrame(() => list.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
}

// ---- what it is ----
const PICTURE = 116
const period = computed(() => patternPeriod(spec.value))
/** One tile as a picture: a slanted pattern's is not square. */
const tile = computed(() => {
  const [across, up] = period.value ?? [10, 10]
  const perCm = PICTURE / Math.max(across, up), length = (value: number) => sizeIn(unit.value, fromCm(value, unit.value))
  const size = Math.abs(across - up) < 1e-6 ? length(across) : `${length(across)}\u2009\u00d7\u2009${length(up)}`
  return { perCm, width: across * perCm, height: up * perCm, size: `${size}\u2009${unit.value}` }
})
/** The size of the image that is written, pixels. */
const pixels = computed(() => {
  if (spec.value.kind === 'plain' || dragging.value) return null
  const { width, height } = imageOf(spec.value)
  return `${width}\u2009\u00d7\u2009${height}\u2009px`
})
const DISTANCES = [5, 20, 50, 100]
const acuity = computed(() => speciesById(animal.species).acuity)
const frequencies = computed(() => finenessOf(spec.value)
  && DISTANCES.map(away => ({ away, value: cyclesPerDegree(featureOf(spec.value), away) })))
const LIGHT_TIP = 'From black to white, beside the materials of this world. Cues that should differ in their pattern only stand '
  + 'at the same place: press one to make this pattern as bright.'
/** The other materials of the world with their light, those that are worn. */
const others = computed(() => {
  const worn = countWearers(ui.world.value)
  return Object.entries(ui.world.value.materials ?? {}).filter(([id]) => id !== material && worn.has(id)).flatMap(([id, it]) => {
    const look = looks.of(id), light = lightOfLook(look, it.color)
    return light ? [{ id, look, light: light.mean }] : []
  })
})
/** What the walls stand on and under in this world. */
const floor = computed((): Color => {
  const shape = ui.world.value.objects.flatMap(shapesOf).find(isFloor)
  const look = shape ? looks.of(shape.material ?? null) : null
  return isDrawn(look) ? averageColor(look.spec) : '#6f6f6f'
})

// ---- what becomes of it ----
const typed = ref<string | null>(null)
const name = computed(() => typed.value ?? nameFor(spec.value))
const wearers = computed(() => material === null ? [] : wearersOf(ui.world.value, material))
const title = material === null ? 'New pattern' : `Change ${material}`
const lead = computed(() => {
  if (material === null) return 'An image that repeats over a surface. Lengths are those on the wall.'
  const names = wearers.value.map(w => w.id)
  return names.length ? `${named(names, 'things')} ${names.length === 1 ? 'wears' : 'wear'} it.` : 'Nothing wears it yet.'
})
/** Of what is selected, whether it wears this material together with other things. */
const some = computed(() => {
  const own = new Set(shapesBehind(ui.world.value, aim.value).map(s => s.id))
  const mine = wearers.value.filter(w => own.has(w.id)).length
  return mine > 0 && mine < wearers.value.length
})
function add(use: boolean): void {
  const skin = looks.skinOf(spec.value), wanted = idFrom(name.value) || nameFor(spec.value)
  const refs = use ? aim.value : []
  model.doc.edit(use ? `${wanted} on ${aimName(refs)}` : `Add ${wanted}`, (draft) => {
    const id = addSkin(draft, skin, wanted)
    for (const shape of shapesBehind(draft.world, refs)) shape.material = id
    return use ? refs : [refOf('material', id)]
  })
  if (!use) {
    bench.panels.tray = true
    bench.tray = 'materials'
  }
  close()
}
function change(only: boolean): void {
  const once = before.kind === 'pattern' && before.once
  const skin = looks.skinOf(spec.value, { once, was: before })
  model.doc.edit(`Change ${material}`, (draft) => {
    setSkin(draft, only ? splitOff(draft, material!, aim.value) : material!, skin)
  })
  close()
}
</script>

<template>
  <Dialog :title="title" :lead="lead" :width="1000" @close="close">
    <div ref="list" class="kinds" role="radiogroup" aria-label="Kind of pattern" @keydown="onKindKey">
      <button
        v-for="{ kind, title: words, summary } in PATTERNS" :key="kind" v-tip="kind === spec.kind ? null : summary" type="button" role="radio" class="kind"
        :class="{ 'is-on': kind === spec.kind }" :aria-checked="kind === spec.kind" :tabindex="kind === spec.kind ? 0 : -1"
        :data-first="kind === spec.kind ? '' : undefined" @click="choose(kind)"
      >
        <SurfacePicture
          class="kind__picture" :look="kind === spec.kind ? look : samples.get(kind)!" :width="108" :height="60" :per-cm="6"
          :quick="dragging"
        />
        <span>{{ words }}</span>
      </button>
    </div>
    <div class="work">
      <section class="work__fields">
        <PatternFields
          :spec="spec" :unit="unit" :used="coloursOf(ui.world.value)" :messages="messages" :quick="dragging" v-on="listeners"
        />
        <p class="summary">{{ patternKind(spec.kind).summary }}</p>
      </section>
      <section class="work__views">
        <CorridorView
          :spec="spec" :sky="ui.world.value.environment?.background" :floor="floor" :quick="dragging"
        />
        <div class="facts">
          <figure class="tile">
            <SurfacePicture :look="look" :width="tile.width" :height="tile.height" :per-cm="tile.perCm" :quick="dragging" />
            <figcaption v-if="period">
              <span>One tile</span><span class="mono">{{ tile.size }}</span>
              <span v-if="pixels" class="mono quiet">{{ pixels }}</span>
            </figcaption>
            <figcaption v-else><span>One colour</span><span class="quiet">No image is needed</span></figcaption>
          </figure>
          <dl class="figures">
            <dt v-tip="LIGHT_TIP">Mean light</dt>
            <dd class="light">
              <LightScale
                :value="lightOfPattern(spec, dragging)" :others="others" :width="286"
                @match="light => take(withMeanLight(spec, light).spec)"
              />
            </dd>
            <template v-if="frequencies">
              <dt v-tip="'Cycles per degree of visual angle, seen head-on. Grey: more than the animal resolves.'">Head-on from</dt>
              <dd class="distances">
                <span v-for="f in frequencies" :key="f.away" class="distance" :class="{ 'is-lost': f.value > acuity }">
                  <b>{{ f.value.toFixed(3) }}</b><small>{{ distance(f.away) }}</small>
                </span>
                <span class="quiet unit">cycles/&deg;</span>
              </dd>
            </template>
          </dl>
        </div>
      </section>
    </div>
    <template #foot>
      <label v-if="material === null" class="name">
        <span class="quiet">Name</span><TextInput :value="name" label="Name of the material" mono @change="text => { typed = text }" />
      </label>
      <span v-else class="name" />
      <Button @click="close">Cancel</Button>
      <template v-if="material === null">
        <Button v-if="aim.length" kind="line" @click="add(false)">Only add it</Button>
        <Button kind="primary" @click="add(aim.length > 0)">{{ aim.length ? `Use on ${aimName(aim)}` : 'Add the material' }}</Button>
      </template>
      <template v-else>
        <Button v-if="some" kind="line" tip="Gives them a copy of their own first" @click="change(true)">Only on {{ aimName(aim) }}</Button>
        <Button kind="primary" @click="change(false)">{{ wearers.length > 1 ? `Change all ${wearers.length}` : 'Change it' }}</Button>
      </template>
    </template>
  </Dialog>
</template>

<style scoped>
.kinds { display: grid; grid-template-columns: repeat(8, minmax(0, 108px)); justify-content: space-between; column-gap: 10px; padding: 4px 0 2px; }
.kind { text-align: left; font-size: var(--text-label); line-height: 20px; color: var(--ink-2); border-radius: 0; }
.kind__picture { max-width: 100%; margin-bottom: 4px; transition: box-shadow var(--quick) var(--ease); }
.kind:hover .kind__picture { box-shadow: 0 0 0 1px var(--ink-3); }
.kind.is-on { color: var(--blue); font-weight: var(--medium); }
.kind.is-on .kind__picture { box-shadow: 0 0 0 1px var(--plate), 0 0 0 3px var(--blue); }
/* In a narrow window the fields get no more than they need, and the pictures what is left */
.work {
  display: grid; grid-template-columns: clamp(216px, 100% - 656px, 272px) minmax(0, 636px); justify-content: space-between; column-gap: 20px;
  margin-top: 14px;
}
.work__views { container-type: inline-size; }
.work__fields { border-top: 1px solid var(--rule-firm); }
.summary { padding: 8px 0; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.facts { display: grid; grid-template-columns: 232px 1fr; gap: 24px; margin-top: 14px; }
@container (max-width: 600px) { .facts { grid-template-columns: 1fr; } }
.tile { display: grid; grid-template-columns: 116px 1fr; gap: 12px; align-items: end; }
.tile figcaption { display: grid; font-size: var(--text-label); line-height: 17px; white-space: nowrap; }
.figures { display: grid; grid-template-columns: 92px 1fr; align-content: end; font-size: var(--text-label); line-height: 24px; }
.figures dt { color: var(--ink-3); border-top: 1px solid var(--rule); }
.figures dd { border-top: 1px solid var(--rule); color: var(--ink); font-family: var(--mono); }
.figures dd .quiet { font-family: var(--sans); }
.light { padding: 8px 0 2px; }
.distances { display: flex; gap: 16px; align-items: flex-start; padding-top: 3px; white-space: nowrap; }
.distance { display: grid; line-height: 17px; }
.distance b { font-weight: var(--regular); }
.distance small { font: var(--regular) var(--text-note)/15px var(--sans); color: var(--ink-3); }
.distance.is-lost b { color: var(--ink-3); }
.unit { line-height: 17px; }
.name { display: flex; align-items: center; gap: 8px; width: 240px; margin-right: auto; }
</style>
