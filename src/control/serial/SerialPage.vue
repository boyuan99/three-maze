<script setup lang="ts">
// The page of the serial monitor: whether the device on a port answers. How the port stands, its figures, the line that is sent to it, and
// below them what comes (PortLines.vue). While a session runs the port is the session's, and here stands how its samples come (TakenPort.vue).
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from 'vue'
import { voiceOf } from '../../console/voice.ts'
import { deviceOf, timeOfLine } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import TextInput from '../../ui/parts/TextInput.vue'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import Fact from '../parts/Fact.vue'
import Plate from '../parts/Plate.vue'
import PressButton from '../parts/PressButton.vue'
import RuledLine from '../parts/RuledLine.vue'
import Voice from '../parts/Voice.vue'
import { useSerialPort } from './port.ts'
import type { Line } from './port.ts'
import PortLines from './PortLines.vue'
import { portFigures, portVoice, recordCommand } from './said.ts'
import TakenPort from './TakenPort.vue'

/** So often what has come is drawn, however much it is, ms */
const DRAWN_MS = 200
const BAUDS = [9600, 115200, 230400].map(value => ({ value, label: String(value) }))

const control = useControl(), { isOn, isRehearsal, isConnected, answers, view, rest, store, focus } = control, port = useSerialPort()

const drawn = shallowRef({ at: Date.now(), heard: port.read() }), held = shallowRef<{ at: number, lines: Line[] } | null>(null)
let isShown = false, ticking: ReturnType<typeof setTimeout> | undefined
function draw(): void {
  clearTimeout(ticking)
  drawn.value = { at: Date.now(), heard: port.read() }
  if (isShown && port.isOpen) ticking = setTimeout(draw, DRAWN_MS)
}
watch([() => port.state, () => port.trouble], () => {
  if (!port.isOpen) held.value = null
  draw()
})

// The ports that Windows has can be asked for only while nothing runs
async function lookAtPorts(): Promise<void> {
  if (!isShown || isOn.value || !isConnected.value) return
  port.ports = (await store.describe()).description?.ports ?? null
}
watch([isConnected, isOn, () => view.hasKeyboard, () => port.trouble], lookAtPorts)
onActivated(() => {
  isShown = true
  draw()
  void lookAtPorts()
})
function leave(): void {
  isShown = false
  clearTimeout(ticking)
}
onDeactivated(leave)
onBeforeUnmount(leave)

watch(() => rest.look.value?.port, (its) => { if (its) port.suggest(its) }, { immediate: true })
/** One that is not in the list of Windows is typed */
const isTyping = ref(false)
const choices = computed((): MenuItem[] => [
  ...port.ports?.length ? port.ports.map(one => ({ label: one.name, hint: deviceOf(one), on: one.name === port.name, run: () => port.choose(one.name) }))
    : [{ label: isConnected.value ? 'Windows has no serial port' : 'The backend does not say which ports there are', disabled: true }],
  'rule', { label: 'Another port', icon: 'pencil-simple', run: () => { isTyping.value = true; void focus('port') } }
])

const said = computed(() => {
  const { at, heard } = drawn.value
  if (port.state === 'closed' && !answers.value) return voiceOf({ session: null, backend: false }, [], at)
  return portVoice(port, heard, at)
})
const figures = computed(() => portFigures(port, drawn.value.heard, drawn.value.at))

const open = async () => { void focus(await port.open() ? 'line' : 'port-open') }
async function close(): Promise<void> {
  await port.close().catch(() => {}) // it closes with its connection
  void focus('port-open')
}
async function send(event?: KeyboardEvent): Promise<void> {
  // One that is held down, and one that ends a word of an input method, send nothing
  if (event?.repeat || event?.isComposing) return
  held.value = null
  const done = port.send()
  draw()
  await done
  draw()
}
const hold = () => { held.value = held.value ? null : { at: drawn.value.at, lines: drawn.value.heard.lines } }
function clear(): void {
  port.clear()
  if (held.value) held.value = { ...held.value, lines: [] }
  draw()
}
</script>

<template>
  <!-- In a rehearsal nobody else needs the port: one that is open stays here, and why it is no longer open is told -->
  <TakenPort v-if="isOn && port.state === 'closed' && !(isRehearsal && port.trouble)" />
  <main v-else class="page">
    <Voice heading :tone="said.tone" :sign="said.sign" :text="said.text" label="The port">
      <template #act>
        <PressButton v-if="port.isOpen" label="Close the port" kind="line" :disabled="port.state === 'closing'" data-key="port-close" @press="close" />
        <PressButton v-else :label="port.trouble ? 'Try again' : 'Open the port'" kind="primary" :icon="port.trouble ? 'arrow-clockwise' : ''" :disabled="!isConnected || port.state === 'opening'" data-key="port-open" @press="open" />
      </template>
      <template #facts><Fact :text="said.why" gives="way" /></template>
    </Voice>
    <Plate><Cells kind="figures"><Cell v-for="one in figures" :key="one.label" v-bind="one" sign="" :data-key="`cell ${one.label}`" /></Cells></Plate>
    <RuledLine kind="serial" label="Port">
      <span class="field">
        <span>Port</span>
        <span v-if="port.state !== 'closed'" class="field__fixed">{{ port.name }}</span>
        <TextInput v-else-if="port.ports === null || isTyping" :value="port.name" label="Port" mono class="field__port" :check="text => text.trim() ? null : 'A name, such as COM3'" data-key="port" @change="port.choose" @done="isTyping = false" />
        <MenuButton v-else :items="choices" label="Port" words align="start" class="field__menu" data-key="port" @click="lookAtPorts">{{ port.name }}<Icon name="caret-down" :size="12" /></MenuButton>
      </span>
      <span class="field"><span>Baud</span><Words :value="port.baud" :options="BAUDS" label="Baud rate" :disabled="port.state !== 'closed'" @change="port.baud = $event" /></span>
      <label class="field">
        <span>Start line</span>
        <TextInput :value="port.line" label="Line to send" mono class="field__line" :disabled="port.state !== 'open'" data-key="line" @input="port.line = $event.target.value" @keydown.enter.capture.stop.prevent="send" />
      </label>
      <PressButton label="Send" :keys="port.state === 'open' ? 'Enter' : ''" :disabled="port.state !== 'open' || !port.line.trim()" tip="The Teensy sends its samples once it has got the start line" data-key="send" @press="send()" />
      <span class="push" />
      <PressButton :label="held ? 'Go on' : 'Hold'" :icon="held ? 'play-fill' : 'pause-fill'" :disabled="port.state !== 'open'" tip="Holds the list still; the lines go on coming" data-key="hold" @press="hold" />
      <PressButton label="Clear" icon="trash" :disabled="!drawn.heard.lines.length" data-key="clear-lines" @press="clear" />
    </RuledLine>
    <PortLines :lines="held?.lines ?? drawn.heard.lines" :held="held ? `held at ${timeOfLine(held.at)}` : ''" :is-open="port.isOpen" :command="recordCommand(port)" />
  </main>
</template>

<style scoped>
.field { display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--ink-3); }
.field__fixed { font: var(--regular) var(--text-figure)/23px var(--mono); color: var(--ink); }
.field :deep(.field__menu) { height: 23px; padding: 0 5px; font: var(--regular) var(--text-figure)/23px var(--mono); border-radius: var(--radius-s); }
.field__line { width: 118px; }
.field__port { width: 84px; }
.field :deep(.text-input__field:not(:disabled)) { background: var(--wash); }
.field :deep(.text-input__field:not(:disabled):focus) { background: var(--plate); }
.field :deep(.words) { margin-left: -6px; }
</style>
