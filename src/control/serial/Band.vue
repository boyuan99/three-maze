<script setup lang="ts">
// The session above the pages of the serial monitor and of the test of the valve: how it stands, what one glances at, and its end. The keys of the steps work here, too.
import { computed } from 'vue'
import { isDryAt } from '../../console/sums.ts'
import { signOf } from '../../console/voice.ts'
import { since } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import { vTip } from '../../ui/tip.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import ActButton from '../parts/ActButton.vue'
import EndButtons from '../parts/EndButtons.vue'
import PressButton from '../parts/PressButton.vue'

const control = useControl(), { voice, alarms, view, isOn, isRunning, isRehearsal, session, now, steps } = control
const sign = computed(() => signOf(voice.value))
/** It runs, and nobody is asked or ends it */
const isQuiet = computed(() => isRunning.value && !view.asking && !view.closing)
/** Somebody has to run, for the water or for an animal that sees black: then what to do stands in the place of the figures */
const isUrgent = computed(() => voice.value.tone === 'bad' && (voice.value.act !== undefined || voice.value.id === 'picture'))
const figures = computed(() => {
  if (!session.value || !isQuiet.value || isUrgent.value) return null
  const { status, state, heardAt } = session.value, at = state === 'lost' ? heardAt : now.value, last = status.lastRewardAt
  const isDry = alarms.value.some(({ id }) => id === 'valve' || id === 'shut')
  return [
    { words: 'min', value: since(status.startedAt, at) }, { words: 'trials', value: status.trials }, { words: 'rewards', value: status.rewards, isWarned: isDry },
    // One that was counted while somebody had shut off the water by hand gave none
    { words: 'since the last', value: !last || isDryAt(session.value, last) ? null : since(last, at) },
  ]
})
</script>

<template>
  <section class="band" :class="[`is-${voice.tone}`, { 'has-news': steps.last }]" aria-label="The session">
    <p v-tip="figures ? voice.why : ''" class="band__voice" role="status"><Icon v-if="sign" :name="sign" :size="22" /><span>{{ voice.text }}</span></p>
    <template v-if="figures">
      <span class="band__figures">
        <span v-for="{ words, value, isWarned } in figures" :key="words" class="band__figure" :class="{ 'is-warned': isWarned }"><b>{{ value ?? '\u2013' }}</b>{{ words }}</span>
      </span>
      <span v-if="steps.last" class="band__news" :class="`is-${steps.last.tone}`" role="status">{{ steps.last.name }}: {{ steps.last.text }}</span>
      <!-- On its own page the picture is black, too -->
      <span v-else-if="session!.status.blank" class="band__news">Black: the animal sees nothing</span>
    </template>
    <span v-else-if="voice.why" v-whole class="band__why clamp">{{ voice.why }}</span>
    <span class="push" />
    <ActButton v-if="isQuiet || !isOn" />
    <PressButton v-if="isOn && !view.asking && !view.closing" :label="isRehearsal ? 'Back to the rehearsal' : 'Back to the session'" class="band__back" data-key="band session" @press="control.goTo('experiments')" />
    <EndButtons v-if="isOn" />
  </section>
</template>

<style scoped>
.band { display: flex; align-items: center; gap: 10px; flex: none; height: 56px; padding: 0 var(--edge); border-bottom: 1px solid var(--rule-firm); }
.band.is-bad { background: var(--red-wash); }
.band.is-warned { background: var(--yellow-wash); }
.band.is-paused { background: var(--press); }
.band__voice { display: flex; align-items: center; gap: 8px; margin-right: 12px; font-size: var(--band); line-height: 28px; font-weight: var(--medium); letter-spacing: -0.015em; color: var(--ink); white-space: nowrap; }
.band.is-good .band__voice .icon { color: var(--green); }
.band.is-bad .band__voice { color: var(--red); }
.band.is-warned .band__voice { color: var(--yellow); }
/* Those that find no room go, whole and from the end: they wrap into a line that nobody sees */
.band__figures { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 20px; flex: 0 1 auto; min-width: 0; height: 28px; overflow: hidden; }
.band__figure { display: flex; align-items: baseline; gap: 5px; white-space: nowrap; font-size: var(--text-label); color: var(--ink-3); }
.band:is(.is-bad, .is-warned, .is-paused) .band__figure { color: var(--ink-2); }
.band__figure b { font-size: var(--band); line-height: 28px; font-weight: var(--medium); letter-spacing: -0.02em; color: var(--ink); }
.band__figure.is-warned, .band__figure.is-warned b { color: var(--yellow); }
.band.is-bad .band__figure.is-warned, .band.is-bad .band__figure.is-warned b { color: color-mix(in srgb, var(--yellow) 92%, var(--ink)); }
.band__news { padding: 0 8px; border-radius: var(--radius-s); background: var(--plate); line-height: 22px; font-weight: var(--medium); white-space: nowrap; }
.band__news.is-good { color: var(--green); }
/* The voice is longer when something is wrong: then the way back gives way, which the bar has, too. The end never does */
@media (max-width: 1240px) { .band:is(:not(.is-good), .has-news) .band__back { display: none; } }
@media (max-width: 1010px) { .band__back { display: none; } }
.band__why { min-width: 0; max-width: 460px; font-size: var(--text-label); line-height: 17px; }
.band.is-bad .band__why { color: var(--red); }
</style>
