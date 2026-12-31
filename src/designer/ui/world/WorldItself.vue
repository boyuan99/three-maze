<script setup lang="ts">
// The data sheet when nothing is selected: the world as a whole, and the experiment it belongs to.
import { computed } from 'vue'
import { worldSize } from '../../app/describe.ts'
import { shapesOf } from '../../core/tree.ts'
import { plural as count } from '../../core/words.ts'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Empty from '../../../ui/parts/Empty.vue'
import Figure from '../../../ui/parts/Figure.vue'
import Icon from '../../../ui/parts/Icon.vue'
import Row from '../../../ui/parts/Row.vue'
import WorldSwitches from '../task/WorldSwitches.vue'
import ExperimentParts from './ExperimentParts.vue'
import { worldMenu } from './menus.ts'
import Remarks from './Remarks.vue'
import { remarksAbout } from './sheet.ts'
import SheetHead from './SheetHead.vue'
import WorldAround from './WorldAround.vue'
import WorldPlan from './WorldPlan.vue'
import WorldValues from './WorldValues.vue'

defineProps<{ width: number }>()
const ui = useDesigner()
const { worldId: id } = ui
const SIZE_TIP = 'Of the maze with its walls, without open ground around it. '
  + 'The lengths in the drawing are those of the floor between the walls'
const target = computed(() => [`world:${id.value}`] as const)
const size = computed(() => worldSize(ui.file.value, id.value))
const several = computed(() => Object.keys(ui.file.value.worlds).length > 1)
const first = computed(() => ui.file.value.initialWorld === id.value)
const holds = computed(() => {
  const { objects, zones, spawns, lights } = ui.world.value
  const shapes = objects.flatMap(shapesOf).length
  return [
    shapes ? count(shapes, 'object') : 'No objects yet', count(Object.keys(zones ?? {}).length, 'zone'),
    count(Object.keys(spawns).length, 'spawn point'), count(lights?.length ?? 0, 'light'),
  ].filter(text => !text.startsWith('0 ')).join(', ')
})
</script>

<template>
  <SheetHead :refs="target" kind="World" :menu="worldMenu(ui, id)" />
  <p class="holds">{{ holds }}</p>
  <Remarks :remarks="remarksAbout(ui, [], target)" />
  <WorldPlan :width="width" />
  <Empty v-if="!ui.world.value.objects.length" title="An empty world" class="empty-world">
    Begin with a floor for the animal to stand on, or with a ready-made part of a maze.
    <template #actions>
      <Button icon="parallelogram" @click="ui.run('tool-floor')">Draw a floor</Button>
      <Button icon="puzzle-piece" @click="ui.run('insert-part')">Insert a part</Button>
    </template>
  </Empty>
  <div v-if="size !== 'empty' || several" class="facts">
    <Row v-if="size !== 'empty'" label="Size" :tip="SIZE_TIP">
      <Figure :value="size" :unit="ui.file.value.units.length" />
    </Row>
    <Row v-if="several" label="Sessions">
      <span v-if="first" class="starts"><Icon name="flag" :size="13" />start here</span>
      <button v-else type="button" class="link is-value" @click="ui.run('world-first')">Start them here</button>
    </Row>
  </div>
  <WorldAround />
  <WorldSwitches />
  <WorldValues />
  <ExperimentParts />
</template>

<style scoped>
.holds { font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.empty-world { margin-top: 12px; border-top: 1px solid var(--rule-firm); }
.facts { margin-top: 18px; border-top: 1px solid var(--rule-firm); }
.starts { display: inline-flex; align-items: center; gap: 6px; padding-right: 5px; font-size: var(--text-label); color: var(--ink); }
.starts .icon { color: var(--ink-3); }
</style>
