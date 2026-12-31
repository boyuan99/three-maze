<script setup lang="ts">
// The line that asks which animal the next session is with (animal.ts), at the place where the steps stand while it runs. As long as there is no
// name the animals that ran last stand beside the field, and a press takes one; then come the other fields. Enter goes on to what is still open, and
// takes what is typed as it stands: a name that nobody has had here is that of a new animal, and says so. For a maze that no experiment runs in, and
// for an example, nobody is asked: the line says that, and keeps its height, so that nothing below it moves with the choice in the list.
import { computed, nextTick, watch } from 'vue'
import { dayWords, when } from '../../console/words.ts'
import type { KnownAnimal } from '../../electron.d.ts'
import IconButton from '../../ui/parts/IconButton.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import RuledLine from '../parts/RuledLine.vue'
import AskField from './AskField.vue'
import type { Field } from './subjectFields.ts'
import { textOf } from './subjectFields.ts'

const { rest: { animal, what, entry }, now, size, focus } = useControl(), { name, others, typed, known, its, isNaming } = animal
/** Each has about so much room, beside the title, the field and the way out, px */
const ONE = 132, REST = 470

const isFor = computed(() => what.value?.kind === 'experiment')
const text = (field: Field) => typed.values[field.name] ?? ''
const isAsked = computed(() => !typed.isNobody && (isNaming.value || !text(name).trim()))
const found = computed(() => {
  const letters = text(name).trim().toLowerCase()
  return known.value.filter(({ subject }) => subject.id.toLowerCase().includes(letters)).slice(0, Math.max(3, Math.floor((size.value.width - REST) / ONE)))
})
/** What does not change, for the tooltip of a name: 'female, 2026-08-31' */
const saidOf = ({ subject }: KnownAnimal) => others.filter(({ holds }) => holds === 'once').map(field => textOf(subject[field.name])).filter(Boolean).join(', ')
/** The last answer to a field; `on`: with the day of it */
function lastOf(field: Field, on = ''): string {
  const last = animal.lastOf(field)
  return !last ? '' : on ? `${last}${on}${its.value ? dayWords(its.value.ranAt, now.value) : ''}` : `last time: ${last}`
}
// What was typed yesterday is no answer for today
watch(() => new Date(now.value).toDateString(), animal.look)

function onType(event: Event): void {
  isNaming.value = true
  animal.type(name, (event.target as HTMLInputElement).value)
}
function endName(): void {
  isNaming.value = false
  animal.leave(name)
}
/** To what is asked for on each day, or of a new animal, and is not said yet; else nowhere, so that no key writes into a field by mistake */
async function goOn(): Promise<void> {
  await nextTick()
  const open = others.find(field => !text(field).trim() && (field.holds === 'daily' || (field.holds === 'once' && !its.value)))
  if (open) void focus(`animal ${open.name}`)
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing || !text(name).trim()) return
  event.preventDefault() // as in AskField.vue
  endName()
  if (!animal.whyNot(name)) void goOn()
}
function choose(one: KnownAnimal): void {
  isNaming.value = false
  animal.choose(one)
  void goOn()
}
function another(): void {
  animal.clear()
  void focus(`animal ${name.name}`)
}
/** From the field to the names beside it, and along them */
function along(event: KeyboardEvent): void {
  const { key, target } = event, all = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('input, .one')], by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[key]
  const isInText = target instanceof HTMLInputElement && (key === 'ArrowLeft' || (key === 'ArrowRight' && target.selectionStart !== target.value.length))
  if (!by || isInText || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  event.stopPropagation()
  all[Math.max(0, Math.min(all.indexOf(target as HTMLElement) + by, all.length - 1))]?.focus()
}
</script>

<template>
  <RuledLine kind="animal" :label="name.label" :title="name.label">
    <span v-if="!isFor" class="quiet other">{{ what?.kind === 'maze' ? 'Asked for before an experiment runs in this maze' : '\u2013' }}</span>
    <div class="form" :class="{ 'is-away': !isFor }" :inert="!isFor">
      <template v-if="typed.isNobody">
        <span class="is-warned">Without an animal</span><span class="quiet clip">{{ entry?.design ? 'The record will say that nobody has said which one it was' : 'To try something out: no animal is recorded' }}</span><span class="push" />
        <button type="button" class="link" data-key="animal some" @click="another">Say which animal it is</button>
      </template>
      <!-- One field, whatever stands beside it: it keeps the keyboard while the names go and the others come -->
      <div v-else class="who" @keydown="isAsked && along($event)">
        <label class="name" :class="{ 'is-bad': !isNaming && animal.whyNot(name) && text(name) }" :data-key="`animal ${name.name}`">
          <input
            class="name__field" :value="text(name)" :aria-label="name.label" :title="name.hint" placeholder="Name" spellcheck="false" autocomplete="off" @input="onType" @blur="endName" @keydown.enter="onEnter"
          >
          <IconButton v-if="text(name)" icon="x" label="Another animal" :size="22" :icon-size="12" data-key="animal other" @click="another" />
          <span v-if="!isNaming && text(name).trim() && animal.whyNot(name)" class="name__why" role="alert">{{ animal.whyNot(name) }}</span>
        </label>
        <template v-if="isAsked">
          <button v-for="one in found" :key="one.subject.id" v-tip="saidOf(one)" type="button" class="one" :data-key="`animal is ${one.subject.id}`" tabindex="-1" @mousedown.prevent @click="choose(one)">
            <b class="clip">{{ one.subject.id }}</b><small>{{ when(one.ranAt, now) }}</small>
          </button>
          <span v-if="text(name).trim() && !found.length" class="quiet">Nobody of this name has run here yet</span>
        </template>
        <template v-else>
          <small v-if="its" class="quiet">ran {{ when(its.ranAt, now) }}</small><small v-else class="is-warned">new here</small>
          <AskField
            v-for="field in others" :key="field.name" :field="field" :text="text(field)" :why="animal.whyNot(field)" :is-odd="animal.isOdd(field)" :aside="field.kind === 'number' ? lastOf(field, ' on ') : ''"
            :before="lastOf(field)" :data-key="`animal ${field.name}`"
            @type="animal.type(field, $event)" @leave="animal.leave(field)" @enter="goOn"
          />
        </template>
      </div>
      <button v-if="isAsked && !text(name)" type="button" class="link" data-key="animal none" @click="animal.goWithout()">Without an animal</button>
    </div>
  </RuledLine>
</template>

<style scoped>
.who { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; flex: 1; min-width: 0; padding: 8px 0; }
.quiet { color: var(--ink-3); }
.form { display: contents; }
.form.is-away { visibility: hidden; }
.other { position: absolute; left: 78px; }
.who small { font-size: var(--text-label); white-space: nowrap; }
.name { position: relative; display: flex; align-items: center; flex: none; width: 170px; height: 27px; border-radius: var(--radius-s); background: var(--wash); }
.name:hover { background: var(--press); }
.name:focus-within { background: var(--plate); box-shadow: inset 0 0 0 1px var(--blue); }
.name.is-bad { box-shadow: inset 0 0 0 1px var(--red); }
.name__field { flex: 1; width: 0; height: 27px; padding: 0 8px; font-weight: var(--medium); color: var(--ink); text-overflow: ellipsis; }
.name__field:focus-visible { outline: none; }
.name__field::placeholder { font-weight: var(--regular); color: var(--ink-3); }
.name__why { position: absolute; z-index: 5; left: 0; top: calc(100% + 4px); width: max-content; max-width: 320px; padding: 4px 8px; border-radius: var(--radius-s); font-size: var(--text-label); line-height: 16px; background: var(--red-wash); color: var(--red); }
.one { display: inline-flex; align-items: baseline; gap: 6px; max-width: 200px; height: 27px; margin: 0 -8px; padding: 0 8px; line-height: 27px; border-radius: var(--radius-s); color: var(--ink-3); }
.one b { font-weight: var(--medium); color: var(--ink); }
.one:hover, .one:focus-visible { background: var(--wash); }
</style>
