<script setup lang="ts">
// A setting of the experiment: its field, its limits, and below them what there is to say besides, so that the figures stay under each other.
// Only Enter takes what is typed. What is left without it says that it was not taken, and offers it: nobody shall believe that it counts.
import { computed, ref, watch } from 'vue'
import Icon from '../../ui/parts/Icon.vue'
import Keys from '../../ui/parts/Keys.vue'
import { useControl } from '../control.ts'
import { readSetting, standing } from './settings.ts'
import type { Setting } from './settings.ts'

/** How long the row says that something was not taken */
const LEFT_MS = 5000
const props = defineProps<{ setting: Setting }>()
const { session, view, steps, focus } = useControl(), field = ref<HTMLInputElement | null>(null)

const typed = computed(() => view.typing?.name === props.setting.name ? view.typing : null), left = computed(() => !typed.value && view.left?.name === props.setting.name ? view.left : null)
const isOff = computed(() => !!session.value?.whyNot.set || !!view.closing || !!view.asking)

function type(event: Event): void { Object.assign(view, { typing: { name: props.setting.name, text: (event.target as HTMLInputElement).value }, left: null }) }
/** Whether it could be read. Else it stays in the field, with the reason */
function take(text: string): boolean {
  const { name } = props.setting, read = readSetting(props.setting, text), isRead = 'value' in read
  Object.assign(view, { typing: isRead ? null : { name, text, reason: read.reason }, left: null })
  if (isRead && read.value !== standing(props.setting)) void steps.set(name, read.value)
  return isRead
}
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing) return // it ends a word of an input method
  event.preventDefault()
  if (!typed.value || take(typed.value.text)) field.value?.blur()
}
/** Left without Enter: the value that holds comes back into the field */
function leave(): void {
  const { name, text } = typed.value ?? {}
  if (name === undefined || text === undefined) return
  view.typing = null
  const read = readSetting(props.setting, text)
  if (text.trim() === '' || ('value' in read && read.value === standing(props.setting))) return
  const own = { name, text: text.trim(), reason: 'reason' in read ? read.reason : undefined }
  view.left = own
  setTimeout(() => { if (view.left?.name === own.name && view.left.text === own.text) view.left = null }, LEFT_MS)
}
function takeBack(): void {
  void steps.set(props.setting.name, props.setting.value)
  void focus(`field ${props.setting.name}`)
}
watch(isOff, (is) => { if (is) leave() })
/** A setting is a whole: a press takes all of it, so that what is typed takes its place */
function onPress(): void {
  field.value?.focus()
  field.value?.select()
}
</script>

<template>
  <div class="setting" :class="{ 'is-waiting': setting.waiting !== undefined, 'is-bad': typed?.reason }" :data-key="`setting ${setting.name}`">
    <label class="setting__label clip" :for="`setting-${setting.name}`">{{ setting.label }}</label>
    <input
      :id="`setting-${setting.name}`" ref="field" class="setting__field" :value="typed ? typed.text : String(standing(setting))" :data-key="`field ${setting.name}`" inputmode="decimal" autocomplete="off" spellcheck="false"
      :disabled="isOff" :aria-invalid="!!typed?.reason" :aria-describedby="`more-${setting.name}`" @input="type" @focus="field?.select()" @blur="leave" @mousedown.prevent="onPress" @keydown.enter="onEnter"
      @keydown.escape="view.typing = null"
    >
    <span class="setting__unit">{{ setting.unit }}</span>
    <span :id="`more-${setting.name}`" class="setting__more">
      <span v-if="typed?.reason" class="is-bad" role="alert">{{ typed.reason }}</span><template v-else-if="typed"><Keys keys="Enter" /> takes it</template><template v-else>{{ setting.max === Infinity ? 'any number' : `${setting.min} to ${setting.max}` }}</template>
    </span>
    <p v-if="left" class="setting__below" data-passing>
      <span :class="{ 'is-bad': left.reason }" role="alert">{{ left.text }} not taken{{ left.reason ? `: ${left.reason}` : '' }}</span>
      <button v-if="!left.reason" type="button" class="link" data-key="take-left" data-keeps-focus @click="take(left.text)">Take {{ left.text }}</button>
    </p>
    <p v-else-if="setting.waiting !== undefined" class="setting__below" data-passing>
      <span class="waits"><Icon name="hourglass" :size="14" />from trial {{ (session!.trial?.number ?? 0) + 1 }}, now {{ setting.value }}</span>
      <button type="button" class="link" :data-key="`take-back ${setting.name}`" data-keeps-focus @click="takeBack">Take back</button>
    </p>
  </div>
</template>

<style scoped>
.setting { display: grid; grid-template-columns: minmax(0, 1fr) 56px 20px 88px; align-items: center; column-gap: 6px; min-height: 30px; border-bottom: 1px solid var(--rule); }
.setting__label { color: var(--ink-2); }
.setting__field { width: 56px; height: 23px; padding: 0 7px; border-radius: var(--radius-s); background: var(--wash); font: var(--regular) var(--text-figure)/23px var(--mono); text-align: right; color: var(--ink); }
.setting__field:hover { background: var(--press); }
.setting__field:focus { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); outline: none; }
.setting__field:disabled { background: none; color: var(--ink-3); }
.setting.is-bad .setting__field { box-shadow: inset 0 0 0 1px var(--red); }
.setting.is-waiting .setting__field:not(:focus) { background: none; box-shadow: inset 0 0 0 1px var(--ink); font-weight: var(--semibold); }
.setting__unit { color: var(--ink-3); }
.setting__more { display: flex; align-items: center; justify-content: flex-end; gap: 5px; font-size: var(--text-label); color: var(--ink-3); white-space: nowrap; }
.setting__below { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 14px; height: 21px; margin-top: -3px; font-size: var(--text-label); line-height: 18px; }
.waits { display: inline-flex; align-items: center; gap: 5px; color: var(--ink); }
/* Beside the map: the word stands over its field */
@container (max-width: 250px) {
  .setting { grid-template-columns: 56px 20px minmax(0, 1fr); padding: 5px 0; row-gap: 2px; }
  .setting__label { grid-column: 1 / -1; line-height: 18px; }
  .setting__below { flex-wrap: wrap; justify-content: flex-start; gap: 0 14px; height: auto; margin-top: 0; }
}
</style>
