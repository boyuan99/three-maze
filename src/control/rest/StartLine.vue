<script setup lang="ts">
// The line below that of the animal: with what the next session of v1 starts, where its experiment lets one choose (startSettings.ts). For all others
// it says in a few quiet words how that is, and stands there all the same: nothing below it moves with the choice in the list.
import { computed } from 'vue'
import { useControl } from '../control.ts'
import RuledLine from '../parts/RuledLine.vue'
import AskField from './AskField.vue'

const { rest, focus } = useControl(), { start, what, entry, described } = rest, { fields, isOther, last } = start
const words = computed(() => {
  if (what.value?.kind !== 'experiment') return what.value?.kind === 'maze' ? 'Those of the experiment that runs in it' : '\u2013'
  const { design, problem } = entry.value!
  if (design) return problem ? '\u2013' : 'None that can be chosen before the start'
  // Of v0.3 the last ones are taken in the cell of the water (cells.ts)
  if (Object.keys(rest.settingsFor(entry.value!).other).length) return 'As the last session ended. They can be changed while it runs'
  const settings = described.value?.description?.settings
  return settings?.length === 0 ? 'None that can be changed' : `As in its file${settings ? '. They can be changed while it runs' : ''}`
})

/** To the next of them, and from the last one nowhere, so that no key writes into a field by mistake */
function goOn(at: number): void {
  const next = fields.value[at + 1]
  if (next) void focus(`start ${next.name}`)
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}
</script>

<template>
  <RuledLine kind="settings" label="Settings" title="Settings">
    <span v-if="!fields.length" class="words clip">{{ words }}</span>
    <div v-else class="fields">
      <AskField
        v-for="(one, i) in fields" :key="one.name" :field="{ ...one, kind: one.options.length ? 'choice' : 'number', hint: '', isRequired: true }" :text="one.text" :why="one.why" :aside="one.aside" :is-other="one.isOther"
        :data-key="`start ${one.name}`" @type="start.type(one.name, $event)" @leave="start.leave(one.name)" @enter="goOn(i)"
      />
    </div>
    <button v-if="last" type="button" class="link last" :title="last" data-key="start as last" @click="start.asLast()">As last time: {{ last }}</button>
    <button v-if="isOther" type="button" class="link" data-key="start as file" @click="start.asInFile()">As in the file</button>
  </RuledLine>
</template>

<style scoped>
.fields { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 26px; flex: 1; min-width: 0; padding: 8px 0; }
.words { color: var(--ink-3); }
.last { flex: 0 1 auto; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
