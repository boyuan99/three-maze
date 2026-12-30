<script setup lang="ts">
// The lines of a port, the newest on top: as they were sent, or each figure in the column of its field. Below them the way to record all of them.
import { computed, ref } from 'vue'
import { timeOfLine } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import Words from '../../ui/parts/Words.vue'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import Tabs from '../parts/Tabs.vue'
import { FIELDS, fieldsOf, seen } from './lines.ts'
import type { Line } from './port.ts'

const props = defineProps<{
  lines: readonly Line[]
  /** The list stands still, and since when, in words */
  held: string
  isOpen: boolean
  /** What records the stream */
  command: string
}>()
const { tell } = useControl()
const linesAs = ref<'sent' | 'columns'>('sent')
const rows = computed(() => props.lines.map(({ id, at, text, own = '' }) => ({
  id, at: timeOfLine(at), text: seen(text), figures: linesAs.value === 'columns' && !own ? fieldsOf(text) : null, way: own === 'port' ? '' : own,
})))
const copy = () => void navigator.clipboard.writeText(props.command).then(() => tell('Command copied'), () => tell('It could not be copied'))
</script>

<template>
  <section class="lower">
    <Tabs model-value="lines" :tabs="[{ id: 'lines', label: 'Lines' }]" fixed>
      <span v-if="held" class="held">{{ held }}</span>
      <Words :value="linesAs" :options="[{ value: 'sent', label: 'As sent' }, { value: 'columns', label: 'Columns' }]" label="The lines" data-key="lines-as" @change="linesAs = $event" />
    </Tabs>
    <p v-if="linesAs === 'columns'" class="line is-caption" aria-hidden="true"><span>came at</span><span v-for="(name, i) in FIELDS" :key="i">{{ name }}</span></p>
    <div class="lines scroll" role="log" aria-live="off" aria-label="Lines of the port" tabindex="0" data-key="lines">
      <template v-for="{ id, at, text, figures, way } in rows" :key="id">
        <p v-if="figures" class="line"><span>{{ at }}</span><span v-for="(value, i) in figures" :key="i">{{ value }}</span></p>
        <p v-else class="line is-text"><span>{{ at }}</span><span v-whole class="clip"><i v-if="way">{{ way }}</i>{{ text }}</span></p>
      </template>
      <p v-if="!rows.length" class="lines__none">{{ isOpen ? 'Send the start line. Then the device writes one line for every sample.' : 'Every line that the device writes stands here, the newest on top.' }}</p>
    </div>
    <p class="record">
      <span>To record the stream, close the port here and run in the folder of three-maze:</span><code v-whole class="clip">{{ command }}</code>
      <button type="button" class="link" data-keeps-focus data-key="copy-command" @click="copy"><Icon name="copy" :size="14" />Copy</button>
    </p>
  </section>
</template>

<style scoped>
.lower { display: flex; flex-direction: column; flex: 1 0 271px; height: 0; overflow-x: clip; }
.held { font-size: var(--text-label); color: var(--ink-3); }
.line {
  display: grid; grid-template-columns: 92px 96px repeat(12, minmax(0, 1fr)); column-gap: 8px; height: 19px; padding: 0 var(--edge);
  font: var(--regular) var(--text-label)/19px var(--mono); letter-spacing: -0.02em; text-align: right; color: var(--ink); white-space: nowrap; user-select: text;
}
.line span:first-child { text-align: left; color: var(--ink-3); }
.line.is-caption { flex: none; height: auto; padding-top: 4px; font: var(--regular) var(--text-note)/18px var(--sans); letter-spacing: 0; color: var(--ink-3); }
.lines { flex: 1; min-height: 0; padding: 5px 0; }
.lines:focus-visible { outline-offset: -2px; }
/* The columns stay below their titles, whatever room the scroll bar takes */
.lines .line { padding-right: calc(var(--edge) - (100vw - 100%)); }
.line.is-text { display: flex; text-align: left; }
.line.is-text span:first-child { flex: 0 0 92px; }
.line.is-text .clip { white-space: pre; unicode-bidi: isolate; }
.line i { padding-right: 8px; font-family: var(--sans); color: var(--ink-3); }
.lines__none { padding: 12px var(--edge); color: var(--ink-3); }
.record { display: flex; align-items: center; gap: 12px; flex: none; min-height: 34px; margin: 0 var(--edge); border-top: 1px solid var(--rule-firm); font-size: var(--text-label); color: var(--ink-3); }
.record > span { flex: none; }
.record .link { margin-left: auto; }
.record code { font: var(--regular) var(--text-note)/18px var(--mono); color: var(--ink); user-select: text; }
</style>
