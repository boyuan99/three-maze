<script setup lang="ts">
// A rule that takes the animal into another world while a session runs: from where, when, to where, and
// what is seen in between. The rule is written out as a sentence while it is made, and rehearsed, so
// that one sees in which trials it will do something before it is part of the task
// (src/designer/task/rules.ts writes it there).
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { needsOwnSeed } from '../../../compiler/trials.ts'
import { MOST_IN_LAST } from '../../../experiment/types.ts'
import type { ExperimentFile, Id } from '../../../experiment/types.ts'
import { capital, enumerated } from '../../../experiment/words.ts'
import { idFrom } from '../../app/names.ts'
import { idProblem } from '../../core/tree.ts'
import { duplicateWorld } from '../../core/worlds.ts'
import { plural } from '../../core/words.ts'
import type { Rehearsal } from '../../task/rehearse.ts'
import {
  conditionPhrase, givesRewards, goodOutcomes, hasTrials, likelyTarget, needsSuccess, removeRule, replaceRule, rewardsWithin, rulePhrase,
  ruleProblem, unseenText, writeRule,
} from '../../task/rules.ts'
import type { Condition, Rule } from '../../task/rules.ts'
import { plannedTrials, roughly } from '../../task/session.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import AddLine from '../../../ui/parts/AddLine.vue'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import Icon from '../../../ui/parts/Icon.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Picker from '../../../ui/parts/Picker.vue'
import Section from '../../../ui/parts/Section.vue'
import TextInput from '../../../ui/parts/TextInput.vue'
import Words from '../../../ui/parts/Words.vue'
import { drawSeed } from '../task/actions.ts'
import MaxRunRow from '../task/fields/MaxRunRow.vue'
import OutcomeChoice from '../task/fields/OutcomeChoice.vue'
import PassageFields from '../task/fields/PassageFields.vue'
import { namesIn } from '../task/menus.ts'
import Phrase from '../task/Phrase.vue'
import { createRehearser } from '../task/rehearser.ts'
import { useTask } from '../task/store.ts'
import WorldPlan from '../task/WorldPlan.vue'
import WorldRun from '../task/WorldRun.vue'
import { vTip } from '../../../ui/tip.ts'

const ui = useDesigner()
const { bench, file } = ui
const store = useTask()
const edit = useEdit()
const asked = bench.dialog?.name === 'switch' ? bench.dialog : null
const changing = store.changing.value
store.changing.value = null
const task = computed(() => file.value.task)
const worlds = computed(() => Object.keys(file.value.worlds))
const worldOptions = computed(() => worlds.value.map(
  id => ({ value: id, label: id, hint: id === file.value.initialWorld ? 'sessions start here' : undefined })
))
const close = () => { bench.dialog = null }

// ---- the form ----

const other = (than: Id) => likelyTarget(file.value, than)
const start = asked?.from ?? ui.worldId.value
const form = reactive({
  /** The world of every trial is settled beforehand, by one of two plans. */
  every: false, plan: 'blocks' as 'blocks' | 'chance',
  from: start, to: other(start), kind: (asked?.zone ? 'zone' : hasTrials(task.value) ? 'trials' : 'time') as Condition['kind'],
  /** What is set for each kind of condition: looking at another one loses nothing. */
  when: {
    trials: { kind: 'trials', count: 20 }, rewards: { kind: 'rewards', count: 20 },
    row: { kind: 'row', count: 5, outcomes: task.value ? goodOutcomes(task.value) : [] },
    last: { kind: 'last', count: 8, inLast: 10, outcomes: task.value ? goodOutcomes(task.value) : [], among: null },
    zone: { kind: 'zone', zone: asked?.zone ?? '', edge: 'enter' }, time: { kind: 'time', seconds: 600, wait: hasTrials(task.value) },
  } as { [Kind in Condition['kind']]: Extract<Condition, { kind: Kind }> },
  blocks: [] as Array<{ id: Id, trials: number, world: Id }>,
  even: true, maxRun: undefined as number | undefined, weights: {} as Record<Id, number>,
  passage: { spawn: null, transition: null } as Pick<Rule, 'spawn' | 'keeps' | 'transition'>,
})
const before = changing?.rule
if (before) {
  form.every = before.kind !== 'rule'
  form.passage = { spawn: before.spawn, keeps: before.keeps, transition: before.transition }
}
if (before?.kind === 'rule') {
  const { from, to, when } = before
  Object.assign(form, { from, to, kind: when.kind })
  Object.assign(form.when, { [when.kind]: { ...when } })
} else if (before?.kind === 'chance') {
  form.plan = 'chance'
  form.even = before.weights === null
  form.maxRun = before.maxRun
  before.worlds.forEach((id, i) => { form.weights[id] = before.weights?.[i] ?? 1 })
}
/** The blocks there are, each in a world: one after the other in turn. */
function fillBlocks(): void {
  const there = task.value?.trials?.blocks ?? [], all = there[0]?.trials ?? task.value?.end?.maxTrials ?? 60
  const list = there.length > 1 ? there : [0, 1, 2].map(i => ({
    id: `${there[0]?.id ?? 'part'}${i + 1}`,
    // Together as many as before: 100 are 33, 34 and 33
    trials: Math.max(1, Math.round((all * (i + 1)) / 3) - Math.round((all * i) / 3)),
  }))
  form.blocks = list.map(({ id, trials }, i) => ({ id, trials, world: worlds.value[i % worlds.value.length]! }))
}
if (before?.kind === 'blocks') form.blocks = before.blocks.map(block => ({ ...block }))
else fillBlocks()
for (const id of worlds.value) form.weights[id] ??= before?.kind === 'chance' ? 0 : 1

const zones = computed(() => Object.keys(file.value.worlds[form.from]?.zones ?? {}))
watch(() => form.from, (from, was) => {
  if (form.to === from) form.to = was !== undefined && worlds.value.includes(was) ? was : other(from)
})
watch(zones, (ids) => { if (!ids.includes(form.when.zone.zone)) form.when.zone.zone = ids[0] ?? '' }, { immediate: true })
watch(worlds, (now) => {
  for (const id of now) form.weights[id] ??= 1
  if (form.to === form.from) form.to = other(form.from)
  if (new Set(form.blocks.map(block => block.world)).size < 2) fillBlocks()
})
const spawns = computed(() => {
  const targets = form.every ? worlds.value : [form.to]
  return namesIn(file.value, 'spawns', targets).filter(one => one.worlds.length === targets.length).map(one => one.id)
})
watch(spawns, (now) => { if (form.passage.spawn !== null && !now.includes(form.passage.spawn)) form.passage.spawn = null })

const when = computed((): Condition => {
  const chosen = form.when[form.kind]
  // Without trials there is no end of one to wait for
  return chosen.kind === 'time' ? { ...chosen, wait: chosen.wait && hasTrials(task.value) } : { ...chosen }
})
const rule = computed((): Rule => {
  const { spawn, keeps, transition } = form.passage
  const passage = { spawn, ...keeps ? { keeps } : {}, transition: transition ? { ...transition } : null }
  if (!form.every) return { kind: 'rule', from: form.from, to: form.to, when: when.value, ...passage }
  if (form.plan === 'blocks') return { kind: 'blocks', blocks: form.blocks.map(block => ({ ...block })), ...passage }
  const list = worlds.value.filter(id => form.even || (form.weights[id] ?? 0) > 0)
  if (!form.even) return { kind: 'chance', worlds: list, weights: list.map(id => form.weights[id]!), ...passage }
  return { kind: 'chance', worlds: list, weights: null, ...form.maxRun === undefined ? {} : { maxRun: form.maxRun }, ...passage }
})
const problem = computed(() => ruleProblem(file.value, rule.value))
const total = computed(() => worlds.value.reduce((sum, id) => sum + (form.weights[id] ?? 0), 0))

let kept = ''
/** For a number of the form: nothing is written before the rule is taken. Escape puts back one that is being dragged. */
const field = (set: (value: number) => void) =>
  ({ start() { kept = JSON.stringify(form) }, change: set, move: set, end() {}, cancel() { Object.assign(form, JSON.parse(kept)) } })

const CONDITIONS = computed(() => {
  const trials = hasTrials(task.value)
  const none = 'This task has no trials that end'
  return [
    { kind: 'trials', one: 'trial', words: 'After a number of trials there', asked: 'After', off: trials ? '' : none },
    {
      kind: 'zone', words: 'When the animal enters or leaves a zone', asked: 'When the animal',
      off: zones.value.length ? '' : `${form.from} has no zone yet`,
    },
    { kind: 'row', words: 'After trials in a row that end well', asked: 'After', off: trials ? '' : none },
    { kind: 'last', words: 'When enough of the last trials ended well', asked: 'When', off: trials ? '' : none },
    {
      kind: 'rewards', one: 'reward', words: 'After a number of rewards there', asked: 'After',
      off: givesRewards(task.value) ? '' : 'This task gives no reward',
    },
    { kind: 'time', words: 'After a time there', asked: 'After', off: '' },
  ] as const
})
function addBlockRow(): void {
  const last = form.blocks.at(-1)
  let n = form.blocks.length + 1
  while (form.blocks.some(block => block.id === `part${n}`)) n++
  form.blocks.push({
    id: `part${n}`, trials: last?.trials ?? 20,
    world: worlds.value[(worlds.value.indexOf(last?.world ?? '') + 1) % worlds.value.length]!,
  })
}
const blockName = (index: number) => (text: string) => {
  const id = idFrom(text)
  return idProblem(id) ?? (form.blocks.some((block, i) => i !== index && block.id === id) ? `There is a block ${id} already` : null)
}

// ---- what it will do ----

const rehearser = createRehearser(ui)
/**
 * `isOther`: a session has another order than this one. `knows`: by an animal that makes no mistakes. One that chooses at
 * random does well by luck, which says nothing about a rule.
 */
const preview = shallowRef<{ run: Rehearsal, total: number, isOther: boolean, knows: boolean } | null>(null)
/** The rule has changed since the last run: what is shown is that of the one before, for a moment. */
const outdated = ref(false)
function written(): ExperimentFile {
  const copy = structuredClone(file.value) as ExperimentFile
  const draft = { file: copy }
  if (changing) removeRule(draft, changing)
  writeRule(draft, rule.value, 1)
  return copy
}
let waiting: ReturnType<typeof setTimeout> | undefined
let callOff = () => {}
function forget(): void {
  clearTimeout(waiting)
  callOff()
}
watch([rule, file], () => {
  forget()
  outdated.value = true
  waiting = setTimeout(() => {
    const show = (next: typeof preview.value) => {
      outdated.value = false
      preview.value = next
    }
    if (problem.value || worlds.value.length < 2) return show(null)
    const next = written()
    const total = (next.task && plannedTrials(next.task)) || (next.task?.end?.maxTrials ?? 0)
    const isOther = rule.value.kind === 'chance' && needsOwnSeed(next.task?.trials)
    const knows = needsSuccess(next)
    callOff = rehearser.run(next, null, { speed: store.speed.value, knows }, run => show(run && { run, total, isOther, knows }))
  }, 220)
}, { immediate: true })
onBeforeUnmount(forget)
const said = computed(() => {
  const now = preview.value
  if (!now) return ''
  const { knows, total, run: { worlds: runs, trials, ended, seconds } } = now
  const stuck = ended === 'stuck' ? ` Then the task gets stuck in ${now.run.state}.`
    // Two rules can send the animal to and fro for ever
    : ended === 'too long' && total ? ` The session does not come to its end: ${trials.length} of ${total} trials.` : ''
  if (runs.length < 2) {
    if (form.every) return `Rehearsed, the world never changes.${stuck}`
    // It can get stuck before any time has passed
    const length = trials.length ? ` in ${plural(trials.length, 'trial')}` : seconds < 1 ? '' : ` in ${roughly(seconds)}`
    const who = knows ? 'an animal that makes no mistakes' : 'the animal'
    return `Rehearsed, ${who} stays in ${runs[0]!.world}: it does not come to this${length}.${stuck}`
  }
  const unseen = unseenText(rule.value, runs)
  const ends = `${stuck}${
    now.isOther ? ' Every session draws another order.' : ''}${unseen ? ` ${unseen}` : ''}`
  // Trials in a row in one world, as the bars show them; where it changes only within trials, the times
  const rows = trials.reduce<Array<{ world: Id, count: number }>>((list, { world }) => {
    const last = list.at(-1)
    if (last?.world === world) last.count++
    else list.push({ world, count: 1 })
    return list
  }, [])
  const parts = rows.length > 1 ? rows.map(({ world, count }) => `${plural(count, 'trial')} in ${world}`)
    : runs.map(({ world, from }, i) => `${roughly((runs[i + 1]?.from ?? seconds) - from)} in ${world}`)
  const how = knows ? ' with an animal that makes no mistakes' : ''
  return `Rehearsed${how}: ${enumerated([...parts.slice(0, 4), ...parts.length > 4 ? ['so on'] : []])}.${ends}`
})

// ---- taking it ----

function take(): void {
  if (problem.value) return
  const next = rule.value
  close()
  if (changing) edit.apply('Change a rule for the worlds', (draft) => { replaceRule(draft, changing, next, drawSeed()) }, { whole: true })
  else edit.apply('Switch worlds', (draft) => { writeRule(draft, next, drawSeed()) }, { whole: true })
}
function remove(): void {
  close()
  if (changing) edit.apply('Remove a rule for the worlds', (draft) => { removeRule(draft, changing) }, { whole: true })
}

// ---- there is only one world ----

const only = computed(() => worlds.value.length < 2)
function duplicate(): void {
  const first = ui.worldId.value
  edit.apply('Duplicate the world', (draft) => {
    const made = duplicateWorld(draft.file, first)
    // The rule is about to be written for the world one came from
    return { ...made, world: first }
  }, { whole: true })
  form.from = first
}
const WAYS = [
  {
    icon: 'copy-simple', title: `Duplicate ${ui.worldId.value}`, run: duplicate,
    text: 'The same maze again; then change its walls, its colours or its cues',
  },
  {
    icon: 'magic-wand', title: 'Generate another maze', run: () => ui.run('world-generate'),
    text: 'A second world from a few lengths, such as a longer track',
  },
  { icon: 'plus', title: 'Add an empty world', run: () => ui.run('world-add'), text: 'A floor to build on' },
]
/** Of the bars that show the worlds of the trials: the dialog's, less its margins and the names. */
const RUN_WIDTH = 534
/** Of the plans of the two worlds: smaller in a low window, so that the conditions fit under them. */
const PLAN_HEIGHT = innerHeight < 900 ? 60 : 96
</script>

<template>
  <Dialog
    v-if="only" title="Switch worlds" lead="A session can go from one world into another by itself. For that there have to be two."
    :width="560" @close="close"
  >
    <ul class="ways">
      <li v-for="(way, i) in WAYS" :key="way.icon">
        <button type="button" class="way" :data-first="i ? undefined : ''" @click="way.run()">
          <Icon :name="way.icon" :size="18" />
          <span><b>{{ way.title }}</b>{{ way.text }}</span>
          <Icon name="arrow-right" :size="14" />
        </button>
      </li>
    </ul>
    <!-- A rule may be left over from a world that was removed -->
    <template v-if="changing" #foot>
      <Button kind="danger" icon="trash" class="foot__remove" @click="remove">Remove the rule</Button>
      <Button @click="close">Cancel</Button>
    </template>
  </Dialog>
  <Dialog
    v-else :title="changing ? 'Change the rule' : 'Switch worlds'"
    lead="While a session runs, the animal is taken from one world into another." :width="680" @close="close"
  >
    <Words
      class="modes" data-first :value="form.every"
      :options="[{ value: false, label: 'When something happens' }, { value: true, label: 'For every trial' }]"
      label="Kind of rule" @change="every => { form.every = every }"
    />

    <template v-if="!form.every">
      <div class="pair">
        <div class="pair__world">
          <WorldPlan :world="form.from" :height="PLAN_HEIGHT" />
          <Picker :value="form.from" :options="worldOptions" label="From" mono align="left" @change="id => { form.from = id }" />
        </div>
        <Icon name="arrow-right" :size="20" class="pair__arrow" />
        <div class="pair__world">
          <WorldPlan :world="form.to" :height="PLAN_HEIGHT" />
          <Picker
            :value="form.to" :options="worldOptions.filter(option => option.value !== form.from)" label="To" mono align="left"
            @change="id => { form.to = id }"
          />
        </div>
      </div>
      <Section title="When">
        <div role="radiogroup" aria-label="When">
          <div
            v-for="condition in CONDITIONS" :key="condition.kind" class="when"
            :class="{ 'is-on': form.kind === condition.kind, 'is-off': condition.off }"
          >
            <button
              type="button" role="radio" class="when__radio" :aria-checked="form.kind === condition.kind"
              :disabled="!!condition.off" @click="form.kind = condition.kind"
            ><span class="when__dot" />{{ form.kind === condition.kind ? condition.asked : condition.words }}</button>
            <span v-if="condition.off" class="when__off">{{ condition.off }}</span>
            <span v-else-if="form.kind === condition.kind" class="when__fields">
              <template v-if="condition.kind === 'trials' || condition.kind === 'rewards'">
                <NumberInput
                  :value="form.when[condition.kind].count" :label="capital(condition.kind)" :min="1" whole
                  v-on="field(value => { form.when[condition.kind].count = value })"
                />
                <span class="when__unit">{{ form.when[condition.kind].count === 1 ? condition.one : condition.kind }} in {{ form.from }}</span>
              </template>
              <template v-else-if="condition.kind === 'row'">
                <NumberInput
                  :value="form.when.row.count" label="Trials in a row" :min="1" whole v-on="field(value => { form.when.row.count = value })"
                />
                <span class="when__unit">trials in a row that end with</span>
                <OutcomeChoice :chosen="form.when.row.outcomes" @change="outcomes => { form.when.row.outcomes = outcomes }" />
              </template>
              <template v-else-if="condition.kind === 'last'">
                <NumberInput
                  :value="form.when.last.count" label="Trials that ended well" :min="1" :max="MOST_IN_LAST" whole
                  v-on="field(value => { form.when.last.count = value })"
                />
                <span class="when__unit">of the last</span>
                <NumberInput
                  :value="form.when.last.inLast" label="Last trials" :min="1" :max="MOST_IN_LAST" whole
                  v-on="field(value => { form.when.last.inLast = value })"
                />
                <span class="when__unit">trials ended with</span>
                <OutcomeChoice :chosen="form.when.last.outcomes" @change="outcomes => { form.when.last.outcomes = outcomes }" />
              </template>
              <template v-else-if="condition.kind === 'zone'">
                <Picker
                  :value="form.when.zone.edge" :options="[{ value: 'enter', label: 'enters' }, { value: 'exit', label: 'leaves' }]"
                  label="Enters or leaves" @change="edge => { form.when.zone.edge = edge }"
                />
                <Picker
                  :value="form.when.zone.zone" :options="zones.map(id => ({ value: id, label: id }))" label="Zone" mono
                  @change="zone => { form.when.zone.zone = zone }"
                />
              </template>
              <template v-else>
                <NumberInput
                  :value="form.when.time.seconds / 60" label="Time" unit="min" :min="0.02" :digits="2"
                  v-on="field(value => { form.when.time.seconds = Math.round(value * 60) })"
                />
                <Words
                  v-if="hasTrials(task)" :value="form.when.time.wait"
                  :options="[{ value: true, label: 'Once the trial is over' }, { value: false, label: 'At once' }]"
                  label="When exactly" @change="wait => { form.when.time.wait = wait }"
                />
              </template>
            </span>
          </div>
        </div>
      </Section>
    </template>

    <template v-else>
      <Words
        class="modes is-second" :value="form.plan"
        :options="[{ value: 'blocks', label: 'In blocks' }, { value: 'chance', label: 'By chance' }]"
        label="How the world of a trial is settled" @change="plan => { form.plan = plan }"
      />
      <Section v-if="form.plan === 'blocks'" title="The blocks of the session" aside="sessions start in the world of the first">
        <div v-for="(block, i) in form.blocks" :key="i" class="block">
          <span class="block__number">{{ i + 1 }}</span>
          <TextInput :value="block.id" label="Name of the block" :check="blockName(i)" @change="text => { block.id = idFrom(text) }" />
          <NumberInput
            :value="block.trials" label="Trials" unit="trials" :min="1" whole
            v-on="field(value => { block.trials = value })"
          />
          <span class="block__in">in</span>
          <Picker
            :value="block.world" :options="worldOptions" label="World" mono align="left" class="block__world"
            @change="world => { block.world = world }"
          />
          <button
            v-if="form.blocks.length > 2" v-tip="'Remove'" type="button" class="block__remove" :aria-label="`Remove ${block.id}`"
            @click="form.blocks.splice(i, 1)"
          >
            <Icon name="x" :size="11" />
          </button>
        </div>
        <AddLine what="Block" label="Add a block" @click="addBlockRow" />
      </Section>
      <Section v-else title="The world of each trial">
        <template #aside>
          <Words
            :value="form.even" :options="[{ value: true, label: 'Each equally often' }, { value: false, label: 'With shares' }]"
            label="How often" @change="even => { form.even = even }"
          />
        </template>
        <div v-for="id in worlds" :key="id" class="share">
          <span class="share__name clip">{{ id }}</span>
          <template v-if="!form.even">
            <NumberInput
              :value="form.weights[id] ?? 0" :label="`Share of ${id}`" :min="0"
              v-on="field(value => { form.weights[id] = value })"
            />
            <span class="share__part">{{ total ? Math.round(100 * (form.weights[id] ?? 0) / total) : 0 }} %</span>
          </template>
        </div>
        <MaxRunRow
          v-if="form.even" :values="worlds" :max-run="form.maxRun" :field="field(value => { form.maxRun = value })"
          @change="most => { form.maxRun = most }"
        />
      </Section>
    </template>

    <Section title="How">
      <PassageFields
        :spawn="form.passage.spawn" :keeps="form.passage.keeps" :transition="form.passage.transition" :spawns="spawns" form
        @change="next => { Object.assign(form.passage, next) }"
      />
    </Section>

    <template #result>
      <div class="result" :class="{ 'is-outdated': outdated }" aria-live="polite">
        <p class="result__rule">
          <Phrase :words="problem ? conditionPhrase(when) : rulePhrase(rule, { late: rewardsWithin(task) })" />
        </p>
        <p v-if="problem" class="result__problem">{{ problem }}.</p>
        <template v-else-if="preview">
          <div class="result__run">
            <span class="result__names"><span v-for="id in worlds" :key="id" class="clip">{{ id }}</span></span>
            <WorldRun :rehearsal="preview.run" :worlds="worlds" :width="RUN_WIDTH" :total="preview.total" />
          </div>
          <p class="result__said">{{ said }}</p>
        </template>
      </div>
    </template>
    <template #foot>
      <Button v-if="changing" kind="danger" icon="trash" class="foot__remove" @click="remove">Remove the rule</Button>
      <Button @click="close">Cancel</Button>
      <Button kind="primary" :disabled="!!problem" :tip="{ text: 'Take the rule into the task', keys: 'Ctrl+Enter' }" @click="take">
        {{ changing ? 'Change the rule' : 'Add the rule' }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
.ways { border-top: 1px solid var(--rule); }
.way {
  display: flex; align-items: center; gap: 16px; width: 100%; padding: 12px 8px; border-bottom: 1px solid var(--rule);
  text-align: left; color: var(--ink-3); outline-offset: -2px;
}
.way:hover { background: var(--wash); }
.way span { flex: 1; font-size: var(--text-label); line-height: 18px; }
.way b { display: block; font-size: var(--text-body); font-weight: var(--medium); line-height: 20px; color: var(--ink); }
.modes { margin-left: -8px; }
.modes.is-second { margin-top: 6px; }
.pair { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 20px; margin-top: 12px; }
.pair__world {
  display: grid; justify-items: center; gap: 4px; padding: 10px 10px 4px;
}
.pair__arrow { color: var(--ink-3); }
.when { display: flex; align-items: center; gap: 16px; min-height: 31px; border-bottom: 1px solid var(--rule); }
.when__radio { display: flex; align-items: center; gap: 10px; flex: none; min-height: 30px; color: var(--ink-2); }
.when__radio:hover { color: var(--ink); }
.when__radio:disabled { color: var(--ink-3); }
.when__dot { width: 13px; height: 13px; border: 1px solid var(--tick); border-radius: 50%; }
.when.is-on .when__radio { color: var(--ink); font-weight: var(--medium); }
.when.is-on .when__dot { border: 4px solid var(--ink); }
.when.is-off .when__dot { border-color: var(--rule-firm); }
.when__off { margin-left: auto; font-size: var(--text-label); color: var(--ink-3); }
.when__fields { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 6px; min-width: 0; margin-left: -10px; }
.when__fields :deep(.number) { flex: none; }
.when__fields :deep(.number__field) { min-width: 44px; }
.when__unit { font-size: var(--text-label); color: var(--ink-3); }
.block { position: relative; display: flex; align-items: center; gap: 8px; min-height: 31px; border-bottom: 1px solid var(--rule); }
.block__number { flex: none; width: 18px; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
.block :deep(.number) { flex: none; width: 130px; }
.block__in { color: var(--ink-3); }
.block :deep(.block__world) { flex: none; width: 150px; }
.block__remove {
  display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: var(--radius-s); color: var(--ink-3);
}
.block__remove:hover { background: var(--red-wash); color: var(--red); }
.share { display: flex; align-items: center; gap: 8px; min-height: 29px; border-bottom: 1px solid var(--rule); }
.share__name { flex: 1; font: var(--regular) var(--text-figure)/28px var(--mono); color: var(--ink); }
.share :deep(.number) { flex: none; }
.share__part { width: 44px; text-align: right; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-3); }
.result { min-height: 104px; padding: 12px 0; border-top: 1px solid var(--ink); }
.result__rule { font-size: var(--text-lead); line-height: 22px; color: var(--ink); }
.result__rule :deep(.phrase)::first-letter { text-transform: uppercase; }
.result__rule :deep(.phrase) { display: block; }
.result__problem { margin-top: 4px; color: var(--yellow); }
.result__run { display: grid; grid-template-columns: 84px 1fr; gap: 0 12px; margin-top: 10px; }
.result__names { font: var(--regular) var(--text-key)/13px var(--mono); color: var(--ink-3); }
.result__names span { display: block; }
.result__run, .result__said { transition: opacity var(--quick) var(--ease); }
.is-outdated .result__run, .is-outdated .result__said { opacity: 0.4; }
.result__said { margin-top: 6px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.foot__remove { margin-right: auto; }
</style>
