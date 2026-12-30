<script setup lang="ts">
// The data sheet of the task as a whole: how its trials are planned, when a session ends and what is
// written down of every trial.
import { computed } from 'vue'
import { needsSeed } from '../../../../compiler/trials.ts'
import type { Id } from '../../../../experiment/types.ts'
import { plural } from '../../../core/words.ts'
import { addBlock, namesOf, setEnd, setSeed, setTask } from '../../../task/edit.ts'
import { MAX_SEED } from '../../../../compiler/splitmix64.ts'
import { allFlows, parametersOf } from '../../../task/parts.ts'
import { useDesigner } from '../../context.ts'
import { useEdit } from '../../edit.ts'
import Button from '../../../../ui/parts/Button.vue'
import Figure from '../../../../ui/parts/Figure.vue'
import IconButton from '../../../../ui/parts/IconButton.vue'
import NumberInput from '../../../../ui/parts/NumberInput.vue'
import OnOff from '../../../../ui/parts/OnOff.vue'
import Row from '../../../../ui/parts/Row.vue'
import Section from '../../../../ui/parts/Section.vue'
import Words from '../../../../ui/parts/Words.vue'
import { endsByItself, plannedTrials, roughly } from '../../../task/session.ts'
import { useTaskActions } from '../actions.ts'
import { useTask } from '../store.ts'
import SheetHead from './SheetHead.vue'
import TaskRemarks from './TaskRemarks.vue'
import { vWhole } from '../../../../ui/whole.ts'

const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { rehearsal, expected } = store
const task = computed(() => store.task.value!)
const blocks = computed(() => task.value.trials?.blocks ?? [])
const whole = computed(() =>
  `${plural(namesOf(ui.file.value, 'state').length, 'state')}, ${plural(allFlows(task.value).length, 'transition')}`)
const planned = computed(() => plannedTrials(task.value))
const end = computed(() => task.value.end ?? {})
const recordable = computed(() => [
  ...Object.keys(task.value.variables ?? {}).map(id => ({ id, kind: 'variable' })),
  ...parametersOf(store.file.value).map(id => ({ id, kind: 'parameter' })),
  ...Object.keys(task.value.trials?.factors ?? {}).map(id => ({ id, kind: 'factor' })),
])
const isRecorded = (id: Id) => task.value.record?.perTrial?.includes(id) ?? false
const maxTrials = edit.field<number>('End after a number of trials', (draft, value) => setEnd(draft, { maxTrials: value }))
const maxMinutes = edit.field<number>('End after a time', (draft, value) => setEnd(
  draft, { maxDuration: Math.round(value * 60 * 1000) / 1000 }
))
const seed = edit.field<number>('Change the seed', (draft, value) => setSeed(draft, value))
const isDrawn = computed(() => Object.values(task.value.trials?.factors ?? {}).some(needsSeed))
const isNewEachTime = computed(() => task.value.trials?.seedPerSession === true)
const ORDERS = [
  { value: true, label: 'A new order', tip: 'Every session draws a seed of its own, and its record has it' },
  { value: false, label: 'This order', tip: 'Every session of every animal has the trials of the seed below' },
]
/** What a rehearsed session does instead of coming to its end; null if it does. */
const goesOn = computed(() => {
  if (expected.value?.bad) return expected.value.text.replace(/^but /, '')
  return rehearsal.value?.ended === 'too long' && !endsByItself(task.value) ? 'goes on until somebody ends it' : null
})
/** What stands in the rows until the figures come, so that nothing moves away under the pointer then. */
const NOT_YET = '\u2026'
/** '16 min' stands in the columns of figures and units; '1 h 10 min' is one piece. */
const takes = computed(() => {
  const text = rehearsal.value ? roughly(rehearsal.value.seconds) : NOT_YET
  const [, value = text, unit] = /^([\d.]+) (\w+)$/.exec(text) ?? []
  return { value, unit }
})
const setSpeed = (value: number) => { store.speed.value = value }
const speed = { change: setSpeed, move: setSpeed, start() {}, end() {}, cancel() {} }
function remove(): void {
  store.choose(null)
  if (edit.apply('Remove the task', draft => setTask(draft, null))) {
    ui.notify('Task removed; the world stays as it is', { undo: true })
  }
}
</script>

<template>
  <SheetHead :kind="whole" name="Task" fixed="A task has no name of its own" />
  <TaskRemarks />
  <Section
    title="Trials" :aside="planned ? `${planned} in ${plural(blocks.length, 'block')}` : 'not planned'"
  >
    <template v-if="blocks.length">
      <Row v-if="isDrawn" label="Every session" tip="An animal that meets the same order every day can learn the order instead of the task">
        <Words :value="isNewEachTime" :options="ORDERS" label="The order of the trials in every session" @change="actions.setSeedPerSession" />
      </Row>
      <Row label="Seed" tip="The same seed gives the same trials, in the same order. It stands in the experiment file.">
        <template v-if="task.trials?.seed !== undefined">
          <NumberInput :value="task.trials.seed" label="Seed" :min="0" :max="MAX_SEED" whole v-on="seed" />
          <IconButton icon="dice-five" label="Draw another seed" :size="24" @click="actions.drawAnotherSeed" />
        </template>
        <span v-else class="quiet">nothing is drawn</span>
      </Row>
      <p v-if="isDrawn && isNewEachTime" class="note">This seed is for rehearsals and for what is shown here. Every session draws
        another one and writes it down in its record.</p>
    </template>
    <template v-else>
      <p class="note">Trials are counted as the task starts them. With blocks they are planned before the session: how many, with
        which parameters, and what is drawn for each.</p>
      <Button icon="rows" class="wide" @click="edit.apply('Plan the trials in blocks', draft => { addBlock(draft) })">Plan them in
        blocks</Button>
    </template>
  </Section>
  <Section title="A session ends" aside="as soon as one is met">
    <Row v-if="blocks.length" label="Blocks done" tip="When the last planned trial has ended">
      <OnOff
        :value="end.whenBlocksDone ?? true" label="When the last block is done"
        @change="
          on => edit.apply(on ? 'End with the last block' : 'Go on after the last block', draft => setEnd(
            draft, { whenBlocksDone: on ? undefined : false }
          ))
        "
      />
    </Row>
    <Row label="After trials">
      <template v-if="end.maxTrials !== undefined">
        <NumberInput :value="end.maxTrials" label="After trials" :min="1" whole v-on="maxTrials" />
        <IconButton
          icon="x" label="No limit" :size="20" :icon-size="11"
          @click="edit.apply('No limit on trials', draft => setEnd(draft, { maxTrials: undefined }))"
        />
      </template>
      <button
        v-else type="button" class="link is-value"
        @click="edit.apply('End after a number of trials', draft => setEnd(draft, { maxTrials: planned || 100 }))"
      >Set a number</button>
    </Row>
    <Row label="After a time">
      <template v-if="end.maxDuration !== undefined">
        <NumberInput :value="end.maxDuration / 60" label="After a time" unit="min" :min="0.1" :digits="2" v-on="maxMinutes" />
        <IconButton
          icon="x" label="No limit" :size="20" :icon-size="11"
          @click="edit.apply('No limit on time', draft => setEnd(draft, { maxDuration: undefined }))"
        />
      </template>
      <button
        v-else type="button" class="link is-value"
        @click="edit.apply('End after a time', draft => setEnd(draft, { maxDuration: 3600 }))"
      >Set a time</button>
    </Row>
  </Section>
  <Section title="Rehearsed" aside="with a model animal" class="rehearsed">
    <Row
      label="It runs"
      tip="By the shortest way into a zone the task waits for, chosen at random. It stays there as long as leaving would stop a timer"
    >
      <NumberInput :value="store.speed.value" label="Speed of the model animal" unit="cm/s" :min="1" :max="150" v-on="speed" />
    </Row>
    <p v-if="store.cannotRun.value" class="note">The task cannot run yet: the checks say why.</p>
    <template v-else>
      <Row v-if="goesOn" label="A session"><span class="goes-on" :class="{ 'is-warned': expected?.bad }">{{ goesOn }}</span></Row>
      <Row v-else label="A session takes"><Figure :value="takes.value" :unit="takes.unit" /></Row>
      <Row label="Trials"><Figure :value="String(rehearsal?.trials.length ?? NOT_YET)" /></Row>
      <Row label="Rewards"><Figure :value="String(rehearsal?.rewards ?? NOT_YET)" /></Row>
      <p v-if="expected?.bad" class="note">{{ expected.tip }}</p>
    </template>
  </Section>
  <Section title="Recorded with every trial">
    <p class="note is-first">Besides its number, its block and its outcome.</p>
    <div v-for="{ id, kind } in recordable" :key="`${kind} ${id}`" class="recorded">
      <span v-whole class="recorded__name clip">{{ id }}</span><span class="recorded__kind">{{ kind }}</span>
      <OnOff :value="isRecorded(id)" :label="`Record ${id}`" @change="on => actions.setRecorded(id, on)" />
    </div>
    <p v-if="!recordable.length" class="note">Variables, block parameters and trial factors can be written into the trials table.
      This task has none.</p>
  </Section>
  <div class="foot"><Button kind="danger" icon="trash" @click="remove">Remove the task</Button></div>
</template>

<style scoped>
.note { padding: 6px 0 8px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.note.is-first { padding: 5px 0; border-bottom: 1px solid var(--rule); }
.wide { margin-left: -9px; }
/* As wide as cm/s, the widest unit among them: so the figures stand under each other */
.rehearsed :deep(.figure__unit) { min-width: 30px; }
.goes-on { padding: 4px 5px; line-height: 17px; text-align: right; overflow-wrap: anywhere; }
.goes-on.is-warned { color: var(--yellow); }
.recorded { display: flex; align-items: center; gap: 8px; min-height: var(--rule-row); border-bottom: 1px solid var(--rule); }
.recorded > * { flex: none; }
.recorded > .recorded__name { flex: 0 1 auto; font: var(--regular) var(--text-figure)/26px var(--mono); color: var(--ink); }
.recorded__kind { margin-right: auto; font-size: var(--text-note); color: var(--ink-3); }
.foot { margin: 24px 0 0 -9px; }
</style>
