<script setup lang="ts">
// A line of the list of the experiments: its maze or its first world from above, its name, and what one has to know before one chooses it.
import { computed } from 'vue'
import type { MapPlan } from '../../console/map.ts'
import Icon from '../../ui/parts/Icon.vue'
import { vWhole } from '../../ui/whole.ts'
import Middle from '../parts/Middle.vue'
import { animalOf, lastRunOf, rehearsedOf } from './list.ts'
import type { Line } from './list.ts'
import SmallPlan from './SmallPlan.vue'

const props = defineProps<{
  line: Line
  /** From above, with the places where water is given; null if there is none */
  plan: MapPlan | null
  isChosen: boolean
  /** Of the session that goes on, and what was chosen for the next one */
  isRunning: boolean
  isNext: boolean
  /** Some moment of today: the dates change with the day only */
  today: number
  /** There is a column for the animals of the last sessions */
  hasAnimals: boolean
}>()
const rehearsed = computed(() => rehearsedOf(props.line, props.today)), lastRun = computed(() => lastRunOf(props.line, props.today))
const SIGNS = { warned: 'warning', bad: 'warning-octagon' }
</script>

<template>
  <div class="row is-experiment" :class="{ 'is-chosen': isChosen && !isRunning }" role="option" :aria-selected="isChosen" :data-key="`row ${line.kind} ${line.id}`">
    <span class="row__plan"><SmallPlan v-if="plan" :plan="plan" /><Icon v-else :name="line.kind === 'example' ? 'cube' : line.kind === 'tool' ? 'drop' : line.entry?.design ? 'map-trifold' : 'question'" /></span>
    <!-- Those of v0.3 stand beside others of the same name, their new versions: which of the two it is has to be seen before the press -->
    <span class="row__name"><Middle :text="line.name" /><i v-if="line.kind === 'experiment' && !line.entry?.design" class="quiet">Python</i></span>
    <span v-whole class="row__maze clip">{{ line.place }}</span>
    <span v-if="isRunning" class="row__words is-now"><Icon name="play-fill" :size="12" />runs now</span>
    <span v-else-if="isNext" class="row__words is-now">comes next</span>
    <span v-else class="row__words" :class="line.tone && `is-${line.tone}`"><Icon v-if="line.tone" :name="SIGNS[line.tone]" :size="14" /><span v-whole class="clip">{{ line.words }}</span></span>
    <span class="row__figure is-right rehearsed" :class="{ 'is-word': rehearsed.isWord }"><b v-if="rehearsed.isWarned" class="is-warned">{{ rehearsed.text }}</b><template v-else>{{ rehearsed.text }}</template></span>
    <span class="row__figure is-right" :class="{ 'is-word': lastRun.isWord }">{{ lastRun.text }}</span>
    <span v-if="hasAnimals" v-whole class="row__animal clip">{{ animalOf(line) }}</span>
    <span class="row__figure is-right">{{ line.entry?.lastRun?.trials }}</span>
  </div>
</template>

<style scoped>
.row__plan { display: grid; place-items: center start; color: var(--ink-3); }
.row__words { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--ink-3); }
.row__words.is-bad { color: var(--red); }
.row__words.is-warned { color: var(--yellow); }
.row__words.is-now { color: var(--ink); }
.row__animal { color: var(--ink-2); }
.row.is-chosen .row__animal { color: var(--blue); }
</style>
