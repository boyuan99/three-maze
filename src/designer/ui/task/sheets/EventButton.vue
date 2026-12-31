<script setup lang="ts">
// What a transition waits for, as one reads it ('enters goalLeft', 'interval runs out', 'at once'); a
// press offers everything else it could wait for.
import { computed } from 'vue'
import type { Id } from '../../../../experiment/types.ts'
import { parseEvent } from '../../../task/parts.ts'
import { EVENT_ICONS, eventWords, textOf, zoneWords } from '../../../task/words.ts'
import Icon from '../../../../ui/parts/Icon.vue'
import MenuButton from '../../../../ui/parts/MenuButton.vue'
import { useTaskActions } from '../actions.ts'
import Phrase from '../Phrase.vue'
import { useTask } from '../store.ts'
import { vTip } from '../../../../ui/tip.ts'

/** `state`: the one whose transition it is. */
const props = defineProps<{ state: Id, event: string }>()
const emit = defineEmits<{ change: [event: string] }>()
const store = useTask()
const actions = useTaskActions()
/** `most`: so many letters of the worlds' names there is room for. */
const words = (most: number) =>
  [...eventWords(props.event), ...zoneWords(store.file.value, props.event, store.worldsOf(props.state), most)]
const items = computed(() => actions.eventMenu(props.state, event => emit('change', event), props.event))
</script>

<template>
  <div class="event">
    <MenuButton :items="items" words align="start" label="What it waits for" class="event__button">
      <Icon :name="EVENT_ICONS[parseEvent(event).kind]" :size="15" />
      <Phrase v-tip="textOf(words(Infinity))" class="clip" :words="words(16)" />
      <Icon name="caret-down" :size="11" />
    </MenuButton>
  </div>
</template>

<style scoped>
.event { display: flex; align-items: center; min-width: 0; min-height: 30px; border-bottom: 1px solid var(--rule); }
.event :deep(.event__button) {
  flex: 0 1 auto; min-width: 0; height: 25px; margin-left: -7px; padding: 0 7px; gap: 8px; color: var(--ink);
  font-weight: var(--medium);
}
.event .icon { color: var(--ink-3); }
</style>
