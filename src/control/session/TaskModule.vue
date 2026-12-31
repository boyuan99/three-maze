<script setup lang="ts">
// Where the task of an experiment of v1 is, and the settings that it offers, as its file calls them. A change counts at once or, if the file says
// so, from the next trial on. Below them stand all other values of the task, only to be read.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import type { Scalar } from '../../experiment/types.ts'
import Icon from '../../ui/parts/Icon.vue'
import Keys from '../../ui/parts/Keys.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Module from '../parts/Module.vue'
import PlaceWords from './PlaceWords.vue'
import SettingRow from './SettingRow.vue'
import { countsFrom, nextTrial, standing } from './settings.ts'
import { heldInWords } from './task.ts'

defineProps<{ isBeside: boolean }>()
const { session, view, steps } = useControl(), status = computed(() => session.value!.status)
const settings = computed(() => status.value.settings)
const others = computed(() => status.value.offers?.values.filter(({ setting, name }) => !setting && status.value.variables?.[name] !== undefined) ?? [])
const isOff = computed(() => !!session.value?.whyNot.set || !!view.closing || !!view.asking)
/** Also those that do not count: the task goes on to the next block by all of them */
const done = computed(() => session.value!.tally?.reduce((sum, one) => sum + (one.block === status.value.block ? one.trials + (one.void ?? 0) : 0), 0) ?? 0)
const planned = computed(() => status.value.offers?.blocks.find(({ id }) => id === status.value.block)?.trials)

const words = (value: Scalar | null | undefined): string => value === true ? 'yes' : value === false ? 'no' : value === null || value === undefined ? '\u2013' : String(value)
const choices = (name: string, all: readonly number[], now: number) => all.map(value => ({ label: String(value), on: value === now, run: () => { if (value !== now) void steps.set(name, value) } }))
</script>

<template>
  <Module title="Task" ruled data-key="module settings">
    <template v-if="settings.length" #aside><span v-if="!isBeside" class="clip" :class="{ waits: settings.some(({ waiting }) => waiting !== undefined) }">{{ countsFrom(settings, true) }}</span><Keys :keys="KEYS.settings" /></template>
    <div class="settings scroll">
      <p v-if="status.taskState" class="row"><span class="name">State</span><b v-whole class="clip">{{ status.taskState }}</b><span v-whole class="more clip">{{ heldInWords(status) }}</span></p>
      <p v-if="status.block" class="row"><span class="name">Block</span><b v-whole class="clip">{{ status.block }}</b><span class="more">{{ done }}{{ planned === undefined ? '' : ` of ${planned}` }} done</span></p>
      <template v-for="one in settings" :key="one.name">
        <SettingRow v-if="!one.values" :setting="one" />
        <p v-else class="row">
          <span v-whole class="name clip">{{ one.label }}</span>
          <MenuButton :items="choices(one.name, one.values, standing(one))" :label="one.label" words :disabled="isOff" class="value" :data-key="`field ${one.name}`">{{ standing(one) }} {{ one.unit }}<Icon name="caret-down" :size="10" /></MenuButton>
          <span v-if="one.waiting !== undefined" class="later waits" data-passing><Icon name="hourglass" :size="14" />from trial {{ nextTrial(session!) }}, now {{ one.value }}</span>
        </p>
      </template>
      <p v-for="{ name, isPerTrial } in others" :key="name" class="row"><span v-whole class="name clip">{{ name }}</span><b v-whole class="clip">{{ words(status.variables![name]) }}</b><span class="more">{{ isPerTrial ? 'this trial' : '' }}</span></p>
      <p v-if="!status.taskState" class="nothing">{{ session!.state === 'starting' ? 'Not known yet' : 'This experiment has no task: the animal looks round, and nothing is counted' }}</p>
    </div>
    <PlaceWords v-if="isBeside" is-column />
  </Module>
</template>

<style scoped>
.settings { container-type: inline-size; flex: 0 1 auto; min-height: 0; max-height: 212px; }
.row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(76px, auto); align-items: center; column-gap: 10px; min-height: 27px; border-bottom: 1px solid var(--rule); }
.name { color: var(--ink-3); }
.row b { font: var(--regular) var(--text-figure)/20px var(--mono); color: var(--ink); }
.more { font-size: var(--text-label); text-align: right; color: var(--ink-3); }
.later { grid-column: 1 / -1; display: inline-flex; align-items: center; gap: 5px; font-size: var(--text-label); line-height: 18px; }
.waits { color: var(--ink); }
.value { justify-self: end; grid-column: 2 / -1; height: 24px; font: var(--regular) var(--text-figure)/20px var(--mono); }
/* Beside the map: the words stand over their values */
@container (max-width: 250px) {
  .row { grid-template-columns: minmax(0, 1fr) auto; padding: 4px 0; }
  .row .more { grid-column: 1 / -1; text-align: left; line-height: 17px; }
}
</style>
