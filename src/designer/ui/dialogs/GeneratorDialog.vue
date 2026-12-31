<script setup lang="ts">
// Building a maze from its lengths: a new experiment, another world of this one, a part to put into
// the world, or other values for a maze that was made here (bench.dialog, src/designer/app/workbench.ts).
// On the left what can be built, then its parameters, on the right the plan, drawn anew with every
// change. The button says what it will do.
import { computed, defineAsyncComponent, nextTick, onMounted, ref, shallowReactive, shallowRef, toRaw } from 'vue'
import { formatNumber, tidy } from '../../../ui/numbers.ts'
import { plural } from '../../core/words.ts'
import { emptyExperiment } from '../../core/worlds.ts'
import { defaultValues, generatorById } from '../../generators/index.ts'
import type { Generator, ParameterValue, ParameterValues } from '../../generators/index.ts'
import { useDesigner, useFiles } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Icon from '../../../ui/parts/Icon.vue'
import Words from '../../../ui/parts/Words.vue'
import { usePlates } from '../start/atlas.ts'
import { actionText, buildForm, hasTask, startValues } from '../start/form.ts'
import type { Purpose } from '../start/form.ts'
import { addMazeWorld, changeMaze, insertPart, newExperiment } from '../start/make.ts'
import MazeForm from '../start/MazeForm.vue'
import MazePlates from '../start/MazePlates.vue'
import { PLAN_INK } from '../start/plans.ts'
import PlanView from '../start/PlanView.vue'
import { vWhole } from '../../../ui/whole.ts'
import { planSvg } from '../../analysis/index.ts'

// Three dimensions are fetched only when somebody looks at them
const Maze3d = defineAsyncComponent(() => import('../start/Maze3d.vue'))

const ui = useDesigner()
const files = useFiles()
const { bench, model } = ui
const asked = toRaw(bench.dialog)!
const purpose: Purpose = asked.name === 'generator' ? asked.mode : 'new'
// Shallow: generators and values are plain objects that the generators clone
const chosen = shallowRef<Generator | null>(asked.name === 'generator' ? generatorById(asked.generator) : null)
// Where a part goes is decided when it is asked for, while the pointer still is over the drawing: on the grid
const grid = bench.snap.enabled ? bench.snap.grid : 0.1
const place = (ui.viewport.value?.focusPoint() ?? [0, 0, 0]).map(v => tidy(Math.round(v / grid) * grid)) as [number, number, number]

const plates = usePlates(purpose === 'insert' ? 'part' : 'maze')
/** What was typed for each maze, so that looking at another one loses nothing. */
const typed = shallowReactive(new Map<string, ParameterValues>())
/** What the form begins with: the generator's own values, or those the maze was made from. */
const first = (generator: Generator): ParameterValues =>
  asked.name === 'generator' && asked.generator === generator.id ? startValues(generator, asked.values) : defaultValues(generator)

const valuesFor = (generator: Generator) => typed.get(generator.id) ?? first(generator)
const values = computed(() => chosen.value ? valuesFor(chosen.value) : {})
// A task is made for a new experiment, and with the first maze of one that has none yet
const withTask = computed(() => purpose === 'new' || purpose === 'change' || (purpose === 'world' && !ui.file.value.task))
const form = computed(() => chosen.value && buildForm(chosen.value, values.value as ParameterValues, { withTask: withTask.value }))
const changed = computed(() => !!chosen.value && JSON.stringify(values.value) !== JSON.stringify(first(chosen.value)))
const facts = computed(() => {
  const drawing = form.value?.drawing
  // A part is drawn on a piece of ground that does not come with it
  if (!drawing || purpose === 'insert') return ''
  const { x0, x1, z0, z1 } = drawing.bounds, zones = Object.keys(form.value!.scene!.zones).length
  const size = `${formatNumber(x1 - x0, 1)} \u00d7 ${formatNumber(z1 - z0, 1)} cm outside`
  return zones ? `${size}, ${plural(zones, 'zone')}` : size
})
const remarks = computed(() => {
  const keeps = purpose === 'world' && !!ui.file.value.task && !!chosen.value && hasTask(chosen.value)
  return [...form.value?.notes ?? [], ...keeps ? ['The experiment keeps its task. The zones of this maze can be used in it.'] : []]
})

const set = (key: string, value: ParameterValue) =>
  typed.set(chosen.value!.id, { ...values.value, [key]: value } as ParameterValues)
const reset = () => typed.delete(chosen.value!.id)
const close = () => { bench.dialog = null }

async function make(): Promise<void> {
  const { value: generator } = chosen
  if (!generator) return
  const used = valuesFor(generator)
  const { scene } = buildForm(generator, used)
  if (!scene) return
  if (purpose === 'new') {
    const { file, options } = newExperiment(generator, used, scene)
    return files.create(file, options)
  }
  close()
  if (purpose === 'world') {
    const name = addMazeWorld(model, generator, used, scene)
    bench.workspace = 'world'
    ui.notify(`World ${name} added`, { undo: true, tone: 'good' })
  } else if (purpose === 'insert') insertPart(model, generator, scene, place)
  else changeMaze(model, generator, used, scene)
}
/** The designs are on the first page: this experiment is closed for it, which asks about what is not saved. */
async function toDesigns(): Promise<void> {
  close()
  await files.close()
}
const makeEmpty = () => files.create(emptyExperiment())

const action = computed(() => chosen.value ? actionText(purpose, chosen.value) : '')
const title = computed(() => chosen.value?.title ?? 'New experiment')
const lead = computed(() => chosen.value?.summary ?? 'Begin with a plan. Every length, wall and zone can be changed afterwards.')
const thumbnails = computed(() => plates.value.map(({ drawing }) =>
  planSvg(drawing, { style: 'thumbnail', width: 32, height: 32, colors: PLAN_INK })))

const LOOKS = [
  { value: 'plan', label: 'Plan' }, { value: 'outside', label: 'From outside' }, { value: 'start', label: 'What the animal sees' },
] as const
const look = ref<(typeof LOOKS)[number]['value']>('plan')

const list = ref<HTMLElement | null>(null)
/** From the plates to the numbers of one, by a press or Enter; the keyboard goes on from its place in the list. */
async function choose(id: string): Promise<void> {
  chosen.value = generatorById(id)
  await nextTick()
  list.value?.querySelector<HTMLElement>('.is-chosen')?.focus()
}
function listKey(event: KeyboardEvent, index: number): void {
  const by = { ArrowDown: 1, ArrowUp: -1 }[event.key]
  if (!by) return
  event.preventDefault()
  const next = Math.max(0, Math.min(plates.value.length - 1, index + by))
  chosen.value = plates.value[next]!.generator
  ;(list.value?.children[next]?.firstElementChild as HTMLElement | undefined)?.focus()
}
onMounted(() => list.value?.querySelector<HTMLElement>('.is-chosen')?.scrollIntoView({ block: 'nearest' }))
</script>

<template>
  <Dialog :title="title" :lead="lead" :width="1160" :height="800" @close="close">
    <div class="maker" :class="{ 'is-choosing': !chosen, 'is-alone': purpose === 'change' }">
      <div v-if="!chosen" class="maker__plates scroll">
        <MazePlates :chosen="null" :most="200" @choose="choose" @make="choose" />
      </div>
      <template v-else>
        <ul v-if="purpose !== 'change'" ref="list" class="maker__list scroll" aria-label="What to build">
          <li v-for="(plate, index) in plates" :key="plate.id">
            <button
              v-whole="'.choice__title'" type="button" class="choice" :class="{ 'is-chosen': plate.id === chosen.id }"
              :aria-pressed="plate.id === chosen.id" :tabindex="plate.id === chosen.id ? 0 : -1"
              @click="chosen = plate.generator" @keydown="listKey($event, index)"
            >
              <!-- eslint-disable-next-line vue/no-v-html : planSvg() escapes the names in it -->
              <span class="choice__plan" v-html="thumbnails[index]" /><span class="choice__title clip">{{ plate.generator.title }}</span>
            </button>
          </li>
        </ul>
        <div class="maker__form scroll">
          <MazeForm :key="chosen.id" :form="form!" :values="values as ParameterValues" @change="set" />
        </div>
        <div class="maker__side">
          <Words :value="look" :options="LOOKS" label="Drawing" class="maker__looks" @change="value => { look = value }" />
          <PlanView v-if="look === 'plan'" :drawing="form!.drawing" class="maker__plan" />
          <Maze3d v-else :key="chosen.id" :scene="form!.scene" :title="chosen.title" :look="look" class="maker__plan" />
          <div class="maker__notes">
            <p v-for="note in remarks" :key="note" class="maker__note"><Icon name="info" :size="14" />{{ note }}</p>
            <p class="maker__facts">{{ facts }}</p>
          </div>
        </div>
      </template>
    </div>
    <template #foot>
      <Button v-if="chosen && changed" icon="arrow-counter-clockwise" class="maker__reset" @click="reset">
        {{ purpose === 'change' ? 'As it was' : 'Default values' }}
      </Button>
      <div v-if="!chosen" class="maker__others">
        <Button icon="file-plus" @click="makeEmpty">Empty world</Button>
        <Button v-if="bench.screen === 'edit'" icon="folder-open" @click="toDesigns">Ready-made designs</Button>
      </div>
      <Button @click="close">Cancel</Button>
      <Button
        v-if="chosen" kind="primary" :disabled="!form?.scene" :tip="{ text: action, keys: 'Ctrl+Enter' }" @click="make()"
      >
        {{ action }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
/* To the edges of the dialog: each column scrolls by itself */
.maker {
  display: grid; grid-template-columns: auto 348px minmax(0, 1fr); height: calc(100% + 24px); margin: -4px -24px -20px;
  border-top: 1px solid var(--rule);
}
.maker.is-choosing { display: block; }
.maker.is-alone { grid-template-columns: 348px minmax(0, 1fr); }
.maker__plates { height: 100%; padding: 28px 40px 32px; }
.maker__list { width: 200px; padding: 8px; border-right: 1px solid var(--rule); background: var(--page); }
.choice {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 40px; padding: 0 8px; border-radius: var(--radius-m);
  color: var(--ink-2);
}
.choice:hover { background: var(--wash); color: var(--ink); }
.choice.is-chosen { --ink-2: var(--blue); background: var(--blue-wash); color: var(--blue); font-weight: var(--medium); }
.choice__plan { flex: none; width: 32px; height: 32px; }
.choice__plan :deep(svg) { display: block; }
.maker__form { padding: 16px 20px 24px; border-right: 1px solid var(--rule); }
.maker__side { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.maker__looks { flex: none; padding: 8px 16px 0; }
.maker__plan { flex: 1; }
.maker__notes { flex: none; padding: 8px 24px 16px; }
.maker__note { display: flex; gap: 8px; margin-top: 4px; font-size: var(--text-label); line-height: 18px; color: var(--ink-2); }
.maker__note .icon { margin-top: 2px; color: var(--ink-3); }
.maker__facts { margin-top: 8px; font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink-3); }
.maker__reset, .maker__others { margin-right: auto; margin-left: -9px; }
.maker__others { display: flex; gap: 8px; }

/* Less room: the drawing keeps its place, and the list shows only the pictures (a tooltip names them) */
@media (max-width: 900px) {
  .maker { grid-template-columns: auto 316px minmax(0, 1fr); }
  .maker.is-alone { grid-template-columns: 316px minmax(0, 1fr); }
  .maker__list { width: 64px; }
  .choice { gap: 0; }
  .choice__title { flex: none; width: 0; }
}
</style>
