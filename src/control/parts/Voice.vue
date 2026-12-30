<script setup lang="ts">
// The first line of a page: how it stands in two or three large words, then the name of what the page is about, or why, and
// at its end what one can do. Below it the facts that this rests on. It stays at the same place in every state, and in view
// while a low window scrolls: an alarm and the end of a session are never out of sight.
//
//   <Voice v-bind="voice" label="How it stands">          voice: { tone, sign, text, why, asks }
//     <template #name><Headline :name="name" /></template>  only while there is no `why`
//     <template #more><button class="link">Seen, show it small</button></template>   behind the `why`
//     <template #act><PressButton ... /></template>
//     <template #facts><Fact ... /></template>
//   </Voice>
import { computed } from 'vue'
import Icon from '../../ui/parts/Icon.vue'
import { vWhole } from '../../ui/whole.ts'

export type Tone = 'plain' | 'good' | 'warned' | 'bad' | 'paused'

const props = withDefaults(defineProps<{
  tone?: Tone
  /** Its icon, if it is not the usual one of its tone; '' for none */
  sign?: string | null
  text: string
  why?: string
  /** It asks something: the answers are in `act` */
  asks?: boolean
  /** What the section is, for those who cannot see it */
  label: string
  /** The page has no other title */
  heading?: boolean
}>(), { tone: 'plain', sign: null, why: '' })
defineSlots<{ name?(): unknown, more?(): unknown, act?(): unknown, facts?(): unknown }>()

const SIGNS: Partial<Record<Tone, string>> = { bad: 'warning-octagon', warned: 'warning', good: 'check-circle' }
const icon = computed(() => props.sign ?? SIGNS[props.tone] ?? '')
/** Without a headline these words are what the page has as its name: then the keyboard comes here (Headline.vue) */
const isName = computed(() => props.heading || props.why !== '')
</script>

<template>
  <section class="voice" :class="[`is-${tone}`, { 'is-asking': asks, 'has-name': !why && $slots.name }]" :aria-label="label">
    <div class="voice__line">
      <component :is="heading ? 'h1' : 'p'" class="voice__state" :role="heading ? undefined : 'status'" :tabindex="isName ? -1 : undefined" :data-key="isName ? 'name' : undefined">
        <Icon v-if="icon" :name="icon" :size="26" /><span>{{ text }}</span>
      </component>
      <div v-if="why" class="voice__why"><p v-whole class="clamp">{{ why }}</p><slot name="more" /></div>
      <slot v-else name="name" />
      <div class="voice__act"><slot name="act" /></div>
    </div>
    <ul class="facts"><slot name="facts" /></ul>
  </section>
</template>

<style scoped>
.voice { position: sticky; top: 0; z-index: 4; flex: none; padding: 11px var(--edge) 7px; background: var(--page); }
.voice.is-bad { background: var(--red-wash); }
.voice.is-warned:not(.has-name) { background: var(--yellow-wash); }
.voice.is-paused { background: var(--press); box-shadow: inset 0 -2px var(--ink); }
.voice__line { display: flex; align-items: center; gap: 16px; height: calc(var(--voice) * 1.24); }
.voice__state { display: flex; align-items: center; gap: 9px; flex: none; font-size: var(--voice); line-height: 1.2; font-weight: var(--medium); letter-spacing: -0.022em; color: var(--ink); white-space: nowrap; }
.voice__state .icon { width: calc(var(--voice) * 0.86); height: calc(var(--voice) * 0.86); }
.voice__state:focus-visible { outline: none; }
.voice.is-good .voice__state .icon { color: var(--green); }
.voice.is-bad .voice__state { color: var(--red); }
.voice.is-warned .voice__state { color: var(--yellow); }
.voice__why { display: flex; align-items: center; gap: 12px; min-width: 0; max-width: 78ch; line-height: 18px; color: var(--ink-2); text-wrap: pretty; }
.voice.is-bad .voice__why { color: var(--red); }
/* What to do about it comes last in it, and is not to be cut off where several buttons leave little room */
.voice.is-bad .voice__why .clamp { line-height: 16px; -webkit-line-clamp: 3; }
.voice.is-warned .voice__why { color: var(--yellow); }
/* The question, while something is wrong: the wash stays */
.voice.is-asking .voice__state { color: var(--ink); }
.voice.is-asking .voice__why { color: var(--ink-2); }
.voice__act { display: flex; gap: 8px; flex: none; margin-left: auto; }
.voice__act :deep(.button) { height: 34px; padding: 0 14px; }
.voice__act :deep(.button.has-icon) { padding-left: 12px; }
.voice__act :deep(.button.has-keys) { padding-right: 10px; }
.voice__act :deep(.press__words) { max-width: 260px; }

/* What it rests on, in one line: a hairline between two, none before the first. The name gives way before a fact is lost, and
   a fact that is well before one that is not (Fact.vue) */
.facts { --between: 11px; display: flex; height: 20px; margin: 4px 0 0 calc(-1 * var(--between)); clip-path: inset(-2px 0 -2px var(--between)); color: var(--ink-3); white-space: nowrap; }
@media (max-width: 1000px) { .facts { --between: 8px; } }
/* On a wash the quiet words are a step darker, to stay as legible as on the page */
.voice:is(.is-bad, .is-paused, .is-warned:not(.has-name)) .facts { color: var(--ink-2); }
.voice:is(.is-bad, .is-warned, .is-paused) :deep(.fact)::before { background: color-mix(in srgb, var(--ink) 22%, transparent); }
/* Yellow words on the red wash: a little ink makes them as legible as elsewhere */
.voice.is-bad :deep(.fact.is-warned .fact__words), .voice.is-bad :deep(.fact.is-warned b) { color: color-mix(in srgb, var(--yellow) 92%, var(--ink)); }
</style>
