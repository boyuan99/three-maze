<script setup lang="ts">
// One trial as a small plan with its path (TrialFrames.vue).
import type { MapPlan } from '../../console/map.ts'
import type { Shape } from '../../console/outcomes.ts'
import type { Sheet, Stage, TrialFrame } from '../../console/trialFrames.ts'
import Icon from '../../ui/parts/Icon.vue'
import MazeShapes from '../parts/MazeShapes.vue'
import OutcomeMark from '../parts/OutcomeMark.vue'
import './plan.css'

/** `shape`: how it has ended, where trials end in more than one way */
defineProps<{ frame: TrialFrame, stage: Stage & { plan: MapPlan }, sheet: Sheet, isPicked: boolean, shape?: Shape | undefined }>()
</script>

<template>
  <div class="frame" :class="{ 'is-running': frame.isRunning, 'is-dry': frame.isDry, 'is-picked': isPicked }" role="img" :aria-label="frame.words" :data-trial="frame.isRunning ? undefined : frame.number">
    <svg class="plan" :width="Math.ceil(stage.laid.width)" :height="Math.ceil(stage.laid.height)" :style="{ height: `${Math.ceil(sheet.laid.height)}px` }" aria-hidden="true">
      <g :transform="stage.laid.transform">
        <!-- Where water is given is that of the trial -->
        <MazeShapes :plan="stage.plan" is-bare /><path v-for="({ d, isReached }, i) in frame.places" :key="i" class="frame__reward" :class="{ 'is-reached': isReached }" :d="d" /><path class="plan__way" :d="frame.way" />
      </g>
    </svg>
    <span v-if="frame.signs.length" class="frame__signs"><Icon v-for="name in frame.signs" :key="name" :name="name" :size="10" /></span>
    <template v-if="!sheet.isBare"><i class="frame__bar" :style="{ width: `${frame.bar}px` }" /><span class="frame__time"><OutcomeMark v-if="shape" :shape="shape" :full="!frame.isDry" :size="8" />{{ frame.seconds }}</span></template>
  </div>
</template>

<style scoped>
.frame { position: relative; justify-self: start; border-radius: var(--radius-s); text-align: center; }
.frame :deep(.wall) { fill: none; stroke: var(--tick); stroke-width: 0.75px; }
.frame .plan__way { stroke-width: 1.25px; }
.frame__reward { fill: var(--green-wash); }
.frame__reward.is-reached { fill: var(--green); }
.frame__bar { display: block; height: 2px; margin: 3px auto 0; background: var(--tick); }
.frame__time { display: flex; align-items: center; justify-content: center; gap: 3px; height: 12px; font: var(--regular) var(--text-key)/12px var(--mono); letter-spacing: -0.02em; color: var(--ink-3); }
.frame__signs { position: absolute; left: calc(100% - 1px); top: -1px; display: flex; flex-direction: column; color: var(--ink); }
.frame.is-dry .plan__way { stroke: var(--ink-3); }
.frame.is-running :deep(.wall) { stroke: var(--ink); stroke-width: 1.25px; }
.frame.is-running .frame__time { font-weight: var(--semibold); color: var(--ink); }
.frame:hover:not(.is-running) :deep(.wall) { stroke: var(--ink); }
.frame.is-picked :deep(.wall), .frame.is-picked .plan__way { stroke: var(--blue); }
.frame.is-picked :deep(.wall) { stroke-width: 1.5px; }
.frame.is-picked .frame__time { font-weight: var(--medium); color: var(--blue); }
</style>
