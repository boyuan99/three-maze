<script setup lang="ts">
// The strip folded to one line: the figures that matter, side by side.
import { computed } from 'vue'
import { clockText } from '../../walk/events.ts'
import { useDesigner } from '../context.ts'
import IconButton from '../../../ui/parts/IconButton.vue'
import { vTip } from '../../../ui/tip.ts'
import { eventTip, one, stateWords } from './figures.ts'
import { useWalk } from './useWalk.ts'

const { model } = useDesigner()
const { state, reading, act } = useWalk()
const several = Object.keys(model.result.worlds).length > 1
const last = computed(() => reading.value?.events.at(-1))
const zones = computed(() => reading.value?.zones.join(', '))
/** Names that are cut off, in full; above, since the line is at the foot of the window. */
const tip = (text: string) => ({ text, side: 'top' as const })
</script>

<template>
  <div v-if="reading" class="line">
    <IconButton
      :icon="state.paused ? 'play-fill' : 'pause-fill'" :label="state.paused ? 'Go on' : 'Pause'" keys="Space" tip-side="top"
      :size="24" :icon-size="13" @click="act('pause')"
    />
    <span class="line__time">{{ clockText(reading.seconds) }}</span>
    <span v-if="reading.state" v-tip="tip(`The state ${reading.state.name}`)" class="clip">
      <b>{{ reading.state.name }}</b> {{ stateWords(reading.state) }}
    </span>
    <span v-if="reading.trial">
      Trial <b>{{ reading.trial.number }}</b><span v-if="reading.trial.of" class="line__more"> of {{ reading.trial.of }}</span>
    </span>
    <span v-if="several" v-tip="tip(`The world ${state.world}`)" class="clip line__more">World <b>{{ state.world }}</b></span>
    <span v-if="zones" v-tip="tip(`In ${zones}`)" class="clip">in <b>{{ zones }}</b></span>
    <span v-else>no zone</span>
    <span><b>{{ one(reading.speed) }}</b> cm/s</span>
    <span class="line__push" />
    <span v-if="last" v-tip="tip(eventTip(last))" class="clip line__more">
      {{ last.before }} <b>{{ last.name }}</b> {{ last.after }}
    </span>
    <IconButton
      icon="caret-up" label="Open the strip" keys="H" :size="24" :icon-size="12" tip-side="top" class="line__more" @click="act('fold')"
    />
  </div>
</template>

<style scoped>
.line { display: flex; align-items: center; flex: 1; gap: 20px; min-width: 0; }
.line > * { flex: none; }
.line > .clip { flex: 0 1 auto; }
.line b { font-weight: var(--medium); color: var(--ink); }
.line__time { font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink); }
.line > .line__push { flex: 1; }
/* So narrow there is nothing to open (WalkStrip.vue), and only the first figures have room */
@media (max-width: 699px) {
  .line { gap: 12px; }
  .line .line__more { display: none; }
}
</style>
