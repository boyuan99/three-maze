<script setup lang="ts">
// Opens the valve once, for as long as somebody says, so that water fills its line before the first animal of a day (flush.ts). The valve is open
// only while this panel is: whatever closes the panel closes the valve, too.
import { onBeforeUnmount, ref, watch } from 'vue'
import { readAmount } from '../../console/amounts.ts'
import Icon from '../../ui/parts/Icon.vue'
import Popover from '../../ui/parts/Popover.vue'
import { useControl } from '../control.ts'
import PressButton from '../parts/PressButton.vue'
import { long } from './onRig.ts'

/** The longest flush that the rig file allows, ms */
const props = defineProps<{ most: number }>()
const { view, flush, focus, tell, rest: { choice } } = useControl(), { isOn, isClosing, said } = flush
const button = ref<HTMLElement | null>(null), isOpen = ref(false), text = ref(''), reason = ref(''), ms = ref(0)

function open(): void {
  flush.forget()
  text.value ||= String(props.most)
  reason.value = ''
  isOpen.value = true
}
function close(): void {
  flush.stop()
  isOpen.value = false
}
async function start(): Promise<void> {
  const read = readAmount(text.value, 'ms', { longestMs: props.most, gapMs: 0, mostMs: Infinity, leftMs: Infinity })
  if ('reason' in read) return void (reason.value = read.reason)
  if ('ul' in read) return
  if (!await choice.isTyped()) return close()
  ms.value = read.ms
  await flush.start(read.ms)
  // A valve that may be open says so above
  if (!isOpen.value && said.value && !view.valveOpen) tell(said.value.text)
}
// The button that somebody has pressed goes, and another one comes in its place: the keyboard stays there
watch(isOn, (is) => { if (isOpen.value) void focus(is ? 'flush stop' : 'flush start') })
onBeforeUnmount(close)
</script>

<template>
  <button ref="button" type="button" class="flush" :class="{ 'is-open': isOpen }" data-key="flush" data-keeps-focus aria-haspopup="dialog" :aria-expanded="isOpen" @click="isOpen ? close() : open()">Flush the line<Icon name="caret-down" :size="10" /></button>
  <Popover v-if="isOpen" :anchor="button" align="end" label="Flush the line" @close="close">
    <div class="panel">
      <p>Water runs out of the spout as long as the valve is open. <b>No animal may be at it.</b></p>
      <label class="time" :class="{ 'is-bad': reason }">
        Open the valve for
        <input
          v-model="text" data-first data-key="flush ms" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="For how long, ms" :aria-invalid="!!reason" :disabled="isOn" @input="reason = ''"
          @keydown.enter.prevent="focus('flush start')"
        >ms
      </label>
      <p v-if="reason" class="is-bad" role="alert">{{ reason }}</p>
      <p v-else-if="isClosing" class="is-bad" role="alert">The program that had opened the valve is gone, and another one closes it now. If water runs, shut it off by hand.</p>
      <p v-else-if="isOn" role="status">The valve opens in a moment, and closes by itself after {{ long(ms) }}.</p>
      <p v-else-if="said" :class="{ 'is-bad': said.isBad }" role="status">{{ said.text }}</p>
      <p v-else>The rig file allows up to {{ long(most) }} at a time.</p>
      <PressButton v-if="isOn" label="Close it now" kind="danger" outlined data-key="flush stop" @press="flush.stop()" />
      <PressButton v-else label="Open the valve" kind="primary" weight="starts" data-key="flush start" :disabled="!text.trim()" @press="start" />
    </div>
  </Popover>
</template>

<style scoped>
.flush { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 25px; margin: 0 -8px 0 auto; padding: 0 8px; border-radius: var(--radius-m); font-size: var(--text-body); font-weight: var(--regular); line-height: 25px; letter-spacing: 0; color: var(--ink-2); }
.flush:hover, .flush.is-open { background: var(--wash); color: var(--ink); }
.panel { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; width: 288px; padding: 6px 8px 8px; }
.panel p { font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.panel p b { font-weight: var(--medium); color: var(--ink); }
.panel p.is-bad { color: var(--red); }
.time { display: flex; align-items: center; align-self: stretch; gap: 8px; color: var(--ink-2); }
.time input { width: 72px; height: 26px; margin-left: auto; padding: 0 7px; border-radius: var(--radius-s); background: var(--wash); font: var(--regular) var(--text-figure)/26px var(--mono); text-align: right; color: var(--ink); }
.time input:focus { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); outline: none; }
.time.is-bad input { box-shadow: inset 0 0 0 1px var(--red); }
</style>
