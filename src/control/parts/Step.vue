<script setup lang="ts">
// One way of stepping in: a sign and a word, and below them its key. For some seconds the line below says what came of it; a
// step that cannot be done now is quiet, says there why in a word or two, and all of it in its tooltip.
//
// What reaches the animal for good (`reaches`: what its key does, as in 'gives water') is not done by Enter or the space bar
// on the button, which would do it again and again: they only say which key does it.
import { computed, onActivated, onBeforeUnmount, ref, watch } from 'vue'
import { shortly } from '../../console/failures.ts'
import { spaced } from '../../console/keys.ts'
import Icon from '../../ui/parts/Icon.vue'
import { vTip } from '../../ui/tip.ts'
import { useKeyboard } from '../keyboard.ts'
import { settle, takesPress, vSettles } from '../press.ts'
import type { Outcome } from '../steps.ts'
import { tellAt } from '../tellAt.ts'

const props = withDefaults(defineProps<{
  /** 'water', 'back', 'pause', 'black', 'mark', or 'action 0' for the first that the experiment offers: a press by its key and one by
   *  its button within half a second are the same */
  step: string
  label: string
  icon: string
  /** 'Ctrl+G', or a letter that works alone; '' for one without a key */
  keys?: string
  /** 'wide' has a line round it, 'primary' is the one black step */
  kind?: 'plain' | 'wide' | 'primary'
  /** None can be done now: the session starts, ends, or somebody is asked */
  off?: boolean
  /** Why this one cannot be done now, in words; '' if it can */
  why?: string
  outcome?: Outcome
  /** Stands below in the place of the key, such as what is still to come of it */
  says?: string
  /** Stands beside the key: how much one press does */
  size?: string
  tip?: string
  reaches?: string
}>(), { keys: '', kind: 'plain', why: '', outcome: undefined, says: '', size: '', tip: '', reaches: '' })
const emit = defineEmits<{ press: [] }>()

const button = ref<HTMLButtonElement | null>(null), keyboard = useKeyboard()
/** `why` as it is shown. The answer to a press takes a moment, that to water as long as the valve is open: the step does not turn grey for that */
const reason = ref(props.why), ANSWER_MS = 400
let late: ReturnType<typeof setTimeout> | undefined
watch(() => props.why, (why) => {
  clearTimeout(late)
  if (shortly(why) === 'waiting') late = setTimeout(() => { reason.value = why }, ANSWER_MS)
  else reason.value = why
})
onBeforeUnmount(() => clearTimeout(late))
const isOff = computed(() => props.off || reason.value !== '')
/** What stands below instead of the key */
const below = computed(() => props.outcome?.text || (reason.value && !props.off ? shortly(reason.value) : props.says))

// A page that is shown again can have changed in the same moment: then this is called for a step that is gone already, too
onActivated(() => { if (button.value) settle(button.value, 'step') })
function press({ detail, timeStamp }: MouseEvent): void {
  if (detail === 0 && props.reaches) return tellAt(button.value!, `${spaced(props.keys)} ${props.reaches}`, { side: 'top', lastsMs: 3000 })
  if (takesPress(button.value!, detail > 0, timeStamp) && keyboard.click(props.step, timeStamp)) emit('press')
}
</script>

<template>
  <button
    ref="button" v-tip="{ text: reason || tip, side: 'top' }" v-settles="{ weight: 'step', words: label }" type="button" class="step"
    :class="[`is-${kind}`, outcome && `is-${outcome.tone}`, { 'is-off': isOff, 'has-news': outcome, 'is-letter': keys.length === 1 }]" :aria-disabled="isOff || undefined" data-keeps-focus @click="press"
  >
    <Icon :name="icon" /><b>{{ label }}</b><small :class="{ 'is-keys': !below, 'clip is-said': below && below === says }">{{ below || spaced(keys) }}<i v-if="size && !below">{{ size }}</i></small>
  </button>
</template>

<style scoped>
.step {
  display: grid; grid-template: calc(var(--step-text) * 1.34) 15px / calc(var(--step-text) * 1.06) auto; align-content: center; justify-content: start; column-gap: 8px; row-gap: 1px;
  flex: none; height: var(--step); padding: 0 10px; border-radius: var(--radius-m); color: var(--ink); white-space: nowrap; transition: background-color var(--quick) var(--ease);
}
.step .icon { align-self: center; width: calc(var(--step-text) * 1.06); height: calc(var(--step-text) * 1.06); }
.step b { font-size: var(--step-text); line-height: calc(var(--step-text) * 1.34); font-weight: var(--medium); }
.step small { grid-column: 2; font-size: max(var(--text-label), calc(var(--step-text) * 0.7)); line-height: 15px; color: var(--ink-3); }
.step small.is-keys { font-family: var(--mono); font-size: max(var(--text-note), calc(var(--step-text) * 0.68)); }
.step small i { padding-left: 8px; color: var(--ink-2); }
/* A name can be of any length, and what stands beside the step has its place */
.step small.is-said { max-width: 112px; }
.step:hover { background: var(--wash); }
.step:active { background: var(--press); }
.step.is-wide { box-shadow: inset 0 0 0 1px var(--rule-firm); }
.step.is-primary { background: var(--primary); color: var(--primary-text); }
.step.is-primary:hover { background: var(--primary-hover); }
.step.is-primary small { color: color-mix(in srgb, var(--primary-text) 82%, transparent); }
.step.is-off, .step.is-off small.is-keys { color: var(--tick); background: none; }
.step.is-off small { color: var(--ink-3); }
.step.is-off.is-primary { background: var(--wash); }
.step.has-news:not(.is-primary) { background: var(--wash); }
.step.has-news small { font-weight: var(--medium); }
.step.is-good small { color: var(--green); }
.step.is-warned small { color: var(--yellow); }
.step.is-bad small { color: var(--red); }
/* Keys that do nothing now are faint: letters while the caret is in a field, all of them while another window has the keyboard */
:global([data-writing] .step.is-letter:not(.is-primary) small.is-keys), :global([data-deaf] .step:not(.is-primary) small.is-keys) { color: var(--tick); }
:global([data-writing] .step.is-letter.is-primary:not(.is-off) small.is-keys), :global([data-deaf] .step.is-primary:not(.is-off) small.is-keys) { color: color-mix(in srgb, var(--primary-text) 58%, transparent); }
</style>
