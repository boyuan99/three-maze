<script setup lang="ts">
// How sessions get out of the world being edited and into it: every rule that switches worlds, in
// words, to change or remove, and whatever else in the task does it. A section of the world's sheet.
import { computed, watch } from 'vue'
import { placeKey } from '../../task/parts.ts'
import {
  countsMiss, foundPhrase, misnamedText, misnamedWorlds, nameWorlds, removeRule, replaceRule, statesMissed,
} from '../../task/rules.ts'
import type { FoundRule } from '../../task/rules.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import Section from '../../../ui/parts/Section.vue'
import { vTip } from '../../../ui/tip.ts'
import { useTaskActions } from './actions.ts'
import { useGoTo } from './goto.ts'
import Phrase from './Phrase.vue'
import { pickAt, useTask } from './store.ts'

const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { goToPick } = useGoTo()
const here = computed(() => ui.worldId.value)
const several = computed(() => Object.keys(ui.file.value.worlds).length > 1)

const groups = computed(() => {
  const all = store.rules.value
  const out = all.filter(({ rule }) => rule === null || rule.kind !== 'rule' || rule.from === here.value)
  const into = all.filter(({ rule }) => rule?.kind === 'rule' && rule.from !== here.value && rule.to === here.value)
  return [{ title: '', rules: out }, { title: out.length ? 'And into it' : 'Into it', rules: into }].filter(group => group.rules.length)
})
/** Rules to which something in the task is new: a trial that ends uncounted, a state in which they do nothing. */
const missing = computed(() => store.rules.value.filter(
  found => found.rule && (countsMiss(ui.file.value, found.rule) || statesMissed(ui.file.value, found).length)
))
const misnamed = computed(() => store.rules.value.length ? misnamedWorlds(ui.file.value) : [])
/** Whether anything is seen of a fade shows only when the task is rehearsed. */
const hasFades = computed(() => store.rules.value.some(({ rule }) => rule?.transition))
watch(hasFades, (now, _before, onCleanup) => { if (now) onCleanup(store.rehearse()) }, { immediate: true })
const unseen = ({ places: [at] }: FoundRule) => at && store.unseen.value.get(placeKey(at))

const show = ({ places: [at] }: FoundRule) => goToPick(pickAt(at!))
const change = (found: FoundRule | null) => actions.editRule(found, { from: here.value })
const remove = (found: FoundRule) => {
  edit.apply('Remove a rule for the worlds', (draft) => { removeRule(draft, found) }, { whole: true })
  ui.notify('Rule removed', { undo: true })
}
const renew = () => edit.apply(
  'Let the rules hold in the whole task', (draft) => { for (const found of missing.value) replaceRule(draft, found, found.rule!) },
  { whole: true }
)
const correctNames = () => edit.apply('Tell the worlds apart again', (draft) => { nameWorlds(draft) }, { whole: true })
</script>

<template>
  <Section title="Switching worlds">
    <p v-if="!groups.length && several" class="note">Nothing takes the animal out of {{ here }} or into it yet.</p>
    <p v-else-if="!groups.length" class="note">With a second world, a rule can take the animal there while a session runs:
      after some trials, through a door, by chance.</p>
    <template v-for="group in groups" :key="group.title">
      <p v-if="group.title" class="into">{{ group.title }}</p>
      <div v-for="(found, i) in group.rules" :key="i" class="rule">
        <button
          v-tip="found.rule ? 'Change this rule' : 'Show it in the task'" type="button" class="rule__words"
          @click="found.rule ? change(found) : show(found)"
        >
          <Phrase :words="foundPhrase(ui.file.value, found, here)" />
          <span v-if="unseen(found)" class="rule__unseen">{{ unseen(found) }}</span>
        </button>
        <span class="rule__actions">
          <IconButton icon="flow-arrow" label="Show it in the task" :size="22" :icon-size="13" @click="show(found)" />
          <IconButton v-if="found.rule" icon="x" label="Remove this rule" :size="22" :icon-size="12" @click="remove(found)" />
        </span>
      </div>
    </template>
    <p v-if="misnamed.length" class="warned">
      <Icon name="warning" :size="13" />
      <span>{{ misnamedText(misnamed) }} <button type="button" class="link" @click="correctNames">Correct it</button></span>
    </p>
    <p v-if="missing.length" class="warned">
      <Icon name="warning" :size="13" />
      <span>There is something in the task that {{ missing.length === 1 ? 'a rule does' : 'these rules do' }} not take into account.
        <button type="button" class="link" @click="renew">Let {{ missing.length === 1 ? 'it' : 'them' }}</button></span>
    </p>
    <div class="foot"><Button icon="plus" @click="change(null)">{{ several ? 'Add a rule' : 'Switch worlds' }}</Button></div>
  </Section>
</template>

<style scoped>
/* A name of 60 letters has no place to break */
.note, .into, .rule__words, .warned { overflow-wrap: anywhere; }
.note { padding: 6px 0 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.into { padding: 8px 0 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.rule { position: relative; border-bottom: 1px solid var(--rule); }
.rule__words { display: block; width: 100%; padding: 5px 0; line-height: 19px; color: var(--ink-2); }
.rule__words :deep(.phrase) { display: block; }
.rule__words :deep(.phrase)::first-letter { text-transform: uppercase; }
.rule__unseen { display: block; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.rule:hover { background: var(--wash); }
.rule__actions {
  position: absolute; right: 0; top: 3px; display: flex; opacity: 0; background: var(--wash); border-radius: var(--radius-s);
}
.rule:hover .rule__actions, .rule__actions:focus-within { opacity: 1; }
.warned {
  display: grid; grid-template-columns: auto 1fr; gap: 8px; margin-top: 8px; font-size: var(--text-label); line-height: 17px;
  color: var(--ink-2);
}
.warned .icon { margin-top: 2px; color: var(--yellow); }
.foot { margin: 4px 0 0 -9px; }
</style>
