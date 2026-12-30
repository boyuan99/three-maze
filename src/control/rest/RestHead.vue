<script setup lang="ts">
// The line of the page at rest: whether what is chosen can run, its name, and the one thing to do next; below it what one has to know before.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import { restFacts } from '../../console/voice.ts'
import type { Fact } from '../../console/voice.ts'
import { plural } from '../../console/words.ts'
import MenuButton from '../../ui/parts/MenuButton.vue'
import { useControl } from '../control.ts'
import ActButton from '../parts/ActButton.vue'
import OneFact from '../parts/Fact.vue'
import Headline from '../parts/Headline.vue'
import Middle from '../parts/Middle.vue'
import PressButton from '../parts/PressButton.vue'
import Voice from '../parts/Voice.vue'
import { isRightRate, isShort } from './cells.ts'
import { useDrop } from './drop.ts'
import { isOutdated } from './list.ts'
import { isOdd as isOddOnRig } from './onRig.ts'
import PairButton from './PairButton.vue'
import type { What } from './rest.ts'
import { useShelf } from './shelf.ts'

const control = useControl(), { voice, view, now, isConnected, screens, size, rest } = control, { chosen, what, entry, maze, described, rig, animal } = rest, { itemsFor, renew, walk, remove } = useShelf()

useDrop()

/** Of an experiment of v1, which has worlds and no maze. What is missing for it, such as a rig file or the name of the animal, the press on Run says */
const design = computed(() => entry.value?.design ?? null)
const canShow = computed(() => design.value ? !entry.value!.problem : !!maze.value?.config && !maze.value.problem), canRun = computed(() => (isConnected.value || !!design.value) && canShow.value && !chosen.value?.problem)
/** Why the experiment cannot be rehearsed, which says nothing of a session */
const whyNoRehearsal = computed(() => described.value?.description?.rehearsal.available === false ? described.value.description.rehearsal.reason ?? '' : '')
/** It can run, but not as one thinks: in a maze as it was before somebody has edited it, without water, with hardly any room for the data, with a weight that may be a slip, or on a
 *  screen that moves the maze wrongly */
const isOdd = computed(() => voice.value.tone === 'plain' && chosen.value?.kind === 'experiment' && !voice.value.asks && (view.waterShutAt !== null || (design.value ? isOddOnRig(rig.now.value, rest.rewards.value) || animal.typed.isNobody || animal.others.some(animal.isOdd)
  : isOutdated(maze.value) || isShort(described.value?.description) || !!(screens.chosen.value && !isRightRate(screens.chosen.value)))))
/** Nothing can be said of the rig, and nothing runs: what to do about it stands before everything else */
const trouble = computed(() => design.value && !chosen.value?.problem ? rest.look.value?.trouble ?? null : null)

const facts = computed((): Array<Fact & { opens?: boolean }> => {
  const { value: one } = chosen
  if (!one) return []
  const { problem, errors } = one, [first, ...others] = what.value ? restFacts(one, entry.value?.lastRun ?? null, entry.value?.lastRehearsal ?? null, now.value) : []
  const inMaze = errors ? [{ text: `${plural(errors, 'problem')} in its maze`, tone: 'warned', opens: true } as const] : []
  // The whole of a long reason is in its tooltip
  const long = (text: string) => text.length > 100 ? text : ''
  if (problem) return [{ text: problem, tone: 'bad', tip: long(problem) }, ...inMaze, ...others]
  if (trouble.value) return [{ text: trouble.value.why, tone: trouble.value.tone, opens: rest.problems.value.length > 0 }, ...others]
  // Beside something to look at, what it does gives way first, or the others would be cut in the middle of a word. Not every file says what it does
  const isCrowded = isOutdated(maze.value) || [...others, ...inMaze].some(({ tone }) => tone)
  return [...first?.text ? [{ ...first, ...isCrowded && { gives: 'wholly' } } as const] : [], ...others, ...inMaze]
})
const place = computed(() => screens.inWords())
/** Whoever presses it reads there which animal it will be. Where there is little room the name is worth more than the screen, which stands below */
const run = computed(() => {
  const { isNobody, values } = animal.typed, name = isNobody ? '' : values[animal.name.name]?.trim() ?? '', where = size.value.width < 1200 ? '' : place.value
  return { name, where, words: isNobody ? 'Try it' : 'Run' }
})

function look(): void {
  view.look = { ...design.value ? { entry: entry.value!.id, world: rest.worldOf(entry.value!.id) } : { maze: maze.value!.id }, from: 'outside' }
  void control.focus('name')
}
async function openExample(): Promise<void> {
  const { id, name } = chosen.value!
  if (!window.electron?.openScene) return void window.open(`#/scene/${id}`) // in a browser
  const { why } = await window.electron.openScene(id)
  control.tell(why || `${name} opens ${place.value}. Alt F4 closes it there.`)
}
</script>

<template>
  <!-- The reason stands in the line of facts, and the name stays, but for what comes before everything: the water of the last session, and a backend that is away -->
  <Voice :tone="isOdd ? 'warned' : voice.tone" :sign="voice.sign" :text="voice.text" label="How it stands">
    <template #name>
      <template v-if="chosen && !voice.why">
        <Headline :name="chosen.name" />
        <MenuButton v-if="what && what.kind !== 'example'" :items="itemsFor(what)" :label="`More about ${chosen.name}`" align="start" data-key="more" />
      </template>
    </template>
    <!-- An alarm can be answered also as long as nobody knows what is chosen -->
    <template v-if="chosen || voice.act" #act>
      <ActButton v-if="voice.act" />
      <PressButton v-else-if="chosen?.kind === 'example'" :label="`Open ${place}`" kind="line" icon="play-fill" data-key="open-example" @press="openExample" />
      <template v-else>
        <PressButton label="Look" icon="cube" :disabled="!canShow" tip="The maze from outside or from any place, as the experiment draws it" data-key="look" @press="look" />
        <PairButton v-if="chosen?.kind === 'maze'" />
        <template v-else-if="design">
          <PressButton v-if="design.content === null" label="Remove from the list" icon="trash" :disabled="design.isShipped" data-key="remove" @press="remove(what as Exclude<What, { kind: 'example' }>)" />
          <PressButton v-else-if="chosen!.problem" label="Edit in the designer" icon="arrow-square-out" data-key="mend" @press="control.openDesigner(design.path)" />
          <PressButton v-else label="Rehearse" icon="person-simple-walk" tip="The scene designer opens with it, and somebody walks through it: without ball and valve, and nothing counts as data" data-key="rehearse" @press="walk(design.path)" />
          <!-- It is the same button whatever stands on it: whoever has just typed the name presses it at once -->
          <PressButton label="Run" kind="primary" icon="play-fill" :keys="KEYS.run" weight="starts" :disabled="!canRun" data-key="run" @press="control.run()">
            <template v-if="run.name">Run <Middle :text="run.name" /> {{ run.where }}</template><template v-else>{{ run.words }} {{ run.where }}</template>
          </PressButton>
        </template>
        <template v-else>
          <PressButton
            label="Rehearse" icon="person-simple-walk" weight="starts" :disabled="!canRun || !!whyNoRehearsal" data-key="rehearse"
            :tip="whyNoRehearsal || 'The experiment without ball and valve: a walker or the arrow keys move the animal, and nothing counts as data'" @press="control.run(true)"
          />
          <PressButton :label="`Run ${place}`" kind="primary" icon="play-fill" :keys="KEYS.run" weight="starts" :disabled="!canRun" data-key="run" @press="control.run()" />
        </template>
      </template>
    </template>
    <template v-if="chosen || voice.why" #facts>
      <template v-if="voice.why"><OneFact v-if="chosen" kind="name"><Middle :text="chosen.name" /></OneFact><OneFact :text="voice.why" tone="bad" /></template>
      <template v-else>
        <OneFact v-for="one in facts" :key="one.text" v-bind="one" :data-key="one.opens ? 'fact problems' : undefined" @press="control.openList('problems')" />
        <template v-if="isOutdated(maze)">
          <OneFact text="its maze has changed since the import" tone="warned" />
          <OneFact kind="link"><template #whole><button type="button" class="link" data-key="renew" data-keeps-focus @click="renew(maze!.id)">Take the new version</button></template></OneFact>
        </template>
        <OneFact v-if="trouble" kind="link"><template #whole><button type="button" class="link" data-key="choose rig" data-keeps-focus @click="rig.choose()">Choose {{ rig.now.value ? 'another one' : 'the file' }}</button></template></OneFact>
      </template>
    </template>
  </Voice>
</template>

<style scoped>
/* Behind the reason why something cannot run stands what has room there, and no half words */
.voice.is-bad :deep(.facts) { flex-wrap: wrap; }
.voice.is-bad :deep(.fact) { flex: none; max-width: 100%; }
</style>
