<script setup lang="ts">
// What one can do while walking, in a row of buttons under the time.
import { computed } from 'vue'
import { startsTrials } from '../../task/rules.ts'
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import { vTip } from '../../../ui/tip.ts'
import WalkOperator from './WalkOperator.vue'
import { beginMenu, rateMenu, rateText, shownMenu, walkerMenu } from './menus.ts'
import { useWalk } from './useWalk.ts'

const { bench, model } = useDesigner()
const walk = useWalk()
const { state, act } = walk
const { task } = model.doc.file

const rates = computed(() => rateMenu(walk))
const beginnings = computed(() => beginMenu(walk, bench.walkFrom === 'view'))
const walker = computed(() => {
  const zones = walk.walk.value!.session!.zonesIn(state.world)
  return walkerMenu(walk, zones, { task: !!task, trials: startsTrials(task) })
})
const shown = computed(() => shownMenu(walk))
</script>

<template>
  <div class="controls">
    <IconButton
      :icon="state.paused ? 'play-fill' : 'pause-fill'" :label="state.paused ? 'Go on' : 'Pause'" keys="Space" tip-side="top"
      @click="act('pause')"
    />
    <IconButton icon="arrow-line-right" label="One sample" keys="." tip-side="top" @click="act('step')" />
    <!-- The tooltip is inside: the button, which has none, would keep one round it from showing -->
    <MenuButton :items="rates" label="Speed of time" words align="start" class="controls__rate">
      <span v-tip="{ text: 'Speed of time', side: 'top' }" class="controls__figure">{{ rateText(state.rate) }}</span>
    </MenuButton>
    <MenuButton :items="beginnings" label="Begin again" icon="arrow-counter-clockwise" align="start" />
    <MenuButton :items="walker" label="Walker" icon="robot" align="start" :class="{ 'is-on': state.leader === 'walker' }" />
    <WalkOperator v-if="walk.offers" :offers="walk.offers" />
    <MenuButton :items="shown" label="What is shown" icon="eye" align="start" :class="{ 'is-on': state.zones }" />
    <IconButton icon="question" label="Keys" keys="?" tip-side="top" @click="act('keys')" />
  </div>
</template>

<style scoped>
.controls { display: flex; align-items: center; margin: 4px 0 0 -7px; }
/* The menu buttons are parts of their own: the classes they are given are not of this sheet */
.controls :deep(.controls__rate) { min-width: 0; padding: 0; }
.controls__figure { min-width: 34px; padding: 0 4px; text-align: center; font: var(--regular) var(--text-note)/28px var(--mono); }
.controls :deep(.is-on) { color: var(--blue); }
</style>
