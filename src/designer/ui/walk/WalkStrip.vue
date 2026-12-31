<script setup lang="ts">
// The strip under the picture, as the caption of a photograph: the time and what one can do, the state
// of the task, the trial and those before it, the rewards, the zone, the speed, the plan with the way,
// the last events. One key folds it to a single line.
import { computed } from 'vue'
import { formatNumber } from '../../../ui/numbers.ts'
import { plural } from '../../core/words.ts'
import { startsTrials } from '../../task/rules.ts'
import { clockText } from '../../walk/events.ts'
import { useDesigner, useMedia } from '../context.ts'
import Icon from '../../../ui/parts/Icon.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import { vTip } from '../../../ui/tip.ts'
import Cell from './Cell.vue'
import LeaveButton from './LeaveButton.vue'
import WalkControls from './WalkControls.vue'
import WalkEvents from './WalkEvents.vue'
import WalkLine from './WalkLine.vue'
import WalkPlan from './WalkPlan.vue'
import {
  distanceWords, headingWords, markTip, one, rewardedOf, speedTrace, stateShare, stateWords, trialTip,
} from './figures.ts'
import { paceMenu, paceNow } from './menus.ts'
import { useWalk } from './useWalk.ts'

const { task, worlds } = useDesigner().model.doc.file
const walk = useWalk()
const { state, reading } = walk
const counted = startsTrials(task)
/** With one world there is nothing to say about it. */
const several = Object.keys(worlds).length > 1
const walking = computed(() => state.phase.name === 'walking' && reading.value !== null)

/** With room for more marks and a larger plan; and so narrow that only the line has room. */
const wide = useMedia('(min-width: 1401px)'), narrow = useMedia('(max-width: 699px)')

const share = computed(() => stateShare(reading.value?.state ?? null))
const trial = computed(() => reading.value?.trial ?? null)
/** As many of the last trials as find room, and how many there were before them. */
const marks = computed(() => (reading.value?.marks ?? []).slice(wide.value ? -15 : -10))
const earlier = computed(() => (reading.value?.marks.length ?? 0) - marks.value.length)
const TRACE = { width: 104, height: 14 }
const trace = computed(() => speedTrace(reading.value?.speeds ?? [], TRACE.width, TRACE.height))
const zones = computed(() => (reading.value?.zones ?? []).join(', '))
const paces = computed(() => paceMenu(walk))
const paceTip = computed(() => ({
  text: state.leader === 'walker' ? 'How fast the walker goes' : 'How fast you go; the wheel over the picture changes it too',
  side: 'top' as const,
}))
</script>

<template>
  <!-- A press with the mouse leaves the keyboard with the walk -->
  <footer class="strip" :class="{ 'is-folded': state.folded || narrow, 'is-idle': !walking }" @mousedown.prevent>
    <template v-if="!walking || !reading"><span class="strip__push" /><LeaveButton /></template>
    <template v-else-if="state.folded || narrow"><WalkLine /><LeaveButton /></template>
    <template v-else>
      <Cell
        class="is-time" :class="{ 'has-offers': walk.offers }" :label="state.paused ? 'Paused' : state.leader === 'recording' ? 'Replay' : 'Time'" :strong="state.paused"
        :value="clockText(reading.seconds)"
      >
        <WalkControls />
      </Cell>
      <template v-if="reading.state">
        <Cell class="is-state" label="State" :value="reading.state.name" :tip="reading.state.name" :more="stateWords(reading.state)">
          <div v-if="share !== null" class="bar"><i :style="{ transform: `scaleX(${share.toFixed(4)})` }" /></div>
        </Cell>
        <Cell
          v-if="counted" class="is-trial" label="Trial" :value="trial?.number ?? 0" :unit="trial?.of ? `of ${trial.of}` : ''"
          :more="trial?.ended?.outcome ?? trial?.words ?? 'not begun'" :tone="trial?.ended?.tone" :more-tip="trialTip(reading)"
        >
          <div v-if="marks.length" class="marks" role="img" :aria-label="`${plural(reading.marks.length, 'trial')} done`">
            <span v-if="earlier" class="marks__more">+{{ earlier }}</span>
            <i
              v-for="mark in marks" :key="mark.trial" v-tip="{ text: markTip(mark), side: 'top' }"
              class="mark" :class="`is-${mark.tone}`"
            />
          </div>
        </Cell>
        <Cell
          class="is-rewards" label="Rewards" :value="reading.rewards.count" :unit="reading.rewards.amount"
          :none="!reading.rewards.count" :tip="reading.rewards.text" :more="rewardedOf(reading.marks)"
        />
      </template>
      <Cell v-else label="Task" value="none" none more="nothing reacts to the zones" />
      <Cell
        class="is-zone" :label="reading.zones.length > 1 ? 'Zones' : 'Zone'" :value="zones || 'none'" :none="!zones" :tip="zones"
        :more="reading.dark ? 'the screen is black' : ''" more-tip="The task shows black"
      >
        <template v-if="several" #aside>
          <span v-tip="`The animal is in the world ${state.world}`" class="world clip">in {{ state.world }}</span>
        </template>
        <template v-if="!reading.dark && state.next" #more>
          <p v-tip="`${state.next.zone}, ${distanceWords(state.next.distance)}`" class="next">
            <span class="clip">{{ state.next.isGoal ? 'to ' : '' }}{{ state.next.zone }}</span>
            <span>{{ distanceWords(state.next.distance) }}</span>
          </p>
        </template>
      </Cell>
      <Cell
        class="is-speed" label="Speed" :value="one(reading.speed)" unit="cm/s"
        :more="reading.frozen ? 'held still' : headingWords(reading.heading)"
      >
        <template #aside>
          <span class="pace">
            <!-- The tooltip is inside: the button, which has none, would keep one round it from showing -->
            <MenuButton :items="paces" label="Speed to walk at" words align="start" class="pace__button">
              <span v-tip="paceTip" class="pace__inner">
                <span class="pace__word">pace</span>{{ formatNumber(paceNow(walk), 1) }}<Icon name="caret-down" :size="10" />
              </span>
            </MenuButton>
          </span>
        </template>
        <svg v-if="trace" class="trace" v-bind="TRACE" aria-hidden="true">
          <path :d="trace.d" /><circle :cx="trace.x" :cy="trace.y" r="2" />
        </svg>
      </Cell>
      <div class="strip__plan"><WalkPlan :width="wide ? 132 : 104" :height="88" /></div>
      <div class="strip__events"><WalkEvents /></div>
    </template>
  </footer>
</template>

<style scoped>
.strip {
  display: flex; align-items: flex-start; flex: none; gap: 24px; height: 112px; padding: 12px 24px 10px; background: var(--page);
}
.strip__push { flex: 1; }
.strip__plan { display: grid; place-items: center; flex: none; min-width: 60px; height: 88px; margin-left: auto; }
.strip__events { flex: 0 0 288px; min-width: 0; height: 90px; }
.strip.is-folded {
  align-items: center; gap: 20px; height: 32px; padding: 0 10px 0 12px; font-size: var(--text-label); line-height: 20px;
  color: var(--ink-3); white-space: nowrap;
}
/* As wide as the controls: one more if the experiment offers its operator something */
.is-time { flex: 0 0 196px; max-width: none; }
.is-time.has-offers { flex-basis: 224px; }
.is-state { flex-grow: 1.4; max-width: 240px; }
.is-zone { flex-grow: 1.3; max-width: 220px; }
.is-rewards { flex-grow: 0.95; }
/* The unit stays, also behind a run of three digits */
.is-speed { min-width: 112px; }

.bar { height: 3px; margin-top: 7px; background: var(--rule-firm); }
.bar i { display: block; height: 100%; background: var(--ink-2); transform-origin: 0 0; }
.marks { display: flex; align-items: flex-end; gap: 3px; height: 14px; margin-top: 3px; padding-bottom: 1px; }
.marks__more { font: var(--regular) var(--text-key)/13px var(--mono); color: var(--ink-3); }
/* Height says it too, for who cannot tell the colours apart: a whole mark for a trial with a reward */
.mark { width: 5px; height: 6px; background: var(--tick); }
.mark.is-good { height: 12px; background: var(--green); }
.mark.is-bad { background: var(--red); }
.world { color: var(--ink-2); }
.next {
  display: flex; gap: 4px; height: 18px; overflow: hidden; font-size: var(--text-label); line-height: 18px; color: var(--ink-3);
  white-space: nowrap;
}
.pace { margin-left: auto; }
.pace :deep(.pace__button) { height: 20px; min-width: 0; margin-right: -6px; padding: 0; color: var(--ink-3); }
.pace__inner { display: flex; align-items: center; gap: 4px; height: 20px; padding: 0 6px; font-size: var(--text-label); }
.pace :deep(.pace__button:hover) { color: var(--ink); }
.trace { display: block; margin-top: 3px; overflow: visible; }
.trace path { fill: none; stroke: var(--ink-3); stroke-width: 1.25; }
.trace circle { fill: var(--ink); }

@media (max-width: 1400px) {
  .strip { gap: 18px; padding-inline: 16px; }
  .strip__events { flex-basis: 244px; }
}
@media (min-width: 2000px) { .is-state, .is-zone { max-width: 320px; } }
/* A small window: first the sums go, then the words that can be guessed */
@media (max-width: 1180px) {
  .strip { gap: 14px; }
  .strip__events { flex-basis: 204px; }
  .is-speed { min-width: 98px; }
  .is-rewards, .pace__word { display: none; }
}
/* The list of events next (WalkEvents.vue); the way out stays */
@media (max-width: 900px) {
  .strip { gap: 12px; }
  .strip__events { flex: none; }
  .strip :deep(.cell__value) { font-size: 18px; }
}
</style>
