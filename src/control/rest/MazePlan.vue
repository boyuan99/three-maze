<script setup lang="ts">
// A maze from above with its lengths, and the numbers of its problems at their objects.
import { computed } from 'vue'
import type { Maze } from '../../console/entries.ts'
import { placeOfProblem, planWith } from '../../console/map.ts'
import type { Laid } from '../../console/map.ts'
import type { MazeProblem } from '../../console/mazes.ts'
import type { SessionStatus } from '../../console/sessionLink.js'
import MeasuredPlan from './MeasuredPlan.vue'

const props = defineProps<{ maze: Maze, settings: SessionStatus['settings'], problems: readonly MazeProblem[] }>()

const plan = computed(() => planWith(props.maze.config!, props.settings))
/** How large the page says that it is; without a floor all that there is of it */
const lengths = computed((): [across: number, along: number] => {
  const [across, along] = props.maze.floor.match(/\d+/g)?.map(Number) ?? [], { x0, x1, z0, z1 } = plan.value.bounds
  return [across ?? Math.round(x1 - x0), along ?? Math.round(z1 - z0)]
})
const marks = (laid: Laid) => props.problems.flatMap(({ pointer }, i) => {
  const place = placeOfProblem(props.maze.config!, laid, pointer)
  return place ? [{ number: i + 1, place }] : []
})
</script>

<template><MeasuredPlan :name="maze.name" :plan="plan" :floor="lengths" :marks="marks" /></template>
