<script setup lang="ts">
// Where a variable, a timer, a condition or an event is used, each place as a line that leads there.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { actionsAt, flowAt, isTransitionAt, usesOf } from '../../../task/parts.ts'
import type { PartKind, Use } from '../../../task/parts.ts'
import { actionPhrase, conditionWords, eventWords, guardWords, say, word } from '../../../task/words.ts'
import type { Phrase as Words } from '../../../task/words.ts'
import Section from '../../../../ui/parts/Section.vue'
import { vWhole } from '../../../../ui/whole.ts'
import { useGoTo } from '../goto.ts'
import Phrase from '../Phrase.vue'
import { pickAt, placeTitle, useTask } from '../store.ts'
import type { Pick } from '../store.ts'

const props = withDefaults(defineProps<{
  kind: PartKind
  id: Id
  title?: string
  none?: string
  /** Uses of this kind stand elsewhere on the sheet. */
  except?: Use['how']
}>(), { title: 'Used', none: 'Nothing uses it yet.', except: undefined })
const store = useTask()
const { goToPick } = useGoTo()

interface Line { where: string, words: Words, pick: Pick }
function lineOf({ where }: Use): Line {
  const { value: file } = store.file
  if (where.in === 'guard') {
    return { where: where.id, words: guardWords(file.task.guards![where.id]!), pick: { kind: 'guard', id: where.id } }
  }
  const { at } = where, flow = isTransitionAt(at) ? flowAt(file.task, at) : null
  const words = where.in === 'action' ? actionPhrase(file, actionsAt(file.task, at)[where.index]!)
    : where.in === 'condition' ? conditionWords(flow!) ?? [] : where.in === 'event' ? eventWords(flow!.at.event)
      : say('goes to', word(props.id, 'state'))
  return { where: placeTitle(file.task, at), words, pick: pickAt(at) }
}
/** By what they say: a place that uses it twice is one line. */
const lines = computed(() => {
  const list = new Map<string, Line>()
  for (const use of usesOf(store.file.value.task, props.kind, props.id)) {
    if (use.how === props.except) continue
    const line = lineOf(use), key = `${line.where} ${JSON.stringify(line.words)}`
    if (!list.has(key)) list.set(key, line)
  }
  return list
})
</script>

<template>
  <Section :title="title" :aside="lines.size > 1 ? `in ${lines.size} places` : ''">
    <ul>
      <li v-for="[key, line] in lines" :key="key">
        <button
          type="button" class="use" @click="goToPick(line.pick)" @pointerenter="store.hover.value = line.pick"
          @pointerleave="store.hover.value = null"
        >
          <span v-whole class="use__where clip">{{ line.where }}</span>
          <Phrase v-whole class="use__words clip" :words="line.words" />
        </button>
      </li>
      <li v-if="!lines.size" class="none">{{ none }}</li>
    </ul>
  </Section>
</template>

<style scoped>
.use {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: var(--rule-row); border-bottom: 1px solid var(--rule);
}
.use:hover { background: var(--wash); }
.use__where { flex: 0 1 auto; max-width: 62%; color: var(--blue); }
.use__words { flex: 1 1 0; text-align: right; font-size: var(--text-label); color: var(--ink-2); }
.none { line-height: 27px; color: var(--ink-3); }
</style>
