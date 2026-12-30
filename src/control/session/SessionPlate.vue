<script setup lang="ts">
// The plate of a session: its picture beside four cells (cells.ts). While it starts they are what the start opens, while it runs the
// figures that one reads from across the room, and at its end their sum.
//
// The live view is built while the session starts, under the still picture, and draws the start of the maze once. It would make frames of
// the stimulus late to have it compiled when the animal runs.
import { computed, ref, watch } from 'vue'
import { isShown, toggleModule } from '../../console/modules.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import { useKeys } from '../keyboard.ts'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import FilePath from '../parts/FilePath.vue'
import Plate from '../parts/Plate.vue'
import StillPicture from '../rest/StillPicture.vue'
import { failedCells, runCells, startCells, sumCells } from './cells.ts'
import LivePicture from './LivePicture.vue'
import { useMaze } from './maze.ts'
import { usePicking } from './picking.ts'
import { useSteering } from './steering.ts'
import SumPicture from './SumPicture.vue'

const { session, now, alarms, view, screens, rest, isRunning } = useControl(), { name: maze, scene } = useMaze()
const state = computed(() => session.value!.state), status = computed(() => session.value!.status), isLost = computed(() => state.value === 'lost')
const screen = computed(() => screens.chosen.value && `Screen ${screens.numberOf(screens.chosen.value)}`)
/** Since when the backend tells that the window of the stimulus is there; in v1 with all its pictures */
const connectedAt = ref<number | null>(null)
watch(() => { const { isV1, scene, window } = session.value?.status ?? {}; return isV1 ? scene === 'ready' : window?.connected }, (is) => { connectedAt.value = is ? now.value : null }, { immediate: true, flush: 'sync' })

const cells = computed(() => state.value === 'starting' ? startCells(session.value!, { screen: screen.value, look: rest.look.value, ...rest.known.value, connectedAt: connectedAt.value, now: now.value })
  : state.value === 'failed' ? failedCells(session.value!, { screen: screen.value, look: rest.look.value, reward: rest.known.value.reward })
    : state.value === 'ended' ? sumCells(session.value!) : runCells(session.value!, alarms.value, isLost.value ? session.value!.heardAt : now.value))
const isInWords = computed(() => state.value === 'starting' || state.value === 'failed')
/** Before anything moves, and when only the record is left of a session, it is the maze alone */
const isStill = computed(() => isInWords.value || (state.value === 'ended' && !scene.value))
const hasPicture = computed(() => !isRunning.value || isShown(view.modules, 'view'))

const { picked, pick } = usePicking()
useKeys({
  view() { if (isRunning.value && !view.asking && !view.closing) view.modules = toggleModule(view.modules, 'view') },
  escape() {
    // The question and a start come first
    if (view.asking || state.value === 'starting' || picked.value === null) return false
    pick(null)
    return true
  },
})
const picture = ref<InstanceType<typeof LivePicture> | null>(null), holdsPointer = useSteering(computed(() => picture.value?.place ?? null))
</script>

<template>
  <Plate>
    <template v-if="hasPicture" #picture>
      <div class="place">
        <StillPicture v-if="isStill" :maze="maze" :settings="status.settings" />
        <SumPicture v-else-if="state === 'ended'" />
        <LivePicture v-if="state === 'starting' || isRunning" ref="picture" :is-behind="isStill" :holds-pointer="holdsPointer" />
      </div>
    </template>
    <Cells :kind="isInWords ? 'words' : 'far'" :old="isLost" :held="isRunning && status.frozen">
      <Cell
        v-for="{ key, label, value, aside, isAsideWarned, more, first, isFirstWarned, tone, sign, clock, share } in cells" :key="key" :label="label" :value="value" :aside="aside" :is-aside-warned="isAsideWarned"
        :tone="tone" :sign="sign" :clock="clock" :share="share" :data-key="`cell ${key}`"
      >
        <template v-if="isInWords && value !== null" #value><span v-whole class="clip">{{ value }}</span></template>
        <b v-if="first" :class="{ 'is-warned': isFirstWarned }">{{ first }}</b>{{ first && more ? ', ' : '' }}<FilePath v-if="key === 'Data'" :path="more ?? ''" /><template v-else>{{ more }}</template>
      </Cell>
    </Cells>
  </Plate>
</template>

<style scoped>
.place { position: relative; min-width: 0; }
</style>
