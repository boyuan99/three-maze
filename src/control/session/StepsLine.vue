<script setup lang="ts">
// Every way of stepping into a running session, each a sign and a word with its key below. Pause, the urgent one, stands apart and is wide; in a
// pause its place holds two: go on, and make the stimulus black. Behind it what cannot be taken back, and behind that what only writes into
// the record. In v1 one can choose how much water a press gives (WaterAmount.vue), and send the animal to another world of the experiment.
import { computed, ref } from 'vue'
import { actionKey, KEYS } from '../../console/keys.ts'
import { valueOf } from '../../console/sums.ts'
import { amount } from '../../console/words.ts'
import Menu from '../../ui/parts/Menu.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import RuledLine from '../parts/RuledLine.vue'
import Step from '../parts/Step.vue'
import { STEP_GAP, stepWidth } from '../parts/stepWidth.ts'
import NoteField from './NoteField.vue'
import WaterAmount from './WaterAmount.vue'

const { session, view, steps, size, store, isRehearsal } = useControl(), outcomes = view.outcomes
const status = computed(() => session.value!.status), whyNot = computed(() => session.value!.whyNot), isOff = computed(() => session.value!.state !== 'running' || !!view.closing || !!view.asking)
const noWater = computed(() => steps.whyNoWater()), isV1 = computed(() => status.value.isV1 === true)
/** What one press gives, in words; '' if nobody knows */
const reward = computed(() => {
  if (isV1.value) return amount_(view.amount ?? status.value.reward)
  const ms = valueOf(status.value, 'WATER_DURATION_MS')
  return ms === undefined ? '' : `${ms} ms`
})
const amount_ = (size?: { ms?: number, ul?: number }) => size ? amount(size) : ''
const waterTip = computed(() => isRehearsal.value ? 'Counted, but the valve stays shut' : `Opens the valve once${!reward.value ? '' : isV1.value ? `: ${reward.value}` : ` for ${reward.value}`}. It is not counted as a reward`)

// ---- of v1 ----
const world = ref<HTMLElement | null>(null), isWorldOpen = ref(false), names = computed(() => status.value.offers?.worlds ?? [])
const worlds = computed((): MenuItem[] => names.value.map(name => ({ label: name, on: name === status.value.world, run: () => { void steps.goTo(name) } })))

// ---- as many of the experiment's own actions as find room beside a note of a few words, in a pause or not; the others are in a menu ----
/** Of the note, of the choice who moves the animal, of the button of the menu; and with the lines between the steps, px */
const NOTE = 150, CHOICE = 178, MENU = 36, LINES = 2 * (1 + 2 * STEP_GAP), MOST = 3
const widthOf = (label: string, keys: string) => stepWidth(label, keys, size.value.width)
const hold = computed(() => widthOf('Go on', KEYS.pause) + STEP_GAP + widthOf('Black', KEYS.black))
const shown = computed(() => {
  const { width } = size.value, edge = width >= 1700 ? 56 : width >= 1300 ? 40 : 28, { actions } = status.value
  let room = width - 2 * (edge - 10) - 10 - hold.value - widthOf('Give water', KEYS.water) - widthOf('Back to start', KEYS.back) - widthOf('Mark', KEYS.mark) - NOTE - LINES - 2 * STEP_GAP - (isRehearsal.value ? CHOICE + STEP_GAP : 0), count = 0
  while (count < Math.min(MOST, actions.length)) {
    const own = widthOf(actions[count]!.label, actionKey(count)) + STEP_GAP
    if (room - own - (actions.length > count + 1 ? MENU + STEP_GAP : 0) < 0) break
    room -= own
    count++
  }
  return count
})
const others = computed((): MenuItem[] => [
  ...status.value.actions.slice(shown.value).map(({ name, label }, i) => ({ label, icon: 'lightning', keys: actionKey(shown.value + i), disabled: isOff.value || !!whyNot.value.run, run: () => { void steps.action(name) } })),
  ...isV1.value && status.value.offers?.hasTrials ? [{
    label: 'End this trial', icon: 'skip-forward', hint: 'without water', disabled: isOff.value || !!whyNot.value.run || session.value!.trial?.endedAt !== null, run: () => { void steps.endTrial() },
  }] : [],
])

const DRIVERS = computed(() => [
  { value: 'keys', label: 'Keys', tip: 'The arrow keys, with Shift faster; after a press on the picture the mouse, too' },
  { value: 'walker', label: 'Walker', tip: isV1.value ? 'It goes for the reward, and now and then past it' : 'It runs on, and turns away from a wall' },
] as const)
</script>

<template>
  <RuledLine kind="steps" label="Step in" :hold-width="hold">
    <template #hold>
      <template v-if="status.frozen">
        <Step step="pause" label="Go on" icon="play-fill" :keys="KEYS.pause" kind="primary" :off="isOff" :why="whyNot.freeze" :outcome="outcomes.pause" tip="The ball moves the animal again, and the stimulus is shown" data-key="pause" @press="steps.pause()" />
        <Step
          step="black" :label="status.blank ? 'Show' : 'Black'" :icon="status.blank ? 'eye' : 'eye-slash'" :keys="KEYS.black" :off="isOff" :why="whyNot.display" :outcome="outcomes.black"
          :tip="status.blank ? 'Shows the animal the maze again; the pause goes on' : 'The animal sees nothing until you go on'" data-key="black" @press="steps.black()"
        />
      </template>
      <Step v-else step="pause" label="Pause" icon="pause-fill" :keys="KEYS.pause" kind="wide" :off="isOff" :why="whyNot.freeze" :outcome="outcomes.pause" tip="The ball no longer moves the animal; recording goes on" data-key="pause" @press="steps.pause()" />
    </template>
    <i class="apart" />
    <Step
      step="water" label="Give water" icon="drop" :keys="KEYS.water" reaches="gives water" :off="isOff" :why="noWater" :outcome="outcomes.water" data-key="water"
      :size="isV1 ? reward : ''" :tip="waterTip" @press="steps.water()"
    />
    <WaterAmount v-if="isV1 && status.valve.available" :disabled="isOff" />
    <Step
      step="back" label="Back to start" icon="arrow-counter-clockwise" :keys="KEYS.back" reaches="puts the animal back to the start" :off="isOff" :why="whyNot.teleport" :outcome="outcomes.back" data-key="back"
      tip="Without a reward. The trial goes on with its number and its time" @press="steps.back()"
    />
    <Step
      v-for="({ name, label }, i) in status.actions.slice(0, shown)" :key="name" :step="`action ${i}`" :label="label" icon="lightning" :keys="actionKey(i)" reaches="does this" :off="isOff" :why="whyNot.run"
      :outcome="outcomes[`action ${name}`]" tip="From the experiment’s own file" :data-key="`action ${name}`" @press="steps.action(name)"
    />
    <span v-if="names.length > 1" ref="world"><Step
      step="world" label="World" icon="globe-simple" :off="isOff" :why="whyNot.run" :outcome="outcomes.world" :says="status.world"
      :tip="`Sends the animal to the start of another world, at once. Now it is in ${status.world}`" data-key="world" @press="isWorldOpen = !isWorldOpen"
    /></span>
    <Menu v-if="isWorldOpen" :items="worlds" :anchor="world" label="Send the animal to" @close="isWorldOpen = false" />
    <MenuButton v-if="others.length" :items="others" :label="isV1 ? 'More to step in with' : 'More that the experiment offers'" align="start" class="others" :class="outcomes.more && `is-${outcomes.more.tone}`" data-key="actions-menu" />
    <span v-if="isRehearsal" class="choice">
      <span class="choice__label">Moved by</span><Words :value="status.driver === 'walker' ? 'walker' : 'keys'" :options="DRIVERS" label="What moves the animal" :disabled="isOff" @change="store.walk($event === 'walker')" />
    </span>
    <i class="apart" />
    <NoteField :disabled="isOff" :most="isV1 ? 500 : 1000" />
    <Step step="mark" label="Mark" icon="bookmark-simple" :keys="KEYS.mark" :off="isOff" :why="whyNot.mark" :outcome="outcomes.mark" tip="Marks this moment in the record" data-key="mark" @press="steps.mark()" />
  </RuledLine>
</template>

<style scoped>
.choice { display: flex; align-items: center; gap: 2px; flex: none; width: 178px; color: var(--ink-3); }
@media (max-width: 1010px) { .choice { width: 116px; } .choice__label { display: none; } }
</style>
<!-- A button with its menu has two roots, so a scoped rule does not reach it -->
<style>
.control .line .menu-button.others { width: 36px; height: var(--step); }
</style>
