<script setup lang="ts">
// The plate of a session: its picture beside four cells (cells.ts). While it starts they are what the start opens, and while it runs the
// figures that one reads from across the room.
//
// The live view is built while the session starts, under the still picture, and draws the start of the maze once. It would make frames of
// the stimulus late to have it compiled when the animal runs.
import { computed, ref, watch } from 'vue'
import { isShown, toggleModule } from '../../console/modules.ts'
import { useControl } from '../control.ts'
import { useKeys } from '../keyboard.ts'
import Plate from '../parts/Plate.vue'
import StillPicture from '../rest/StillPicture.vue'
import { failedCells, runCells, startCells } from './cells.ts'
import LivePicture from './LivePicture.vue'
import { useMaze } from './maze.ts'
import { usePicking } from './picking.ts'
import SessionCells from './SessionCells.vue'
import { useSteering } from './steering.ts'

const { session, now, alarms, view, screens, rest, isRunning } = useControl(), { name: maze } = useMaze()
const state = computed(() => session.value!.state), status = computed(() => session.value!.status), isLost = computed(() => state.value === 'lost')
const screen = computed(() => screens.chosen.value && `Screen ${screens.numberOf(screens.chosen.value)}`)
/** Since when the backend tells that the window of the stimulus is there; in v1 with all its pictures */
const connectedAt = ref<number | null>(null)
watch(() => { const { isV1, scene, window } = session.value?.status ?? {}; return isV1 ? scene === 'ready' : window?.connected }, (is) => { connectedAt.value = is ? now.value : null }, { immediate: true, flush: 'sync' })

const cells = computed(() => state.value === 'starting' ? startCells(session.value!, { screen: screen.value, look: rest.look.value, ...rest.known.value, connectedAt: connectedAt.value, now: now.value })
  : state.value === 'failed' ? failedCells(session.value!, { screen: screen.value, look: rest.look.value, reward: rest.known.value.reward })
    : runCells(session.value!, alarms.value, isLost.value ? session.value!.heardAt : now.value))
/** Before anything moves the picture is that of the maze alone, and the cells say in words what is opened */
const isInWords = computed(() => state.value === 'starting' || state.value === 'failed')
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
useSteering()
</script>

<template>
  <Plate>
    <template v-if="hasPicture" #picture>
      <div class="place">
        <StillPicture v-if="isInWords" :maze="maze" :settings="status.settings" />
        <LivePicture v-if="state === 'starting' || isRunning" :is-behind="isInWords" />
      </div>
    </template>
    <SessionCells :cells="cells" :is-in-words="isInWords" :old="isLost" :held="isRunning && status.frozen" />
  </Plate>
</template>

<style scoped>
.place { position: relative; min-width: 0; }
</style>
