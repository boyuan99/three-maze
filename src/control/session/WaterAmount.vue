<script setup lang="ts">
// How much a press on the water gives in a session of v1: as much as a reward of the experiment, or an amount of one's own, which stays until
// somebody takes it back. What the rig allows stands below, and nothing is taken that it would refuse.
import { computed, ref } from 'vue'
import { readAmount } from '../../console/amounts.ts'
import type { Unit } from '../../console/amounts.ts'
import { amount, volume } from '../../console/words.ts'
import Button from '../../ui/parts/Button.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import Popover from '../../ui/parts/Popover.vue'
import Words from '../../ui/parts/Words.vue'
import { useControl } from '../control.ts'

defineProps<{ disabled: boolean }>()
const { view, session, focus } = useControl()
const button = ref<InstanceType<typeof IconButton> | null>(null), isOpen = ref(false)
const status = computed(() => session.value!.status), limits = computed(() => status.value.waterLimits), usual = computed(() => status.value.reward)

const UNITS = [{ value: 'ms', label: 'ms' }, { value: 'ul', label: '\u00b5l' }] as const
const unit = ref<Unit>('ms'), text = ref(''), reason = ref('')
function open(): void {
  const { ms, ul } = { ms: undefined, ul: undefined, ...view.amount ?? usual.value }
  unit.value = limits.value?.ul && (ul !== undefined || ms === undefined) ? 'ul' : 'ms'
  text.value = view.amount ? String(unit.value === 'ul' ? ul : ms) : ''
  reason.value = ''
  isOpen.value = true
}
function close(): void {
  isOpen.value = false
  void focus('water-amount')
}
function take(): void {
  const read = readAmount(text.value, unit.value, limits.value)
  if ('reason' in read) return void (reason.value = read.reason)
  view.amount = read
  close()
}
function takeBack(): void {
  view.amount = null
  close()
}
</script>

<template>
  <IconButton
    ref="button" icon="caret-down" label="How much" :size="24" :icon-size="12" class="amount" :class="{ 'is-own': view.amount }" data-key="water-amount" data-keeps-focus aria-haspopup="dialog" :aria-expanded="isOpen"
    :disabled="disabled" @click="isOpen ? close() : open()"
  />
  <Popover v-if="isOpen" :anchor="button?.$el ?? null" label="How much water a press gives" @close="isOpen = false">
    <form class="form" @submit.prevent="take">
      <button type="button" class="choice" :class="{ 'is-on': !view.amount }" data-key="amount usual" @click="takeBack">As much as the experiment gives<b>{{ usual ? amount(usual) : 'not known yet' }}</b></button>
      <label class="own" :class="{ 'is-bad': reason }">
        <span>Another amount</span>
        <input v-model="text" data-first data-key="amount own" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Another amount" :aria-invalid="!!reason" @input="reason = ''">
        <Words v-if="limits?.ul" :value="unit" :options="UNITS" label="Of the amount" @change="unit = $event" /><span v-else>ms</span>
      </label>
      <p v-if="reason" class="is-bad" role="alert">{{ reason }}</p>
      <p v-else-if="limits">
        {{ limits.ul && unit === 'ul' ? `${volume(limits.ul[0])} to ${volume(limits.ul[1])}` : `Up to ${limits.longestMs} ms` }} at a time;
        {{ (limits.leftMs / 1000).toFixed(1) }} s of {{ limits.mostMs / 1000 }} s are left in this session
      </p>
      <Button kind="primary" data-key="amount take" :disabled="!text.trim()" @click="take">Use it for each press</Button>
    </form>
  </Popover>
</template>

<style scoped>
.amount { margin-left: -12px; color: var(--ink-3); }
.amount.is-own { color: var(--blue); }
.form { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; width: 304px; padding: 6px 8px 8px; }
.choice { display: flex; justify-content: space-between; align-self: stretch; margin: 0 -4px; padding: 0 4px; line-height: 28px; border-radius: var(--radius-m); color: var(--ink-2); }
.choice:hover { background: var(--wash); color: var(--ink); }
.choice b { font: var(--regular) var(--text-figure)/28px var(--mono); color: var(--ink-3); }
.choice.is-on, .choice.is-on b { font-weight: var(--medium); color: var(--ink); }
.own { display: flex; align-items: center; align-self: stretch; gap: 8px; color: var(--ink-2); }
.own input { width: 64px; height: 26px; margin-left: auto; padding: 0 7px; border-radius: var(--radius-s); background: var(--wash); font: var(--regular) var(--text-figure)/26px var(--mono); text-align: right; color: var(--ink); }
.own input:focus { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); outline: none; }
.own.is-bad input { box-shadow: inset 0 0 0 1px var(--red); }
.own :deep(.words) { margin: 0 -8px 0 -4px; }
.form p { font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.form p.is-bad { color: var(--red); }
</style>
