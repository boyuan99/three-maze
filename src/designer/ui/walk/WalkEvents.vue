<script setup lang="ts">
// The last events with their times, newest at the bottom, and the way out in the head.
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { clockText } from '../../walk/events.ts'
import Icon from '../../../ui/parts/Icon.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { vTip } from '../../../ui/tip.ts'
import LeaveButton from './LeaveButton.vue'
import { eventTip } from './figures.ts'
import { useWalk } from './useWalk.ts'

const { state, reading, setEvery, copyEvents } = useWalk()
const menu = computed((): MenuItem[] => [
  { label: 'What matters', on: !state.every, run: () => setEvery(false) },
  { label: 'Every step of the task', on: state.every, run: () => setEvery(true) },
  'rule', { label: 'Copy them all as a table', icon: 'copy', run: () => { void copyEvents() } },
])
const events = computed(() => reading.value?.events ?? [])
const list = ref<HTMLElement | null>(null)

// It begins at the newest line, also when the strip was folded, and follows it as long as nobody has
// scrolled back
const toEnd = () => { if (list.value) list.value.scrollTop = list.value.scrollHeight }
onMounted(toEnd)
watch(() => [events.value.at(-1)?.n, state.every], async () => {
  const el = list.value
  if (!el) return
  const follows = el.scrollHeight - el.scrollTop - el.clientHeight < 30
  await nextTick()
  if (follows) toEnd()
}, { flush: 'pre' })
</script>

<template>
  <section class="events" aria-label="Events">
    <header class="events__head">
      <h3>
        <MenuButton :items="menu" label="Events" words align="start" class="events__menu">
          Events<Icon name="caret-down" :size="10" />
        </MenuButton>
      </h3>
      <LeaveButton />
    </header>
    <ol ref="list" class="events__list scroll">
      <li
        v-for="event in events" :key="event.n" v-tip="{ text: eventTip(event), side: 'top' }" class="event" :class="`is-${event.tone}`"
      >
        <span class="event__time">{{ clockText(event.seconds) }}</span>
        <span class="event__text clip">{{ event.before }} <b v-if="event.name">{{ event.name }}</b> {{ event.after }}</span>
        <span v-if="event.state || event.detail" class="event__to clip">{{ event.state || event.detail }}</span>
      </li>
      <li v-if="!events.length" class="event">nothing yet</li>
    </ol>
  </section>
</template>

<style scoped>
.events { display: flex; flex-direction: column; min-width: 0; height: 100%; }
.events__head { display: flex; align-items: center; justify-content: space-between; flex: none; height: 18px; }
.events__head :deep(.events__menu) {
  height: 20px; min-width: 0; gap: 4px; margin-left: -6px; padding: 0 6px; font-size: var(--text-label); color: var(--ink-3);
}
.events__head :deep(.events__menu:hover) { color: var(--ink); }
.events__list { flex: 1; min-height: 0; margin-top: 4px; }
.event { display: flex; gap: 8px; height: 18px; font-size: var(--text-label); line-height: 18px; color: var(--ink-3); }
.event__time { flex: none; min-width: 42px; font: var(--regular) var(--text-note)/18px var(--mono); }
.event__text b { font-weight: var(--regular); color: var(--ink-2); }
/* What happened is written out as far as there is room; what it led to takes the rest */
.event__text { flex: none; max-width: calc(100% - 50px); }
.event__text:not(:last-child) { max-width: calc(100% - 108px); }
.event__to { flex: 1 1 0; text-align: right; }
.event:last-child .event__text, .event:last-child .event__text b { color: var(--ink); }
.event.is-good .event__text, .event.is-good .event__text b { color: var(--green); }
.event.is-bad .event__text, .event.is-bad .event__text b { color: var(--red); }
.event.is-warned .event__text, .event.is-warned .event__text b { color: var(--yellow); }
/* No room for them: what there is belongs to the figures (WalkStrip.vue) */
@media (max-width: 900px) { .events__list, .events__head h3 { display: none; } }
</style>
