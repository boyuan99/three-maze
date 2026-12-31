<script setup lang="ts">
// A line of the list of the sessions: when it was, of what, what came of it, what somebody has written of it, and the way to its data file. The note and
// the name of the animal are typed in their places. What a key or a press does says the list.
import { computed } from 'vue'
import type { SessionRecord } from '../../console/records.ts'
import { fileOf, minutes, whenExactly } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import MenuButton from '../../ui/parts/MenuButton.vue'
import TextInput from '../../ui/parts/TextInput.vue'
import { vWhole } from '../../ui/whole.ts'
import Middle from '../parts/Middle.vue'
import { isPython, markOf, otherMazeOf, waterIn } from './list.ts'
import { LONGEST_NOTE } from './sessions.ts'
import type { What } from './sessions.ts'

const props = defineProps<{
  one: SessionRecord
  /** Its experiment, as the list of these calls it */
  name: string
  /** Some moment of today: the dates change with the day only */
  today: number
  /** Its results are open */
  isOpen: boolean
  isChosen: boolean
  /** Somebody is asked whether it is to be deleted */
  isAsked: boolean
  /** There is a column for the animals, and one for the notes */
  hasAnimals: boolean
  hasNotes: boolean
  /** What is being typed in it */
  typing: What | null
  /** Why a name of an animal cannot be taken, or null */
  check(name: string): string | null
  items: readonly MenuItem[]
}>()
/** `type`: the finished text of a field, `typed`: that field is left. Both also when the field goes while somebody types */
const emit = defineEmits<{ tick: [event: MouseEvent], show: [], type: [what: What, text: string], typed: [what: What] }>()
const mark = computed(() => markOf(props.one)), dataFile = computed(() => fileOf(props.one.dataFile))
/** What stood there before somebody has corrected it */
const before = computed(() => props.one.animalAtStart === undefined ? '' : props.one.animalAtStart === null ? 'said later' : `was ${props.one.animalAtStart}`)
</script>

<template>
  <div class="row is-session" :class="{ 'is-chosen': isOpen, 'is-ticked': isChosen, 'is-asked': isAsked, 'is-typing': typing }" role="option" :aria-selected="isChosen" :aria-current="isOpen || undefined" :data-key="`session ${one.sessionId}`">
    <span class="tick" :data-key="`tick ${one.sessionId}`" @click.stop="emit('tick', $event)"><i class="tick__box"><Icon v-if="isChosen" name="check" :size="11" /></i></span>
    <span class="row__figure">{{ whenExactly(one.startedAt, today) }}</span>
    <span class="row__name">
      <Middle :text="name" /><i v-if="isPython(one)" class="quiet is-whole">Python</i><i v-if="otherMazeOf(one)" v-whole class="clip quiet">in {{ otherMazeOf(one) }}</i><i v-if="one.isRehearsal" class="is-warned is-whole">rehearsal</i>
      <i v-if="mark" v-whole class="clip" :class="`is-${mark.tone}`">{{ mark.text }}</i>
    </span>
    <TextInput v-if="typing === 'animal'" class="row__animal" :value="one.animal ?? ''" label="The name of the animal" @click.stop :placeholder="one.animalAtStart ?? 'Name'" :check="check" autofocus @change="emit('type', 'animal', $event)" @done="emit('typed', 'animal')" />
    <span v-else-if="hasAnimals" v-whole class="animal"><span class="clip">{{ one.animal }}</span>{{ ' ' }}<i v-if="before" class="clip quiet">{{ before }}</i></span>
    <TextInput
      v-if="typing === 'note'" class="row__note" :class="{ 'is-behind': hasAnimals }" :value="one.note ?? ''" label="Note" @click.stop placeholder="Note: Enter keeps it, Escape leaves it as it was" :longest="LONGEST_NOTE" autofocus @change="emit('type', 'note', $event)" @done="emit('typed', 'note')"
    />
    <template v-else>
      <span v-if="typing !== 'animal'" class="row__figure is-right">{{ minutes(one.endedAt - one.startedAt) }}</span><span class="row__figure is-right">{{ one.trials ?? '\u2013' }}</span>
      <span class="row__figure is-right">{{ one.rewards ?? '\u2013' }}</span><span class="row__figure is-right by-hand">{{ one.manualRewards || '' }}</span><span class="row__figure is-right">{{ waterIn(one) }}</span>
      <span v-if="hasNotes" v-whole class="clip note">{{ one.note }}</span>
      <span class="row__file file"><Middle :text="dataFile && `${one.isRehearsal ? 'rehearsals\\' : ''}${dataFile}`" /></span>
    </template>
    <span class="tools" @click.stop>
      <IconButton v-if="dataFile" icon="folder-open" :label="`Show ${dataFile} in its folder`" :size="24" :icon-size="15" tabindex="-1" data-key="show-data" @click="emit('show')" />
      <MenuButton :items="items" label="What can be done with it" tabindex="-1" :data-key="`more ${one.sessionId}`" data-keeps-focus />
    </span>
  </div>
</template>

<style scoped>
.row__name .is-whole { flex: none; }
/* The end of a name, by which it is told from others, stays whole. What went wrong gives way first, and has a tooltip */
.row__name :deep(.middle) { min-width: 104px; }
.row__name > :deep(.clip:first-child) { flex: none; }
.animal { display: flex; gap: 6px; min-width: 0; }
.animal i { flex-shrink: 1e4; }
.is-asked .is-warned { color: inherit; }
.note { color: var(--ink-3); }
.row.is-chosen .note { color: var(--blue); }
.tools { display: flex; justify-content: flex-end; }
.tools :deep(.menu-button) { min-width: 24px; height: 24px; color: var(--ink-3); }
.tools :deep(.menu-button:hover) { color: var(--ink); }
/* In the margin of the page, all of it: nothing moves when it comes */
.tick { position: absolute; left: 0; top: 0; display: grid; place-items: center; width: var(--edge); height: 30px; opacity: 0; }
.tick__box { display: grid; place-items: center; width: 15px; height: 15px; border-radius: var(--radius-s); box-shadow: inset 0 0 0 1px var(--tick); background: var(--page); color: var(--primary-text); }
.row:is(:hover, :focus-visible, .is-ticked) .tick { opacity: 1; }
.is-ticked .tick__box { box-shadow: none; background: var(--blue); }
/* The field of the animal reaches over the time, that of the note over all figures and the file */
.row__animal { grid-column: span 2; }
.row__note { grid-column: 3 / -2; }
.row__note.is-behind { grid-column: 4 / -2; }
</style>
