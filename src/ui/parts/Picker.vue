<script setup lang="ts" generic="T extends string | number | boolean | null">
// Chooses one of a list: the value stands in the row like any other, a press opens the list. With
// many options it can be searched. The slots `option` and `value` draw more than a label (a swatch).
// `value` undefined: the selected things differ. The keys are those of every list (./listKeys.ts). The
// button and its list are two roots: see MenuButton.vue.
import { computed, nextTick, ref, useId } from 'vue'
import Icon from './Icon.vue'
import { createListKeys } from './listKeys.ts'
import Popover from './Popover.vue'
import { vWhole } from '../whole.ts'

export interface PickerOption<V> {
  value: V
  label: string
  /** Quiet words behind the label. */
  hint?: string
  /** A heading over the options from here on. */
  group?: string
  icon?: string
  disabled?: boolean
}

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  value: T | undefined
  options: ReadonlyArray<PickerOption<T>>
  label: string
  placeholder?: string
  mono?: boolean
  disabled?: boolean
  align?: 'left' | 'right'
}>(), { placeholder: 'mixed', align: 'right' })
const emit = defineEmits<{ change: [value: T] }>()

const id = useId()
const button = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const open = ref(false)
const query = ref('')
const active = ref(0)
const chosen = computed(() => props.options.find(option => option.value === props.value))
const searchable = computed(() => props.options.length > 9)
const found = computed(() => {
  const words = query.value.trim().toLowerCase()
  return words ? props.options.filter(o => `${o.label} ${o.hint ?? ''} ${o.group ?? ''}`.toLowerCase().includes(words)) : props.options
})

async function show(): Promise<void> {
  if (props.disabled) return
  query.value = ''
  active.value = Math.max(0, props.options.findIndex(option => option.value === props.value))
  open.value = true
  await nextTick()
  await nextTick()
  scroll()
}
const scroll = () => list.value?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' })

function choose(option: PickerOption<T> | undefined): void {
  if (!option || option.disabled) return
  open.value = false
  if (option.value !== props.value) emit('change', option.value)
}
const listKey = createListKeys()
function onKey(event: KeyboardEvent): void {
  const isTyping = event.target instanceof HTMLInputElement
  if (event.key === 'Enter' || (event.key === ' ' && !isTyping)) choose(found.value[active.value])
  else if (event.key === 'Tab') open.value = false
  else {
    const to = listKey(event, {
      count: found.value.length, active: active.value, isUsable: index => !found.value[index]!.disabled, labelOf: index => found.value[index]!.label,
    }, isTyping)
    if (to === null) return
    active.value = to
    void nextTick(scroll)
  }
  event.preventDefault()
  event.stopPropagation()
}
/** What says to those who cannot see the list which option is marked. */
const marked = computed(() => found.value.length ? `${id}-${active.value}` : undefined)
</script>

<template>
  <button
    ref="button" v-whole type="button" v-bind="$attrs" class="picker" :class="{ 'is-open': open, 'is-mono': mono, 'is-left': align === 'left' }" :aria-label="label" aria-haspopup="listbox"
    :aria-expanded="open" :disabled="disabled" @click="open ? open = false : show()" @keydown.down.prevent.stop="show"
  >
    <span class="picker__value" :class="{ 'is-none': !chosen }"><slot name="value" :option="chosen"><span class="clip">{{ chosen?.label ?? placeholder }}</span></slot></span>
    <Icon name="caret-down" :size="12" class="picker__caret" />
  </button>
  <Popover v-if="open" :anchor="button" align="end" wide @close="open = false">
    <div class="list" @keydown="onKey">
      <input
        v-if="searchable" v-model="query" data-first class="list__search" role="combobox" aria-expanded="true" :aria-controls="`${id}-list`" :aria-activedescendant="marked"
        :aria-label="`Search ${label}`" placeholder="Search" spellcheck="false" autocomplete="off" @input="active = 0"
      >
      <div
        :id="`${id}-list`" ref="list" class="list__options scroll" role="listbox" :aria-label="label" :aria-activedescendant="searchable ? undefined : marked" tabindex="-1"
        :data-first="searchable ? undefined : ''"
      >
        <template v-for="(option, index) in found" :key="String(option.value)">
          <div v-if="option.group && option.group !== found[index - 1]?.group" class="list__group">{{ option.group }}</div>
          <div
            :id="`${id}-${index}`" class="list__option" :class="{ 'is-active': index === active, 'is-chosen': option.value === value, 'is-disabled': option.disabled }" role="option"
            :aria-selected="option.value === value" :aria-disabled="option.disabled || undefined" @pointermove="active = index" @click="choose(option)"
          >
            <slot name="option" :option="option"><Icon v-if="option.icon" :name="option.icon" /><span class="list__label">{{ option.label }}</span></slot>
            <span v-if="option.hint" class="list__hint">{{ option.hint }}</span>
            <Icon v-if="option.value === value" name="check" :size="13" class="list__check" />
          </div>
        </template>
        <div v-if="!found.length" class="list__none">Nothing matches</div>
        <slot name="foot" :close="() => { open = false }" />
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.picker { display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; height: 23px; max-width: 100%; min-width: 0; padding: 0 5px; margin-right: 2px; border-radius: var(--radius-s); color: var(--ink); }
.picker.is-left { justify-content: flex-start; margin-right: 0; }
.picker:hover, .picker.is-open { background: var(--wash); }
.picker:disabled { color: var(--ink-3); background: none; }
.picker__value { display: inline-flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.is-mono .picker__value { font: var(--regular) var(--text-figure)/26px var(--mono); }
.picker__value.is-none { padding-right: 2px; font: italic var(--regular) var(--text-label)/26px var(--sans); color: var(--ink-3); } /* room for the slant of the last letter */
.picker__caret { color: var(--ink-3); }
.list { min-width: 176px; max-width: 360px; }
.list__search { width: 100%; height: 28px; padding: 0 8px; margin-bottom: 4px; border-bottom: 1px solid var(--rule); outline: none; }
.list__options { max-height: 340px; margin-right: -4px; padding-right: 4px; outline: none; }
.list__group { padding: 8px 8px 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.list__option { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 8px; border-radius: var(--radius-m); color: var(--ink-2); }
.list__option.is-active { background: var(--wash); color: var(--ink); }
.list__option.is-chosen { font-weight: var(--medium); color: var(--ink); }
.list__option.is-disabled { color: var(--tick); }
.list__label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list__hint { margin-left: auto; padding-left: 12px; font-size: var(--text-note); font-weight: var(--regular); color: var(--ink-3); white-space: nowrap; }
.list__check { color: var(--ink-3); }
.list__none { padding: 6px 8px; color: var(--ink-3); }
</style>
