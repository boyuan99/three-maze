<script setup lang="ts">
// What happened, the newest first, as src/console/events.ts tells it. A long session has thousands of lines: at first those are on the page
// that one can see, and more of them as one goes down.
import { computed, nextTick, ref, watch } from 'vue'
import { inShort, linesOf } from '../../console/events.ts'
import { timeOf } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import { usePicking } from './picking.ts'
import { vWholeLines } from './wholeLines.ts'

const { session, view, now } = useControl(), { number, picked, toggle, point, along } = usePicking()
/** So many lines are on the page, and so many more each time that one comes near the last of them */
const FIRST = 100, NEAR = 400
const most = ref(FIRST), list = ref<HTMLElement | null>(null), isAll = computed(() => view.eventsAs === 'all')
const all = computed(() => linesOf(session.value!, session.value!.endedAt ?? now.value)), lines = computed(() => isAll.value ? all.value : inShort(all.value))
const shown = computed(() => lines.value.length > most.value ? lines.value.slice(0, most.value) : lines.value)
watch(isAll, () => {
  most.value = FIRST
  list.value?.scrollTo(0, 0)
})
function onScroll(): void {
  if (!list.value) return // told in the next picture, when the session can be over
  const { scrollTop, clientHeight, scrollHeight } = list.value
  if (scrollTop + clientHeight > scrollHeight - NEAR && most.value < lines.value.length) most.value += FIRST
}

const trialUnder = ({ target }: Event) => Number((target as Element).closest<HTMLElement>('[data-trial]')?.dataset.trial) || null
function press(event: MouseEvent): void {
  const trial = trialUnder(event)
  if (trial) toggle(trial)
}
async function onKey(event: KeyboardEvent): Promise<void> {
  // Older ones stand below
  if (!isAll.value || !along(event, -1)) return
  const at = lines.value.findIndex(({ trial }) => trial === picked.value)
  if (picked.value !== null) most.value = Math.max(most.value, at + FIRST)
  await nextTick()
  if (at >= 0) list.value?.children[at]?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <p v-if="session!.state === 'starting'" class="nothing">Nothing yet</p>
  <ol
    v-else ref="list" v-whole-lines class="events scroll" tabindex="0" aria-label="What happened, the newest first" data-key="events" @scroll.passive="onScroll" @keydown="onKey" @click="press"
    @pointermove="point(trialUnder($event))" @pointerleave="point(null)"
  >
    <li
      v-for="{ key, t, sign, text, more, tone, trial, byHand } in shown" :key="key" v-tip="trial === null ? null : 'Its path on the map'" class="event"
      :class="[tone && `is-${tone}`, { 'is-hand': byHand, 'is-trial': trial !== null, 'is-picked': trial !== null && trial === number }]" :data-trial="trial ?? undefined"
    >
      <span class="event__time">{{ timeOf(t) }}</span><span class="event__sign"><Icon :name="sign" :size="13" /></span><span class="event__text">{{ text }}</span><span class="event__more">{{ more }}</span>
    </li>
  </ol>
</template>

<style scoped>
.events { flex: 1; min-height: 0; margin-right: -14px; padding-right: 8px; scrollbar-gutter: stable; }
.events:focus-visible { outline-offset: -2px; }
.events.is-cut::after { content: ''; position: sticky; bottom: 0; display: block; height: 1px; margin-top: -1px; background: var(--rule-firm); }
.event { display: grid; grid-template-columns: 54px 16px minmax(0, 1fr) auto; column-gap: 6px; padding: 2px 0; border-bottom: 1px solid var(--rule); font-size: var(--text-label); line-height: 18px; }
@media (min-width: 1300px) { .event { font-size: var(--text-body); } }
.event.is-trial:hover .event__text { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--ink-4); }
.event__time { font: var(--regular) var(--text-note)/18px var(--mono); letter-spacing: -0.02em; color: var(--ink-3); }
.event__sign { display: grid; place-items: center; height: 18px; color: var(--ink-3); }
.event__text { overflow-wrap: anywhere; color: var(--ink-2); text-wrap: pretty; }
.event__more { padding-left: 6px; font-size: var(--text-label); color: var(--ink-3); white-space: nowrap; }
.event.is-good .event__sign { color: var(--green); }
.event.is-hand :is(.event__text, .event__sign) { color: var(--ink); }
.event.is-bad :is(.event__text, .event__sign, .event__more) { color: var(--red); }
.event.is-warned :is(.event__text, .event__sign, .event__more) { color: var(--yellow); }
.event.is-picked :is(.event__time, .event__sign, .event__text, .event__more) { color: var(--blue); }
</style>
