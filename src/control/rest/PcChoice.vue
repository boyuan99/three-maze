<script setup lang="ts">
// The port of the ball, the output of the valve or the folder of the data, as it holds, with a menu to choose another one for this PC (choice.ts). A port
// and an output can also be typed: then the field stands in the place of the menu, and what cannot be that is said below it. What is not as in the
// file is marked beside it; a folder, whose path can take all of the room, above it (RestPlate.vue).
import { computed, onBeforeUnmount, ref } from 'vue'
import { deviceOf } from '../../console/words.ts'
import type { Port } from '../../console/words.ts'
import type { OwnOfPc } from '../../electron.d.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import { vWhole } from '../../ui/whole.ts'
import { useControl } from '../control.ts'
import { useSerialPort } from '../serial/port.ts'
import ChosenMark from './ChosenMark.vue'

const props = defineProps<{
  what: OwnOfPc
  /** What stands there, and its name alone; null if nobody knows it */
  words: string
  name: string | null
  /** What the file has, if something else is chosen; null if nobody can say it */
  inFile?: string | null
  /** Those that Windows has; null if it does not say */
  ports?: readonly Port[] | null
}>()
const WORDS: Record<OwnOfPc, { label: string, title: string, another: string }> = {
  ballPort: { label: 'The port of the ball', title: 'The port of the ball, for all experiments on this PC', another: 'Another port' },
  waterOutput: { label: 'The output that opens the valve', title: 'The output that opens the valve, for all experiments on this PC', another: 'Another output' },
  dataFolder: { label: 'The folder of the data', title: 'The folder of the data, for all experiments on this PC', another: 'Choose another folder' },
}
const { rest: { choice }, tell, focus } = useControl(), serial = useSerialPort()
const key = computed(() => `own ${props.what}`), says = computed(() => WORDS[props.what])

/** Resolves to why it cannot be that, or '' */
async function choose(text: string | null): Promise<string> {
  const { isDone, why } = await choice.choose(props.what, text)
  if (!isDone) return why
  if (props.what === 'ballPort') serial.follow()
  if (why) tell(why)
  return ''
}
const orTell = async (text: string | null) => {
  const why = await choose(text)
  if (why) tell(why)
}
async function another(): Promise<void> {
  if (props.what !== 'dataFolder') return type()
  const { why } = await choice.chooseFolder()
  if (why) tell(why)
}

const fileHas = computed(() => props.inFile === undefined ? props.name : props.inFile)
const items = computed((): MenuItem[] => [
  { title: says.value.title },
  ...props.what !== 'ballPort' ? [] : [
    ...props.ports?.map((one): MenuItem => ({ label: one.name, hint: deviceOf(one), on: one.name === props.name, run: () => { void orTell(one.name) } })) ?? [],
    ...props.ports?.length ? [] : [{ label: props.ports ? 'Windows has no serial port' : 'Windows does not say which ports it has', disabled: true }],
    'rule' as const
  ],
  { label: says.value.another, icon: props.what === 'dataFolder' ? 'folder-open' : 'pencil-simple', run: () => { void another() } },
  ...choice.now.value?.[props.what] ? [{ label: `As in the file${fileHas.value === null ? '' : ` (${fileHas.value})`}`, icon: 'arrow-counter-clockwise', run: () => { void orTell(null) } }] : []
])

// ---- typing ----
const text = ref<string | null>(null), reason = ref('')
function type(): void {
  text.value = props.name ?? ''
  reason.value = ''
  choice.typing.add(beforeRun)
  void focus(key.value)
}
function end(): void {
  text.value = null
  choice.typing.delete(beforeRun)
}
/** What cannot be that stays, with the reason, until it is right or somebody lets it be. Resolves to whether it is taken, or nothing was to be */
async function take(): Promise<boolean> {
  const wanted = text.value?.trim()
  if (wanted && wanted !== props.name) reason.value = await choose(wanted)
  if (reason.value) return false
  end()
  return true
}
async function beforeRun(): Promise<boolean> {
  const isTaken = await take()
  if (!isTaken) void focus(key.value)
  return isTaken
}
onBeforeUnmount(end)
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing) return // it ends a word of an input method
  event.preventDefault()
  void take()
}
/** Not with a look at another program, where the number may stand: nobody has typed it to its end then. The page of another experiment may not have the
 *  field, so whoever goes elsewhere is told */
async function onBlur({ target }: FocusEvent): Promise<void> { if (document.activeElement !== target && !await take()) tell(reason.value) }
function onEscape(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  end()
  void focus(key.value)
}
</script>

<template>
  <span class="own" :class="`is-${what}`">
    <span v-if="text !== null" class="own__typed" :class="{ 'is-bad': reason }">
      <input
        v-model="text" class="own__field" :data-key="key" :aria-label="says.label" :aria-invalid="!!reason" spellcheck="false" autocomplete="off"
        @input="reason = ''" @keydown.enter="onEnter" @keydown.escape="onEscape" @blur="onBlur"
      >
      <span v-if="reason" class="own__why" role="alert">{{ reason }}</span>
    </span>
    <span v-else class="own__held">
      <MenuButton :items="items" words align="start" :label="says.label" class="own__button" :data-key="key" data-keeps-focus><span v-whole class="clip">{{ words }}</span><Icon name="caret-down" :size="10" /></MenuButton>
      <ChosenMark v-if="inFile !== undefined && what !== 'dataFolder'" :in-file="inFile" class="own__mark" />
    </span>
  </span>
</template>

<style scoped>
.own { display: flex; align-items: center; flex: 0 1 auto; min-width: 0; margin-left: -8px; }
/* Where a long name leaves no room for the mark it goes below the line, and is not seen: the name is worth more than half of its letters */
.own__held { display: flex; flex-wrap: wrap; column-gap: 5px; min-width: 0; height: 29px; overflow: hidden; }
.own :deep(.own__button) { flex: 0 1 auto; min-width: 0; height: 29px; font: inherit; letter-spacing: inherit; color: inherit; }
.own :deep(.own__button .icon) { flex: none; color: var(--ink-3); }
.own__mark { margin-right: 6px; line-height: 29px; }
.own__typed { position: relative; display: flex; flex: 0 1 auto; min-width: 0; }
.own__field { width: 190px; min-width: 0; height: 27px; padding: 0 8px; border-radius: var(--radius-s); background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); font: var(--regular) var(--text-body)/27px var(--mono); letter-spacing: 0; color: var(--ink); }
.own__field:focus-visible { outline: none; }
.is-bad .own__field { box-shadow: inset 0 0 0 1px var(--red); }
.own__why { position: absolute; z-index: 5; left: 0; top: calc(100% + 4px); width: max-content; max-width: 260px; padding: 4px 8px; border-radius: var(--radius-s); font: var(--regular) var(--text-label)/16px var(--sans); letter-spacing: 0; white-space: normal; background: var(--red-wash); color: var(--red); }
/* Small, at the right end of the label of its cell */
.is-waterOutput { margin: 0 -8px 0 0; }
.is-waterOutput .own__held { flex-direction: row-reverse; height: 20px; }
.is-waterOutput .own__mark { margin: 0; font-size: var(--text-note); line-height: 20px; }
.is-waterOutput :deep(.own__button) { height: 20px; }
.is-waterOutput .own__field { width: 130px; height: 22px; margin: -1px 8px 0 0; font-size: var(--text-note); line-height: 22px; }
.is-waterOutput .own__why { left: auto; right: 8px; }
</style>
