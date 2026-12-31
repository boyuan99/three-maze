<script setup lang="ts">
// What the pulses of the valve have given: after a series how much water was in the cup, and the points that come of it (points.ts), as a rig file wants them.
// Nothing here writes into a rig file: whoever means it copies them there.
import { computed } from 'vue'
import { signed, volume } from '../../console/words.ts'
import IconButton from '../../ui/parts/IconButton.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import PressButton from '../parts/PressButton.vue'
import { long } from '../rest/onRig.ts'
import { entryFor } from './points.ts'
import ValveField from './ValveField.vue'

const { valve: test, tell, focus } = useControl(), { toWeigh, weighed, perPulse, rows, others, valve, device, isOn, isKept } = test

const entry = computed(() => entryFor(rows.value, device.value))
const copy = () => void navigator.clipboard.writeText(entry.value!).then(() => tell('Copied. It belongs into "calibration" of the rig file, beside that of the ball.'), () => tell('It could not be copied'))
function keep(): void {
  if (!perPulse.value || !('ul' in perPulse.value)) return
  test.keepPoint()
  void focus('valve ms') // of the next point
}
const why = computed(() => perPulse.value && 'why' in perPulse.value ? perPulse.value.why : '')
</script>

<template>
  <section class="points" aria-label="Calibration">
    <header class="head">
      <h2>Calibration</h2><span v-if="valve && !valve.isSimulated && rows.length" class="quiet">{{ valve.name }}</span>
      <PressButton v-if="rows.length" label="Copy for the rig file" icon="copy" :disabled="!entry" :tip="entry ? 'As the calibration of its valve' : 'First take away what is marked: no rig file takes it'" data-key="valve copy" @press="copy" />
    </header>
    <div class="body scroll">
      <form v-if="toWeigh" class="weigh" @submit.prevent>
        <span>The cup has the water of {{ toWeigh.pulses }} pulses of {{ long(toWeigh.ms) }}.</span>
        <ValveField :text="weighed" label="Weighed" unit="mg" :wide="7" :why="why" data-key="valve weighed" @type="weighed = $event" @enter="keep" />
        <span v-if="perPulse && 'ul' in perPulse" class="gives"><b>{{ volume(perPulse.ul) }}</b> a pulse</span>
        <PressButton label="Keep this point" kind="line" :disabled="!perPulse || !('ul' in perPulse)" data-key="valve keep" @press="keep" />
      </form>
      <p v-else-if="!rows.length" class="hint">
        <template v-if="valve?.isSimulated">A simulated valve gives no water that could be weighed.</template>
        <template v-else-if="isOn">What is in the cup is weighed when the series is over.</template>
        <template v-else>To measure how much water a pulse gives: flush the line, weigh an empty cup, hold it under the spout, and press Series. What the water weighs is asked for here.</template>
      </p>
      <div v-if="rows.length" class="table" role="table" aria-label="What was weighed">
        <div class="point is-head" role="row"><span role="columnheader">A pulse of</span><span role="columnheader">gives</span><span role="columnheader">Off the line</span><span role="columnheader">On</span></div>
        <!-- How it was measured, and what is wrong with it, has no room beside a picture -->
        <div v-for="({ point, off, isFar, why: wrong }, i) in rows" :key="i" v-tip="`${Math.round(point.mg * 10) / 10} mg of ${point.pulses} pulses${wrong ? `. ${wrong}` : ''}`" class="point" :class="{ 'is-wrong': wrong }" role="row">
          <span role="cell">{{ long(point.ms) }}</span><span role="cell"><b>{{ volume(point.ul) }}</b></span>
          <span role="cell" :class="{ 'is-warned': isFar && !wrong }">{{ wrong ? 'less for longer' : off === null ? '–' : `${off > 0 ? '+' : ''}${signed(off, 2)} \u00b5l` }}</span><span role="cell">{{ point.date }}</span>
          <IconButton icon="x" :label="`Take away the point of ${long(point.ms)}`" :size="22" :icon-size="13" :data-key="`valve remove ${i}`" data-keeps-focus @click="test.removePoint(point)" />
        </div>
      </div>
      <p v-if="rows.length && !isKept" class="hint is-bad" role="alert">What is new here is lost when three-maze is closed: the disk did not take it.</p>
      <p v-if="others" class="hint">{{ others === 1 ? 'One point of another valve is kept, too. It stands' : `${others} points of other valves are kept, too. They stand` }} here while that valve is chosen.</p>
    </div>
  </section>
</template>

<style scoped>
/* In the place of the picture, and as large: a long table scrolls in it */
.points { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; border: 1px solid var(--rule-firm); border-radius: var(--radius-m); background: var(--plate); }
.head { display: flex; align-items: center; gap: 10px; flex: none; height: 38px; padding: 0 4px 0 14px; border-bottom: 1px solid var(--rule); }
.head h2 { font-size: var(--text-body); font-weight: var(--semibold); color: var(--ink); }
.head > :deep(.button) { margin-left: auto; }
.quiet { font: var(--regular) var(--text-figure)/20px var(--mono); color: var(--ink-3); }
.body { flex: 1; min-height: 0; padding: 0 14px; }
.weigh { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; padding: 6px 0; border-bottom: 1px solid var(--rule); color: var(--ink-2); }
.gives b { font-size: var(--text-lead); font-weight: var(--medium); color: var(--ink); }
.hint { max-width: 78ch; padding: 12px 0; color: var(--ink-3); text-wrap: pretty; }
.hint.is-bad { color: var(--red); }
.point {
  display: grid; grid-template-columns: 1fr 1fr 1.3fr 1.1fr 24px; align-items: center; column-gap: 8px; height: 27px; border-bottom: 1px solid var(--rule);
  font: var(--regular) var(--text-figure)/26px var(--mono); letter-spacing: -0.02em; color: var(--ink-2);
}
.point b { font-weight: var(--medium); color: var(--ink); }
.point.is-head { font: var(--regular) var(--text-label)/26px var(--sans); letter-spacing: 0; color: var(--ink-3); }
.point.is-wrong > span { color: var(--yellow); }
.point.is-wrong b { color: var(--yellow); }
</style>
