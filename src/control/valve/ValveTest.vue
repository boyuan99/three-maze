<script setup lang="ts">
// The upper part of the page of the experiments while Valve test is chosen in the list: whether the valve opens and closes, and how much water a pulse
// gives (test.ts). How it stands and the figures can be read from the spout; below them which valve it is and which pulses. Where an experiment has its
// picture stands what was weighed (WeighedPoints.vue).
//
// Water runs only after somebody has said at this visit that no animal is at the spout, and only by a press on one of two buttons: no key in a field gives
// any, and a press that comes twice gives it once. Stop is always at the same place, Escape does the same from everywhere, and whoever chooses something
// else or leaves the page closes the valve, too.
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, watch } from 'vue'
import { minutes, timeOf } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import { useKeyboard, useKeys } from '../keyboard.ts'
import ActButton from '../parts/ActButton.vue'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import Fact from '../parts/Fact.vue'
import Headline from '../parts/Headline.vue'
import Plate from '../parts/Plate.vue'
import PressButton from '../parts/PressButton.vue'
import RuledLine from '../parts/RuledLine.vue'
import Voice from '../parts/Voice.vue'
import { long } from '../rest/onRig.ts'
import { testFigures, testVoice, timeLeft } from './said.ts'
import ValveField from './ValveField.vue'
import WeighedPoints from './WeighedPoints.vue'

/** So often the time that is left is looked at while a test is on, ms */
const TICK_MS = 100

const control = useControl(), { view, valve: test, rest, focus, tell } = control, keyboard = useKeyboard()
const { texts, which, valve, ofPc, isChosenForPc, noRig, whys, one, series, otherOutput, isOutputOfPc, isClear, isOn, state } = test

// ---- a visit ----
test.enter()
onActivated(test.enter) // from the serial monitor
function leave(): void { if (test.leave()) tell('The test of the valve was stopped.') }
onDeactivated(leave)
onBeforeUnmount(leave)

// ---- time ----
const now = ref(Date.now())
let ticking: ReturnType<typeof setInterval> | undefined
watch(isOn, (is) => {
  now.value = Date.now()
  clearInterval(ticking)
  if (is) ticking = setInterval(() => { now.value = Date.now() }, TICK_MS)
}, { immediate: true })
onBeforeUnmount(() => clearInterval(ticking))

// ---- how it stands ----
/** A valve that may be open comes before everything, whatever has opened it */
const voice = computed(() => view.valveOpen ? control.voice.value : testVoice(state.value, now.value)), figures = computed(() => testFigures(state.value, now.value))
/** How far the test is */
const share = computed(() => {
  const { last } = state.value, left = isOn.value ? timeLeft(state.value, now.value) : null
  if (left === null || !last) return null
  const { ms, pulses, everyMs } = last.asked
  return 1 - left / ((pulses - 1) * everyMs + ms)
})
const isPretended = computed(() => (isOn.value ? state.value.last?.valve : valve.value)?.isSimulated === true)

// ---- which valve ----
const VALVES = computed(() => [
  { value: 'rig' as const, label: 'The valve of the rig file', disabled: noRig.value !== '' && which.value !== 'rig', tip: noRig.value },
  { value: 'output' as const, label: 'An NI output', tip: 'An analog output of an NI-DAQ card, for a rig without a rig file' }, { value: 'simulated' as const, label: 'Simulated', tip: 'To look at this page on a PC without a valve' }
])
/** What the rig file allows its valve, in words; '' as long as nobody knows it */
const allowed = computed(() => {
  const { limits, flushMs } = rest.rig.now.value?.water ?? {}
  if (!limits) return ''
  const flush = flushMs && flushMs > limits.maxPulseMs ? `, or ${long(flushMs)} for one pulse as a flush` : ''
  return `The rig file allows ${long(limits.maxPulseMs)} at a time${flush}; ${long(limits.minIntervalMs)} between two, and ${long(limits.maxTotalMsPerSession)} in all.`
})
async function useForAll(): Promise<void> {
  const { isDone, why } = await rest.choice.choose('waterOutput', otherOutput.value!)
  if (isDone) test.followPc()
  tell(why || `All experiments on this PC open ${ofPc.value} now.`)
}

// ---- the presses ----
const canGive = (its: typeof one.value): boolean => isClear.value && !isOn.value && !state.value.isInTheWay && 'asked' in its
/** Two presses that come close behind each other are one, whatever has become of the first */
function give(isSeries: boolean): void { if (keyboard.click('valve test', performance.now())) void test.start(isSeries) }
function halt(): boolean {
  if (!isOn.value) return false
  test.stop()
  return true
}
useKeys({ halt })
function say(): void {
  isClear.value = true
  void focus('valve ms') // and to no button: the key that has said it may be pressed twice
}
/** What the series comes to, before it is given */
const lasts = computed(() => {
  if (!('asked' in series.value)) return ''
  const { ms, pulses, everyMs } = series.value.asked
  return `takes ${minutes(Math.ceil(((pulses - 1) * everyMs + ms) / 1000) * 1000)}, the valve open for ${long(pulses * ms)}`
})
</script>

<template>
  <!-- In one element: the page changes it as a whole for that of an experiment -->
  <div class="test">
    <Voice :tone="voice.tone" :sign="voice.sign" :text="voice.text" :why="voice.why" :asks="voice.asks" label="The test of the valve">
      <template #name><Headline v-if="!view.valveOpen" :name="!state.last ? 'Valve test' : state.last.valve.isSimulated ? 'no water comes' : state.last.valve.name" /></template>
      <template #act>
        <ActButton v-if="view.valveOpen" />
        <PressButton v-else-if="!isClear && !isOn && !state.isInTheWay" label="No animal is at the spout" kind="primary" weight="starts" data-key="valve clear" @press="say" />
        <PressButton v-else label="Stop" keys="Escape" kind="danger" outlined icon="stop-fill" :disabled="!isOn || state.isClosing" tip="Closes the valve at once" data-key="valve stop" @press="test.stop()" />
      </template>
      <template #facts>
        <Fact v-if="isPretended" tone="warned" text="Simulated: no valve opens, and no water comes" />
        <Fact v-if="view.waterShutAt !== null" tone="warned" :text="`The water was shut off by hand at ${timeOf(view.waterShutAt, false)}`" />
        <Fact v-if="view.waterShutAt !== null" kind="link" opens text="I have turned it on again" data-key="valve water on" @press="control.answer('water-on')" />
        <Fact text="A test counts as no water of an animal, and is in no record" gives="way" />
      </template>
    </Voice>
    <Plate>
      <template #picture><WeighedPoints /></template>
      <Cells class="figures">
        <Cell v-for="{ key, label, value, unit, more, aside, isAsideWarned, tone } in figures" :key="key" :label="label" :more="more" :aside="aside" :is-aside-warned="isAsideWarned" :tone="tone" sign="" :share="key === 'pulses' ? share : null" :data-key="`cell ${key}`">
          <template v-if="value !== null" #value>
            <span v-if="key === 'valve'" class="state" :class="{ 'is-open': state.openedAt !== null, 'is-long': value.length > 6 }"><Icon :name="isOn && state.isFast ? 'circle-half' : state.openedAt !== null ? 'circle-fill' : 'circle'" :size="0" />{{ value }}</span>
            <span v-else class="cell__text">{{ value }}<small v-if="unit" class="unit">{{ unit }}</small></span>
          </template>
        </Cell>
      </Cells>
    </Plate>

    <RuledLine kind="valve" label="Which valve" title="Valve">
      <Words v-if="which" :value="which" :options="VALVES" label="Which valve" :disabled="isOn" data-key="valve which" @change="test.chosen.value = $event" />
      <span v-else aria-busy="true">Looking at the rig file</span>
      <template v-if="which === 'output'">
        <ValveField :text="texts.output || ofPc" label="Output" :wide="11" is-name :why="whys.output" :disabled="isOn" data-key="valve output" @type="texts.output = $event" @leave="test.tidy('output')" />
        <ValveField :text="texts.volts" label="opened by" unit="V" :wide="3" :why="whys.volts" :is-said-later="whys.output !== ''" :disabled="isOn" data-key="valve volts" @type="texts.volts = $event" @leave="test.tidy('volts')" />
      </template>
      <span v-else-if="valve" class="name">{{ which === 'rig' ? rest.rig.now.value?.name : '' }}<b v-if="!valve.isSimulated">{{ valve.name }}</b></span>
      <template #more>
        <template v-if="which === 'rig' && noRig"><b class="is-bad">{{ noRig }}</b> It is chosen over the list, on the right.</template>
        <template v-else-if="valve?.isSimulated">{{ which === 'rig' ? 'The rig file has a simulated valve. ' : '' }}<b class="is-warned">No valve opens, and no water comes.</b></template>
        <template v-else-if="which === 'rig' && allowed">{{ allowed }}</template>
        <template v-else-if="which === 'output' && isOutputOfPc">{{ isChosenForPc ? 'All experiments on this PC open it, too.' : 'This is the output of v0.3, for a PC on which nobody has chosen another one.' }}</template>
        <template v-else-if="which === 'output'">
          Only this page opens it. {{ isChosenForPc ? `The experiments on this PC open ${ofPc}.` : `The experiments open that of their files, ${ofPc} in v0.3.` }}
          <button v-if="otherOutput" type="button" class="link for-all" data-keeps-focus data-key="valve for all" :disabled="isOn" @click="useForAll">Use this output for all experiments</button>
        </template>
        <template v-else>&nbsp;</template>
      </template>
    </RuledLine>
    <RuledLine kind="pulses" label="Which pulses" title="Pulses">
      <ValveField :text="texts.ms" label="of" unit="ms" :why="whys.ms" :disabled="isOn" data-key="valve ms" @type="texts.ms = $event" @leave="test.tidy('ms')" />
      <ValveField :text="texts.pulses" label="a series of" unit="" :wide="4" :why="whys.pulses" :is-said-later="whys.ms !== ''" :disabled="isOn" data-key="valve pulses" @type="texts.pulses = $event" @leave="test.tidy('pulses')" />
      <ValveField :text="texts.every" label="one every" unit="ms" :why="whys.every" :is-said-later="whys.ms !== '' || whys.pulses !== ''" :disabled="isOn" data-key="valve every" @type="texts.every = $event" @leave="test.tidy('every')" />
      <span class="push" />
      <PressButton label="One pulse" kind="line" weight="starts" :disabled="!canGive(one)" data-key="valve one" @press="give(false)" />
      <PressButton label="Series" kind="line" weight="starts" :disabled="!canGive(series)" data-key="valve series" @press="give(true)" />
      <template #more>{{ lasts ? `The series ${lasts}.` : '\u00a0' }}</template>
    </RuledLine>
  </div>
</template>

<style scoped>
/* As high as the plate of an experiment (Plate.vue, Cells.vue), but for its two lines, which are lower by 18 px each: the list does not move when one is
   chosen behind the other */
.test { --row: calc(max(var(--picture) * 0.5625 + 24px, var(--far) * 1.96 + 106px) - 36px); display: contents; }
.test > .plate.has-picture { --far: calc(var(--row) / 2 - 56px); grid-template-rows: var(--row); }
.test > .plate > .cells.figures { grid-template-rows: repeat(2, minmax(0, 1fr)); }
.state { display: flex; align-items: center; gap: 0.14em; font-size: 0.8em; line-height: 1.225; }
.state :deep(.icon) { flex: none; width: 0.42em; height: 0.42em; color: var(--ink-3); }
.state.is-long { font-size: 0.72em; line-height: 1.36; }
.state.is-open :deep(.icon) { color: var(--ink); }
.unit { margin-left: 0.12em; font-size: 0.42em; letter-spacing: -0.01em; color: var(--ink-3); }
.test .link.for-all { font: inherit; }
.name { display: inline-flex; align-items: baseline; gap: 8px; color: var(--ink-2); }
.name b { font: var(--regular) var(--text-figure)/25px var(--mono); color: var(--ink); }
</style>
