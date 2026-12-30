<script setup lang="ts">
// What the task does with a zone or a spawn point: which states wait for it and what happens then, and
// the first things one wants to happen there. A section of its data sheet.
import { computed } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { parseRef } from '../../core/refs.ts'
import { addAction, namesOf } from '../../task/edit.ts'
import { actionsAt, flowAt, isButtonAt, isTransitionAt, parseEvent, placeKey, switchOf, usesOf } from '../../task/parts.ts'
import type { Flow, ListAt } from '../../task/parts.ts'
import { rewardIn, runningStates } from '../../task/starters.ts'
import { flowTitle, flowWords, listed, say, word } from '../../task/words.ts'
import type { Phrase as Words } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import Button from '../../../ui/parts/Button.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import Icon from '../../../ui/parts/Icon.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import Section from '../../../ui/parts/Section.vue'
import { useTaskActions } from './actions.ts'
import { useGoTo } from './goto.ts'
import Phrase from './Phrase.vue'
import { pickAt, placeTitle, useTask } from './store.ts'
import { vTip } from '../../../ui/tip.ts'

/** A reference: 'zone:goalLeft', 'spawn:start'. */
const props = defineProps<{ target: string }>()
const ui = useDesigner()
const store = useTask()
const edit = useEdit()
const actions = useTaskActions()
const { goToPick } = useGoTo()
const kind = computed(() => props.target.startsWith('zone:') ? 'zone' : 'spawn')
const id = computed(() => parseRef(props.target).id)
const ABOUT = {
  zone: {
    aside: 'when the animal comes in', none: 'The task does not wait for it: nothing happens when the animal comes in.',
    add: 'Add a transition', to: 'When it is entered in', icon: 'flow-arrow',
  },
  spawn: {
    aside: '', none: 'The task never puts the animal here.',
    add: 'Teleport the animal here', to: 'When the task comes to', icon: 'navigation-arrow',
  },
}

interface Line { at: ListAt, where: string, words: Words }
/** By the place in the task: one that names a spawn point twice is one line. */
const lines = computed(() => {
  const list = new Map<string, Line>()
  const { task } = ui.file.value
  for (const { where } of task ? usesOf(task, kind.value, id.value) : []) {
    if (where.in === 'guard' || list.has(placeKey(where.at))) continue
    const { at } = where, flow = isTransitionAt(at) ? flowAt(task!, at) : null
    const switches = where.in === 'action' && switchOf(actionsAt(task!, at)[where.index]!) !== null
    list.set(placeKey(at), kind.value === 'zone' ? { at, where: flow!.at.state, words: thenWords(flow!) } : {
      at, where: flow ? flowTitle(flow) : isButtonAt(at) ? placeTitle(task!, at) : at.state,
      words: say(switches ? 'comes here from another world' : 'teleports the animal here'),
    })
  }
  return list
})
/** What the task does when the animal comes into the zone, or leaves it. */
function thenWords(flow: Flow): Words {
  const { condition, does } = flowWords(store.file.value, flow), { goto } = flow.transition
  const what = [...does.length ? [does] : [], ...goto === undefined ? [] : [say('go to', word(goto, 'state'))]]
  return [
    ...parseEvent(flow.at.event).kind === 'exit' ? say('on leaving it:') : [], ...condition ?? [],
    ...what.length ? listed(what) : say('nothing yet'),
  ]
}
const begins = computed(() => props.target === 'spawn:start' && ui.file.value.initialWorld === ui.worldId.value)

function reward(): void {
  const made: { state: Id | null } = { state: null }
  edit.apply(`Reward in ${id.value}`, (draft) => { made.state = rewardIn(draft, id.value)?.state ?? null })
  if (made.state === null) ui.notify('There is no state in which the animal runs: add the reward in the task', { tone: 'bad' })
}
/** A new transition, or a teleport, in one of the states: those in which the animal runs stand first. */
const adding = computed((): MenuItem[] => [
  { title: ABOUT[kind.value].to },
  ...[...new Set([...runningStates({ file: ui.file.value }), ...namesOf(ui.file.value, 'state')])].map((state): MenuItem => ({
    label: state,
    run() {
      if (kind.value === 'zone') {
        goToPick({ kind: 'transition', at: actions.addTransition(state, `enter:${id.value}`) })
        return
      }
      edit.apply('Teleport here', (draft) => { addAction(draft, { state, list: 'entry' }, { teleport: id.value }) })
      goToPick({ kind: 'state', id: state })
    },
  })),
])
</script>

<template>
  <Section title="In the task" :aside="lines.size ? ABOUT[kind].aside : ''">
    <p v-if="begins" class="note">Every session starts here.</p>
    <button
      v-for="[key, line] in lines" :key="key" v-tip="'Show it in the task'" type="button" class="use"
      @click="goToPick(pickAt(line.at))"
    >
      <span class="use__state clip">{{ line.where }}</span><Phrase class="use__words" :words="line.words" />
    </button>
    <p v-if="!lines.size && !begins" class="note">{{ ABOUT[kind].none }}</p>
    <div class="foot">
      <template v-if="kind === 'zone'">
        <Button icon="drop" @click="reward">Give a reward here</Button>
        <Button
          icon="globe-simple" @click="actions.editRule(null, { from: ui.worldId.value, zone: id })"
        >Switch the world here</Button>
      </template>
      <MenuButton v-if="store.task.value" :items="adding" words align="start" :label="ABOUT[kind].add" class="foot__more">
        <Icon :name="ABOUT[kind].icon" /><span>{{ ABOUT[kind].add }}</span>
      </MenuButton>
    </div>
  </Section>
</template>

<style scoped>
.note { padding: 6px 0 2px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.use {
  display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; padding: 5px 0; border-bottom: 1px solid var(--rule);
  text-align: left;
}
.use:hover { background: var(--wash); }
.use__state { font: var(--regular) var(--text-figure)/20px var(--mono); color: var(--blue); }
.use__words { font-size: var(--text-label); line-height: 17px; color: var(--ink-2); overflow-wrap: anywhere; }
.foot { display: grid; justify-items: start; margin: 4px 0 0 -9px; }
.foot :deep(.foot__more) { height: 28px; padding: 0 12px 0 9px; font-weight: var(--medium); color: var(--ink); }
</style>
