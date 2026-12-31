<script setup lang="ts">
// One of the cells (Cells.vue): what it is, its value, and a line of more. Without a value a dash stands there: no figure is made up.
//
//   <Cell label="Trials" :value="status.trials" more="trial 106 for 9 s" data-key="cell trials" />
import { computed } from 'vue'
import Icon from '../../ui/parts/Icon.vue'
import { vWhole } from '../../ui/whole.ts'

const props = withDefaults(defineProps<{
  label: string
  /** The slot `value` holds more than text */
  value?: string | number | null
  more?: string
  /** What else there is to say of it, across from the label */
  aside?: string
  isAsideWarned?: boolean
  /** 'good' and 'now' while a start opens it, 'waits': its turn has not come */
  tone?: '' | 'good' | 'warned' | 'bad' | 'now' | 'waits'
  /** Before the label; that of the tone, if none is given */
  sign?: string | null
  /** Its figure changes every second: it keeps its width */
  clock?: boolean
  /** How far something is whose length is known, 0 to 1: along the rule over the cell */
  share?: number | null
}>(), { value: null, more: '', aside: '', tone: '', sign: null, share: null })
defineSlots<{ value?(): unknown, default?(): unknown }>()

const NONE = '\u2013'
const SIGNS: Record<string, string> = { good: 'check-circle', warned: 'warning', bad: 'warning-octagon' }
const icon = computed(() => props.sign ?? SIGNS[props.tone] ?? '')
</script>

<template>
  <div class="cell" :class="[tone && `is-${tone}`, { 'is-clock': clock }]">
    <div class="cell__head">
      <h2 class="cell__label"><Icon v-if="icon" :name="icon" :size="15" />{{ label }}</h2>
      <p v-if="aside" v-whole class="cell__aside" :class="{ 'is-warned': isAsideWarned }">{{ aside }}</p>
    </div>
    <p class="cell__value" :class="{ 'is-none': value === null && !$slots.value }"><slot name="value"><span v-whole class="cell__text">{{ value ?? NONE }}</span></slot></p>
    <p v-whole class="cell__more"><slot>{{ more }}</slot></p>
    <i v-if="share !== null" class="cell__share" :style="{ transform: `scaleX(${share})` }" />
  </div>
</template>

<style scoped>
.cell { position: relative; display: flex; flex-direction: column; min-width: 0; padding: 7px 0 6px; border-top: 1px solid var(--rule-firm); }
.cell__label { display: flex; align-items: center; gap: 6px; font-size: var(--text-lead); line-height: 20px; color: var(--ink-2); white-space: nowrap; }
.cell__head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.cell__aside { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: var(--text-body); line-height: 20px; color: var(--ink-2); white-space: nowrap; }
.cell__aside.is-warned { color: var(--yellow); }
.cell__value { margin: 1px 0 0 -0.035em; font-size: var(--far); font-weight: var(--medium); line-height: 0.98; letter-spacing: -0.045em; font-variant-numeric: proportional-nums; color: var(--ink); white-space: nowrap; }
.cell.is-clock .cell__value { font-variant-numeric: tabular-nums; }
.cell__value.is-none { color: var(--ink-3); font-weight: var(--regular); }
.cell__more { overflow-wrap: anywhere; font-size: var(--text-body); line-height: 18px; color: var(--ink-3); text-wrap: pretty; }
.cell__more :deep(b) { font-weight: var(--medium); color: var(--ink-2); }
.cell__more :deep(b.is-warned) { color: var(--yellow); }
.cell__more :deep(.link) { display: inline; }
.cell.is-warned :is(.cell__label, .cell__value, .cell__more) { color: var(--yellow); }
.cell.is-bad { border-color: var(--red); }
.cell.is-bad :is(.cell__label, .cell__value, .cell__more) { color: var(--red); }
.cell.is-good .cell__label .icon { color: var(--green); }
.cell.is-waits .cell__value { color: var(--ink-3); font-weight: var(--regular); }
.cell__share { position: absolute; left: 0; right: 0; top: -1px; height: 2px; background: var(--ink); transform-origin: left; will-change: transform; transition: transform 100ms linear; }
</style>
