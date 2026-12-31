<script setup lang="ts">
// The trials under the graph: a strip with a tick for each, the blocks they come in with the values of
// their parameters, and what is drawn anew for every trial. All of it can be changed where it stands.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { needsOwnSeed } from '../../../compiler/trials.ts'
import type { Id, Scalar } from '../../../experiment/types.ts'
import { capital } from '../../../experiment/words.ts'
import type { Scope } from '../../core/tree.ts'
import { addBlock, setBlockTrials, setParameter } from '../../task/edit.ts'
import { blockParametersOf, factorValues, wordsOf } from '../../task/parts.ts'
import { hasTrials, startsTrials } from '../../task/rules.ts'
import { endWords, stripLabels, stripOf, trialAt, trialX } from '../../task/session.ts'
import type { StripBlock } from '../../task/session.ts'
import { factorText, valueText } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import AddLine from '../../../ui/parts/AddLine.vue'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Splitter from '../../../ui/parts/Splitter.vue'
import { useTaskActions } from './actions.ts'
import { factorItems, parameterItems } from './addMenus.ts'
import ScalarField from './fields/ScalarField.vue'
import { pickKey, useTask } from './store.ts'
import WorldRun from './WorldRun.vue'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'

const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { expected } = store
const task = computed(() => store.task.value!)
const blocks = computed(() => task.value.trials?.blocks ?? [])
const isNewEachTime = computed(() => task.value.trials?.seed !== undefined && needsOwnSeed(task.value.trials))
const factors = computed(() => Object.entries(task.value.trials?.factors ?? {}).map(
  ([id, factor]) => {
    const what = factorValues(factor), all = 'values' in what ? [...new Set(what.values)].map(valueText).join(', ') : factorText(factor)
    const how = 'uniform' in factor ? 'any number' : 'choice' in factor ? 'by chance' : 'equally often'
    const most = 'balancedShuffle' in factor && factor.maxRun !== undefined ? `, at most ${factor.maxRun} in a row` : ''
    return { id, text: factorText(factor), how, tip: `${how}${most}: ${all}` }
  }
))
const parameters = computed(() => blockParametersOf(store.file.value).map(id => ({ id, words: wordsOf(store.file.value, id) })))
const picked = computed(() => pickKey(store.pick.value))
const setTrials = (id: Id) => edit.field<number>('Change the trials of a block', (draft, value) => setBlockTrials(draft, id, value))
const setValue = (block: Id, id: Id) => (draft: Scope, value: Scalar) => setParameter(draft, block, id, value)

// ---- its height ----

const part = ref<HTMLElement | null>(null)
const most = ref(520)
/** Two presses on the edge give 0: as high as it needs again. */
function setHeight(height: number): void {
  most.value = Math.max(120, (part.value?.parentElement?.clientHeight ?? 700) - 160)
  store.trialsHeight.value = height === 0 ? null : height
}

// ---- the strip ----

const holder = ref<HTMLElement | null>(null)
const width = ref(600)
const measureWidth = () => { width.value = Math.max(80, holder.value!.clientWidth) }
const observer = new ResizeObserver(measureWidth)
onMounted(() => {
  measureWidth()
  observer.observe(holder.value!)
})
onBeforeUnmount(() => observer.disconnect())
const strip = computed(() => stripOf(task.value, width.value))
const total = computed(() => strip.value.total)
const labels = computed(() => stripLabels(strip.value, width.value, text => text.length * 6.4))
/** The first and the last trial of a block. */
const numbersOf = ({ first, last }: StripBlock) => first === last ? String(first) : `${first}\u2013${last}`

/** The worlds, where there are several and the task goes into another one. */
const worlds = computed(() => {
  const all = Object.keys(ui.file.value.worlds)
  return all.length > 1 && (store.rehearsal.value?.worlds.length ?? 0) > 1 ? all : null
})

const at = ref<number | null>(null)
const over = (event: PointerEvent) => {
  at.value = trialAt(event.clientX - (event.currentTarget as Element).getBoundingClientRect().left, total.value, width.value)
}
/** What is planned for the trial under the pointer. */
const read = computed(() => {
  const trial = at.value === null ? undefined : ui.result.value.ir?.task?.trials?.trials[at.value - 1]
  if (!trial) return null
  return {
    trial: trial.trial, block: trial.block,
    values: Object.entries({ ...trial.params, ...trial.factors }).map(([id, value]) => ({ id, value: valueText(value) })),
  }
})
const press = () => { if (read.value) store.choose({ kind: 'block', id: read.value.block }) }
</script>

<template>
  <section
    ref="part" class="trials" aria-label="Trials"
    :style="store.trialsHeight.value === null ? {} : { height: `${store.trialsHeight.value}px`, maxHeight: 'none' }"
  >
    <Splitter
      :value="store.trialsHeight.value ?? part?.offsetHeight ?? 200" :min="40" :max="most" side="bottom"
      label="Height of the trials" :usual="0" @change="setHeight"
    />
    <header class="trials__head">
      <button type="button" class="trials__title" @click="store.choose({ kind: 'trials' })">Trials</button>
      <span v-if="blocks.length" class="trials__sum">
        <b>{{ total }}</b> in <b>{{ blocks.length }}</b>
        {{ blocks.length === 1 ? 'block' : 'blocks' }}<span v-if="isNewEachTime" class="trials__seed">, <span
          v-tip="{ text: `Shown here is the order of the seed ${task.trials!.seed}, as in a rehearsal`, side: 'top' }" class="trials__new"
        >a new order every session</span></span><span v-else-if="task.trials?.seed !== undefined" class="trials__seed">, seed
          <b>{{ task.trials.seed }}</b></span>
      </span>
      <IconButton
        v-if="!isNewEachTime && task.trials?.seed !== undefined" class="trials__seed" icon="dice-five" label="Draw another seed" :size="24"
        :icon-size="15"
        @click="actions.drawAnotherSeed"
      />
      <span v-if="read" class="trials__read clip">
        <b>{{ read.trial }}</b> {{ read.block }}<template v-for="one in read.values" :key="one.id">, {{ one.id }}
        <b>{{ one.value }}</b></template>
      </span>
      <span v-else class="trials__end">
        <span v-tip="{ text: `The session ${endWords(task)}`, side: 'top' }" class="clip">
          <span class="trials__whole">The session {{ endWords(task) }}</span>
          <span class="trials__brief">{{ capital(endWords(task)) }}</span>{{ expected ? expected.bad ? ',' : ';' : '' }}
        </span>
        <button
          v-if="expected" v-tip="{ text: expected.tip, side: 'top' }" type="button" class="trials__length"
          :class="{ 'is-warned': expected.bad }" @click="store.choose({ kind: 'trials' })"
        >{{ expected.bad ? expected.text : `expected: ${expected.text}` }}</button>
      </span>
    </header>
    <div class="trials__strip" :class="{ 'has-worlds': worlds }">
      <div ref="holder" class="trials__width" />
      <span v-if="worlds && blocks.length" class="trials__name is-blocks">blocks</span>
      <div class="trials__holder" :class="{ 'is-wide': !blocks.length }">
        <svg
          v-if="blocks.length" :width="width" height="28" role="img" :aria-label="`${total} trials in ${blocks.length} blocks`"
          @pointermove="over" @pointerleave="at = null" @click="press"
        >
          <rect class="strip__hit" x="0" y="0" :width="width" height="28" />
          <template v-if="strip.ticks">
            <path v-for="(path, look) in strip.paths" :key="look" class="strip__ticks" :class="`is-${look}`" :d="path" />
          </template>
          <template v-else>
            <rect
              v-for="(block, i) in strip.blocks" :key="block.id" class="strip__bar" :class="`is-${block.look}`" :x="block.from"
              :y="block.look.endsWith('low') ? 7 : 1"
              :width="Math.max(1, block.to - block.from - (i < strip.blocks.length - 1 ? 1 : 0))"
              :height="block.look.endsWith('low') ? 6 : 12"
            />
          </template>
          <rect v-if="at !== null" class="strip__at" :x="Math.max(0, trialX(at, total, width) - 1)" y="0" width="2" height="14" />
          <text v-for="label in labels" :key="label.x" :x="label.x" y="26" :text-anchor="label.end ? 'end' : 'start'">
            {{ label.text }}</text>
        </svg>
        <div v-else class="trials__none">
          <p v-if="hasTrials(task)">The task starts them one after another. Planned in blocks, trials can have parameters, and
            values that are drawn for each.</p>
          <p v-else-if="startsTrials(task)">The task starts trials and ends none, so none has an outcome: each lasts until the
            next one starts. A trial ends with the action “End the trial”.</p>
          <p v-else>The task starts none, so nothing is counted. A state can start a trial when it begins, and end it with an
            outcome.</p>
          <Button
            v-if="startsTrials(task)" kind="line" icon="rows"
            @click="actions.apply('Plan the trials in blocks', draft => ({ kind: 'block', id: addBlock(draft) }))"
          >Plan them in blocks</Button>
        </div>
      </div>
      <template v-if="worlds && store.rehearsal.value">
        <span class="trials__names">
          <span v-for="id in worlds" :key="id" v-whole class="trials__name clip">{{ id }}</span>
        </span>
        <WorldRun
          v-tip="{
            text: 'The world of each trial, as rehearsed by a model animal that chooses at random: it does well by luck alone', side: 'top',
          }"
          :rehearsal="store.rehearsal.value" :worlds="worlds" :width="width" :total="total || task.end?.maxTrials"
        />
      </template>
    </div>
    <div v-if="blocks.length" class="trials__tables" :class="{ 'has-many': parameters.length > 2 }">
      <div class="trials__table scroll"><table class="table">
        <thead>
          <tr>
            <th scope="col">Block</th><th scope="col" class="is-figure">Trials</th><th scope="col" class="is-figure">Numbers</th>
            <th v-for="{ id } in parameters" :key="id" scope="col" class="is-value">
              <button
                v-whole type="button" class="table__name clip" :class="{ 'is-picked': picked === `parameter:${id}` }"
                @click="store.choose({ kind: 'parameter', id })" @dblclick="actions.startRenaming('parameter', id)"
              >{{ id }}</button>
            </th>
            <th class="is-add">
              <MenuButton :items="parameterItems(actions)" label="Add a parameter" icon="plus" align="end">
                <Icon name="plus" :size="12" />
              </MenuButton>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(block, i) in blocks" :key="block.id" :class="{ 'is-picked': picked === `block:${block.id}` }">
            <th scope="row">
              <button
                v-whole type="button" class="table__block clip" @click="store.choose({ kind: 'block', id: block.id })"
                @dblclick="actions.startRenaming('block', block.id)"
              >{{ block.id }}</button>
            </th>
            <td class="is-figure">
              <NumberInput
                :value="block.trials" :label="`Trials of ${block.id}`" :min="1" :max="100000" whole v-on="setTrials(block.id)"
              />
            </td>
            <td class="is-figure table__numbers">{{ numbersOf(strip.blocks[i]!) }}</td>
            <td v-for="{ id, words } in parameters" :key="id" class="is-value">
              <ScalarField
                v-if="block.params?.[id] !== undefined" :value="block.params[id]" :words="words" :write="setValue(block.id, id)"
                :label="`${id} in ${block.id}`" :step="`Change ${id}`"
              />
              <button v-else type="button" class="table__missing" @click="actions.giveValue(block.id, id)">no value</button>
            </td>
            <td />
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td :colspan="4 + parameters.length">
              <AddLine what="Block" label="Add a block" @click="actions.addBlock()" />
            </td>
          </tr>
        </tfoot>
      </table></div>
      <div class="trials__table scroll"><table class="table is-factors">
        <colgroup><col class="table__names"><col></colgroup>
        <thead><tr><th scope="col" colspan="2">Drawn for every trial</th></tr></thead>
        <tbody>
          <tr
            v-for="factor in factors" :key="factor.id" :class="{ 'is-picked': picked === `factor:${factor.id}` }"
            @click="store.choose({ kind: 'factor', id: factor.id })" @dblclick="actions.startRenaming('factor', factor.id)"
          >
            <th scope="row"><button v-whole type="button" class="table__block clip">{{ factor.id }}</button></th>
            <td v-tip="{ text: factor.tip, side: 'top' }" class="is-figure">
              <span class="table__drawn"><span class="table__how">{{ factor.how }}</span><span class="clip">{{ factor.text }}</span></span>
            </td>
          </tr>
          <tr v-if="!factors.length"><td colspan="2" class="table__nothing">Nothing</td></tr>
        </tbody>
        <tfoot>
          <tr>
            <td colspan="2"><AddLine what="Factor" label="Add a factor" :items="factorItems(actions)" /></td>
          </tr>
        </tfoot>
      </table></div>
    </div>
  </section>
</template>

<style scoped>
.trials {
  position: relative; flex: none; display: flex; flex-direction: column; max-height: 31%; margin: 0 40px;
  border-top: 1px solid var(--ink); container-type: inline-size;
}
.trials__head {
  display: flex; align-items: center; gap: 12px; flex: none; min-height: 38px; padding-top: 4px; font-size: var(--text-label);
  color: var(--ink-3); white-space: nowrap;
}
.trials__title {
  flex: none; margin-left: -4px; padding: 0 4px; border-radius: var(--radius-s); font-size: var(--text-lead);
  font-weight: var(--semibold); letter-spacing: -0.01em; color: var(--ink);
}
.trials__title:hover { background: var(--wash); }
.trials__sum { flex: none; }
.trials__new { text-decoration: underline dotted var(--ink-4); text-underline-offset: 4px; }
.trials b { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-2); }
.trials__end, .trials__read { margin-left: auto; }
.trials__end { display: flex; gap: 4px; min-width: 0; }
.trials__length { flex: none; }
.trials__brief { display: none; }
@container (max-width: 760px) {
  .trials__whole { display: none; }
  .trials__brief { display: inline; }
}
/* The data sheet has these, too: the seed, when a session ends, how many trials there are */
@container (max-width: 560px) { .trials__seed { display: none; } }
@container (max-width: 460px) { .trials__end > .clip { display: none; } }
@container (max-width: 300px) { .trials__sum { display: none; } }
.trials__read { color: var(--ink-2); }
.trials__strip { flex: none; min-width: 0; margin: 2px 0 6px; }
.trials__strip.has-worlds { display: grid; grid-template-columns: 92px minmax(0, 1fr); }
.trials__width { grid-column: -2 / -1; height: 0; }
.trials__strip.has-worlds .trials__holder.is-wide { grid-column: 1 / -1; }
.trials__holder { min-width: 0; }
.trials__names { padding-right: 12px; }
.trials__name { display: block; font: var(--regular) var(--text-key)/13px var(--mono); color: var(--ink-3); }
.trials__name.is-blocks { font-family: var(--sans); font-size: var(--text-note); line-height: 15px; }
.trials__length {
  border-radius: var(--radius-s); color: var(--ink-2); text-decoration: underline dotted var(--ink-4); text-underline-offset: 4px;
}
.trials__length:hover { color: var(--ink); }
.trials__length.is-warned { color: var(--yellow); }
.trials__strip svg { display: block; overflow: visible; }
.trials__strip text { font: var(--regular) var(--text-key)/12px var(--mono); fill: var(--ink-3); white-space: pre; }
.strip__hit { fill: transparent; }
.strip__ticks { fill: none; stroke-width: 1; }
.strip__ticks.is-strong, .strip__ticks.is-strong-low { stroke: var(--ink); }
.strip__ticks.is-quiet, .strip__ticks.is-quiet-low { stroke: var(--tick); }
.strip__bar.is-strong, .strip__bar.is-strong-low { fill: var(--ink-2); }
.strip__bar.is-quiet, .strip__bar.is-quiet-low { fill: var(--tick); }
.strip__at { fill: var(--blue); }
.trials__none {
  display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 2px 0 18px;
  font-size: var(--text-label); line-height: 18px; color: var(--ink-3);
}
.trials__none p { max-width: 62ch; }

.trials__tables {
  flex: 0 1 auto; display: grid; grid-template-columns: minmax(0, 860px) minmax(200px, 300px); grid-template-rows: minmax(0, 1fr);
  gap: 0 40px; min-height: 0;
}
/* The free 8 px at the left are for the wash of a picked row, which begins a little before the words */
.trials__table { min-width: 0; min-height: 0; margin-left: -8px; padding: 0 0 12px 8px; overflow: auto; }
@container (max-width: 880px) { .trials__tables { grid-template-columns: minmax(0, 1fr) minmax(170px, 32%); gap: 0 28px; } }
/* Side by side there is no room for many parameters: the tables stand below each other and scroll as one */
@container (max-width: 880px) {
  .trials__tables.has-many { display: block; overflow: hidden auto; }
  .has-many .trials__table { overflow: auto hidden; }
}
@container (max-width: 520px) {
  .trials__tables { display: block; overflow: hidden auto; }
  .trials__table { overflow: auto hidden; }
}
/* Separate borders go along with a head that stays in view */
.table { width: 100%; border-collapse: separate; border-spacing: 0; }
.table th, .table td {
  height: 27px; padding: 0; border-bottom: 1px solid var(--rule); text-align: left; vertical-align: middle;
  font-weight: var(--regular); white-space: nowrap;
}
.table thead th {
  position: sticky; top: 0; z-index: 1; font-size: var(--text-label); color: var(--ink-3); border-bottom-color: var(--ink);
  background: var(--plate);
}
.table .is-figure { width: 84px; padding-left: 10px; text-align: right; font: var(--regular) var(--text-figure)/26px var(--mono); }
.table thead .is-figure { font: var(--regular) var(--text-label)/26px var(--sans); }
.table .is-figure :deep(.number) { width: 100%; }
.table .is-value { padding-left: 24px; text-align: right; }
.table .is-value :deep(.operand__text) { max-width: 160px; }
.table .is-value :deep(.operand) { max-width: 100%; }
.table .is-add { width: 28px; text-align: right; }
.table .is-add :deep(.menu-button) { min-width: 22px; height: 22px; color: var(--ink-3); }
.table__numbers { color: var(--ink-3); }
.table__block { max-width: 220px; min-width: 40px; font-weight: var(--medium); color: var(--ink); }
.table__name { max-width: 160px; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
.table__block:hover, .table__name:hover { color: var(--blue); }
.table__name.is-picked { color: var(--blue); }
.table__missing { padding: 0 5px; font-size: var(--text-label); font-style: italic; color: var(--ink-3); }
.table__missing:hover { color: var(--blue); }
.table tbody tr:hover { background: var(--wash); }
.table tbody tr.is-picked { background: var(--blue-wash); }
.table tbody tr.is-picked .table__block { color: var(--blue); }
.table tbody tr > :first-child { position: relative; }
.table tbody tr.is-picked > :first-child::before { content: ''; position: absolute; inset: 0 100% 0 -8px; background: var(--blue-wash); }
.table tfoot td { border-bottom: 0; }
.table.is-factors { table-layout: fixed; }
.table__names { width: 34%; }
.is-factors .is-figure { width: auto; color: var(--ink-2); font-size: var(--text-note); }
.table__drawn { display: flex; justify-content: flex-end; min-width: 0; padding-left: 12px; }
.table__how { flex: none; padding-right: 10px; font: var(--regular) var(--text-label)/26px var(--sans); color: var(--ink-3); }
.table__nothing { font-size: var(--text-label); color: var(--ink-3); }
@container (max-width: 880px) {
  .table__how { display: none; }
  .table__block { max-width: 132px; }
  .table .is-figure { width: 68px; }
  .table .is-value { padding-left: 14px; }
}
</style>
