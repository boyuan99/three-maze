<script setup lang="ts">
// The line below that of the animal: with what the next session of v1 starts, where its experiment lets one choose (startSettings.ts).
import { useControl } from '../control.ts'
import RuledLine from '../parts/RuledLine.vue'
import AskField from './AskField.vue'

const { rest: { start }, focus } = useControl(), { fields, isOther, last } = start

/** To the next of them, and from the last one nowhere, so that no key writes into a field by mistake */
function goOn(at: number): void {
  const next = fields.value[at + 1]
  if (next) void focus(`start ${next.name}`)
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}
</script>

<template>
  <RuledLine kind="settings" label="Settings" title="Settings">
    <div class="fields">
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
.last { flex: 0 1 auto; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
