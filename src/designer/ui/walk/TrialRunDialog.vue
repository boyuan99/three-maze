<script setup lang="ts">
// A whole session at once: the walker runs so many trials without a picture, and this says what came of
// it: how the trials ended, one after another and in all, how long they took, the rewards, the worlds,
// and where the walker could not get on.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, triggerRef } from 'vue'
import { plural } from '../../core/words.ts'
import { clockText } from '../../walk/events.ts'
import type { TrialRun, TrialRunSummary } from '../../walk/trialRun.ts'
import type { Trouble } from '../../walk/walker.ts'
import Button from '../../../ui/parts/Button.vue'
import Dialog from '../../../ui/parts/Dialog.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import { vTip } from '../../../ui/tip.ts'
import { vWhole } from '../../../ui/whole.ts'
import { markTip, placeText, runEnd, runFacts, shareText, spotText } from './figures.ts'
import { useWalk } from './useWalk.ts'

const LEAD = 'The walker runs the task without a picture, on the same physics and the same task engine as a session.'
const { walk, state, reading, watch, leaveHere } = useWalk()
const now = walk.value!
const close = () => { state.trials = false }

const settings = reactive({
  trials: Math.min(100, reading.value!.trial?.of ?? 100), pace: now.walker!.settings.pace,
  mistakes: Math.round(100 * now.walker!.settings.mistakes) || 10, seed: 1,
})
/** A unit of a blank keeps the figures under each other. */
const NONE = '\u00a0'
const fields = [
  { key: 'trials', label: 'Trials', unit: NONE, whole: true, min: 1, max: 10000, step: 10 },
  { key: 'pace', label: 'Speed', unit: 'cm/s', digits: 1, min: 1, max: now.hands.paces.at(-1), step: 5 },
  {
    key: 'mistakes', label: 'Mistakes', about: 'How many of its choices go past the reward on purpose', unit: '%',
    whole: true, min: 0, max: 100, step: 5,
  },
  { key: 'seed', label: 'Seed', about: 'The same seed gives the same choices', unit: NONE, whole: true, min: 0, max: 999999 },
] as const
/** The number when it was taken hold of: it comes back if the drag is broken off. */
let before = 0
const field = (key: keyof typeof settings) => {
  const set = (value: number) => { settings[key] = value }
  return { change: set, move: set, start: () => { before = settings[key] }, cancel: () => set(before) }
}
const run = shallowRef<TrialRun | null>(null)
const summary = shallowRef<TrialRunSummary | null>(null)
const foot = ref<HTMLElement | null>(null)
let handle = 0

/** The walk on the screen waits meanwhile. */
const waited = state.paused
onMounted(() => now.setPaused(true))
onBeforeUnmount(() => {
  cancelAnimationFrame(handle)
  run.value?.stop()
  now.setPaused(waited)
})

function begin(): void {
  summary.value = null
  const { trials, pace, mistakes, seed } = settings
  run.value = now.trialRun(trials, { pace, mistakes: mistakes / 100, seed })
  handle = requestAnimationFrame(goOn)
}
function goOn(): void {
  // Most of a frame: the bar moves and one can stop it
  const ended = run.value!.advance(12)
  if (ended) return finish(ended)
  triggerRef(run)
  handle = requestAnimationFrame(goOn)
}
function stop(): void {
  cancelAnimationFrame(handle)
  finish(run.value!.stop())
}
function finish(result: TrialRunSummary): void {
  summary.value = result
  run.value = null
  // The button that had the focus is gone; Enter runs it again, Escape still closes
  void nextTick(() => foot.value?.querySelector<HTMLElement>('.is-primary')?.focus())
}
function watchIt(): void {
  const { recording } = summary.value!
  close()
  void nextTick(() => watch(recording)) // once the dialog has given the walk back
}

/** The 3D view on a place where the walker could not get on. */
const lookAt = ({ world, x, z }: Trouble) =>
  leaveHere({ world, x, z, feetY: now.waysOf(world).nearest(x, z)?.feetY ?? 0, yaw: 0 })

/** So many of the places are listed, the most frequent ones. */
const SPOTS = 6
const facts = computed(() => (summary.value ? runFacts(summary.value) : []))
/** One mark a trial: five rows of 102, or of 255 fine ones; of more trials the first. */
const WIDE = 510, FINE = 1275
const marks = computed(() => summary.value?.trials.slice(0, FINE) ?? [])
</script>

<template>
  <Dialog title="Many trials at once" :lead="LEAD" :width="560" @close="close">
    <Section title="The walker" class="settings">
      <Row v-for="{ key, about, ...limits } in fields" :key="key" :label="limits.label" :tip="about">
        <NumberInput
          v-bind="limits" :value="settings[key]" :disabled="!!run" :data-first="key === 'trials' || undefined"
          v-on="field(key)"
        />
      </Row>
    </Section>

    <div v-if="run" class="progress" role="status">
      <p>{{ run.done }} of {{ plural(settings.trials, 'trial') }}, {{ clockText(run.seconds) }} of session time</p>
      <div class="progress__bar"><i :style="{ transform: `scaleX(${run.done / settings.trials})` }" /></div>
    </div>

    <template v-if="summary">
      <Section title="What came of it" :aside="runEnd(summary)">
        <p v-if="summary.fault" class="fault">{{ summary.fault }}</p>
        <div
          v-if="marks.length" class="marks" :class="{ 'is-fine': marks.length > WIDE }" role="img"
          :aria-label="`${plural(marks.length, 'trial')}, one mark each`"
        >
          <i v-for="mark in marks" :key="mark.trial" v-tip="markTip(mark)" :class="`is-${mark.tone}`" />
        </div>
        <p v-if="summary.trials.length > FINE" class="marks__more">The first {{ FINE }} of the trials, one mark each</p>
        <ul v-if="summary.outcomes.length" class="outcomes">
          <li v-for="{ outcome, count, tone } in summary.outcomes" :key="outcome ?? ''">
            <span v-whole class="outcomes__name clip">{{ outcome ?? 'no outcome' }}</span>
            <span class="outcomes__bar">
              <i :class="`is-${tone}`" :style="{ width: `${(100 * count) / summary.trials.length}%` }" />
            </span>
            <span class="outcomes__figure">{{ count }}</span>
            <span class="outcomes__share">{{ shareText(count, summary.trials.length) }}</span>
          </li>
        </ul>
        <Row v-for="[label, value] in facts" :key="label" :label="label"><span v-whole class="clip">{{ value }}</span></Row>
      </Section>
      <Section title="Where it could not get on" :aside="summary.stuck.length ? '' : 'nowhere'">
        <ul v-if="summary.stuck.length" class="stuck">
          <li v-for="(spot, i) in summary.stuck.slice(0, SPOTS)" :key="i">
            <span v-whole class="clip">{{ spotText(spot) }}</span>
            <span class="mono quiet">{{ placeText(spot) }}</span>
            <button type="button" class="link" @click="lookAt(spot)">Look there</button>
          </li>
          <li v-if="summary.stuck.length > SPOTS">
            <span class="quiet">and {{ plural(summary.stuck.length - SPOTS, 'more place') }}</span>
          </li>
        </ul>
      </Section>
    </template>

    <template #foot>
      <div ref="foot" class="foot">
        <Button v-if="run" kind="line" @click="stop">Stop</Button>
        <template v-else>
          <Button v-if="summary?.trials.length" icon="play" @click="watchIt">Watch it</Button>
          <Button @click="close">Close</Button>
          <Button kind="primary" @click="begin">{{ summary ? 'Run again' : `Run ${plural(settings.trials, 'trial')}` }}</Button>
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.settings :deep(.number__unit) { min-width: 32px; }
.foot { display: flex; gap: 8px; }
.progress { margin-top: 18px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.progress__bar { height: 3px; margin-top: 8px; background: var(--rule-firm); }
.progress__bar i { display: block; height: 100%; background: var(--ink-2); transform-origin: 0 0; }
.fault { margin: 8px 0; padding: 8px 12px; border-radius: var(--radius-s); background: var(--red-wash); color: var(--red); }
.marks {
  display: flex; flex-wrap: wrap; align-items: flex-end; gap: 2px; max-height: 70px; margin: 12px 0 10px; overflow: hidden;
}
.marks i { width: 3px; height: 6px; background: var(--tick); }
.marks i.is-good { height: 12px; }
.marks.is-fine { column-gap: 0; }
.marks.is-fine i { width: 2px; }
.marks__more { margin-bottom: 8px; font-size: var(--text-label); color: var(--ink-3); }
.outcomes { margin-bottom: 4px; }
.outcomes li {
  display: grid; grid-template-columns: 104px minmax(0, 1fr) 44px 60px; align-items: center; height: var(--rule-row);
  border-bottom: 1px solid var(--rule); color: var(--ink);
}
.outcomes__bar i { display: block; height: 8px; min-width: 2px; background: var(--tick); }
.marks i.is-good, .outcomes__bar i.is-good { background: var(--green); }
.marks i.is-bad, .outcomes__bar i.is-bad { background: var(--red); }
.outcomes__figure, .outcomes__share { text-align: right; font: var(--regular) var(--text-figure)/23px var(--mono); }
.outcomes__share { color: var(--ink-3); }
.stuck li {
  display: flex; align-items: center; gap: 12px; min-height: var(--rule-row); border-bottom: 1px solid var(--rule);
  color: var(--ink);
}
.stuck .mono { margin-left: auto; white-space: nowrap; }
.stuck .link { flex: none; }
</style>
