<script setup lang="ts">
// One part of a condition (./condition.ts): a comparison, a condition with a name, or a group of parts with a line
// along its side that shows how far it reaches.
import { computed } from 'vue'
import type { Id, Operand } from '../../../../experiment/types.ts'
import type { Scope } from '../../../core/tree.ts'
import { comparisonsFor, JOINS, likelyRight, sourcesOf } from '../../../task/guards.ts'
import type { Part, PartPath } from '../../../task/guards.ts'
import { rangeOf } from '../../../task/parts.ts'
import type { Source, SourceKind } from '../../../task/parts.ts'
import { COMPARISON_WORDS } from '../../../task/words.ts'
import { useEdit } from '../../edit.ts'
import AddLine from '../../../../ui/parts/AddLine.vue'
import Icon from '../../../../ui/parts/Icon.vue'
import Picker from '../../../../ui/parts/Picker.vue'
import { vTip } from '../../../../ui/tip.ts'
import { useGoTo } from '../goto.ts'
import { useTask } from '../store.ts'
import type { Condition } from './condition.ts'
import OperandField from './OperandField.vue'
import RemoveCross from './RemoveCross.vue'

/** `path`: where it is in the whole condition. */
const props = defineProps<{ part: Part, path: PartPath, condition: Condition }>()
const store = useTask()
const edit = useEdit()
const { goToPick } = useGoTo()

/** Puts another part in its place, or takes it away. */
const put = (next: Part | null) =>
  edit.apply(next ? 'Change the condition' : 'Remove a condition', draft => props.condition.write(draft, props.path, next))

// ---- a comparison ----

const GROUPS = { var: 'Variables', param: 'Parameters', factor: 'Trial factors' }
const keyOf = ({ kind, id }: Source) => `${kind}:${id}`
/** What a comparison offers; what stands there now is offered, too, if it is gone or does not fit. */
const offers = computed(() => {
  const { part } = props, { value: file } = store.file
  if (part.kind !== 'compare') return null
  const sources = sourcesOf(file), own = keyOf(part.source)
  if (!sources.some(source => keyOf(source) === own)) sources.push(part.source)
  return {
    range: rangeOf(file, part.source),
    sources: sources.map(source => ({ value: keyOf(source), label: source.id, group: GROUPS[source.kind] })),
    comparisons: [...new Set([...comparisonsFor(file, part.source), part.op])]
      .map(op => ({ value: op, label: COMPARISON_WORDS[op].replace(/^is (?!not)/, '') })),
  }
})
function setSource(key: string): void {
  const [kind, id] = key.split(':') as [SourceKind, Id]
  const { part } = props, source = { kind, id }, { value: file } = store.file
  if (part.kind !== 'compare') return
  const op = comparisonsFor(file, source).includes(part.op) ? part.op : 'eq'
  put({ ...part, source, op, right: likelyRight(file, source, part.right) })
}
const writeRight = (draft: Scope, right: Operand) => props.condition.write(draft, props.path, { ...props.part, right } as Part)

// ---- a condition with a name ----

const HOLDS = [{ value: false, label: 'holds' }, { value: true, label: 'does not hold' }]
const namesFor = (id: Id) => [...new Set([...props.condition.names.value, id])].map(name => ({ value: name, label: name }))
</script>

<template>
  <div v-if="offers && part.kind === 'compare'" class="part">
    <Picker
      class="part__left" :value="keyOf(part.source)" :options="offers.sources" label="What is compared" mono align="left"
      @change="setSource"
    />
    <Picker
      class="part__is" :value="part.op" :options="offers.comparisons" label="Comparison" align="left"
      @change="op => put({ ...part, op } as Part)"
    />
    <OperandField
      class="part__right" :value="part.right" :write="writeRight" :label="`Compared with ${part.source.id}`"
      step="Change the condition" :type="offers.range.type" :values="offers.range.values" :wanted="part.source.id"
      :except="part.source"
    />
    <RemoveCross label="Remove this comparison" @click="put(null)" />
  </div>
  <div v-else-if="part.kind === 'name'" class="part">
    <Picker
      :value="part.id" :options="namesFor(part.id)" label="Condition" mono align="left"
      @change="id => put({ ...part, id } as Part)"
    />
    <Picker :value="part.not" :options="HOLDS" label="Holds or not" align="left" @change="not => put({ ...part, not } as Part)" />
    <button
      v-tip="'Show it'" type="button" class="part__show" :aria-label="`Show ${part.id}`"
      @click="goToPick({ kind: 'guard', id: part.id })"
    >
      <Icon name="arrow-right" :size="12" />
    </button>
    <RemoveCross :label="`Remove ${part.id}`" @click="put(null)" />
  </div>
  <div v-else class="group">
    <div class="part is-join">
      <Picker
        :value="part.join" :options="JOINS" label="How they are joined" align="left"
        @change="join => put({ ...part, join } as Part)"
      />
      <RemoveCross v-if="path.length" label="Remove this group" @click="put(null)" />
    </div>
    <div class="group__parts">
      <ConditionPart v-for="(inner, i) in part.parts" :key="i" :part="inner" :path="[...path, i]" :condition="condition" />
      <AddLine what="Condition" label="Add to this group" :items="condition.toAdd(path)" />
    </div>
  </div>
</template>

<style scoped>
.part {
  position: relative; display: flex; align-items: center; gap: 2px; min-height: var(--rule-row);
  border-bottom: 1px solid var(--rule);
}
.part > :deep(.picker:first-child) { margin-left: -5px; }
/* Three fields in a row of a narrow sheet: the room is for what they say */
.part :deep(.picker) { gap: 2px; }
.part > :deep(.part__left) { flex: 0 1 auto; max-width: 56%; }
.part > :deep(.part__is) { flex: none; color: var(--ink-3); }
.part > :deep(.part__is .picker__value) { font-size: var(--text-label); }
.part__right { flex: 1 1 60px; min-width: 58px; }
.part__show {
  display: grid; place-items: center; width: 22px; height: 22px; margin-left: auto; border-radius: var(--radius-s);
  color: var(--ink-3);
}
.part__show:hover { background: var(--wash); color: var(--blue); }
.part.is-join { border-bottom-color: transparent; }
.part.is-join :deep(.picker) { color: var(--ink-2); font-size: var(--text-label); }
.group__parts { padding-left: 11px; border-left: 1px solid var(--rule-firm); }
</style>
