<script setup lang="ts">
// About the place the caret is at: which thing it is in, what the key means (the words of the format's
// schema), what it may hold and what holds without it, and which other keys the thing can have. Under
// it the problems of the file, and what has changed since the last save.
import { computed } from 'vue'
import { pointer, pointerKeys, valueAt } from '../../../experiment/diagnostics.ts'
import { describe } from '../../app/describe.ts'
import { parseRef, pointerOf, refAtPointer } from '../../core/refs.ts'
import { findNode, scopeOf } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import { useEdit } from '../edit.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import MarkTag from '../../../ui/parts/MarkTag.vue'
import Row from '../../../ui/parts/Row.vue'
import Section from '../../../ui/parts/Section.vue'
import { vWhole } from '../../../ui/whole.ts'
import { vTip } from '../../../ui/tip.ts'
import { gathered } from './changes.ts'
import type { Difference } from './changes.ts'
import { addableAt, meaningOf, putValue } from './meaning.ts'
import type { Addable } from './meaning.ts'
import { SINCE } from '../../app/savedVersion.ts'
import { useFileSession } from './session.ts'
import type { TextMark } from './session.ts'

const ui = useDesigner()
const edit = useEdit()
const session = useFileSession()
const { place, broken, foreign, marks, changes, since, reference } = session

/** The thing the caret is in, its world (null for a state) and its place in the file. */
const thing = computed(() => {
  const { world, ref: target } = refAtPointer(ui.file.value, place.value ?? '')
  if (!target) return null
  const scope = scopeOf(ui.file.value, world ?? undefined), described = describe(scope, target)
  return described && { ...described, target, world, pointer: pointerOf(scope, target) }
})
/** 'Wall in stem': what it is and where it belongs. */
const kind = computed(() => {
  if (!thing.value) return place.value?.startsWith('/task') ? 'Task' : 'Experiment'
  const { kind: called, target, world } = thing.value, { kind: sort, id } = parseRef(target), { worlds } = ui.file.value
  const group = sort === 'object' ? findNode(worlds[world!]!, id)?.ancestors.at(-1)?.id : undefined
  const isIn = world !== null && sort !== 'world' && Object.keys(worlds).length > 1
  return [called, group ? `in ${group}` : '', isIn ? `${group ? 'of' : 'in'} ${world}` : ''].filter(Boolean).join(' ')
})
/** A vector is one value: its parts have no meaning of their own. */
const value = computed(() => {
  const at = place.value
  if (at === null) return null
  const holder = at.slice(0, at.lastIndexOf('/')), list = valueAt(ui.file.value, holder)
  return Array.isArray(list) && list.every(v => typeof v === 'number') ? holder : at
})
/** The caret is in a thing as a whole, not in one of its values. */
const isThing = computed(() => value.value !== null && value.value === thing.value?.pointer)
const meaning = computed(() => value.value === null ? null : meaningOf(ui.file.value, value.value))
/** What stands there now, if a line can say it. */
const now = computed(() => {
  const found = value.value === null ? undefined : valueAt(ui.file.value, value.value)
  const isShort = Array.isArray(found) ? found.every(v => typeof v !== 'object') : found !== undefined && typeof found !== 'object'
  return isShort ? JSON.stringify(found).replaceAll(',', ', ') : ''
})
/** The name on the sheet: the thing's, or the file's. */
const name = computed(() => thing.value?.name ?? ui.status.name.replace(/(\.experiment)?\.json$/i, ''))
const addable = computed(() => value.value === null ? null : addableAt(ui.file.value, value.value))
const ownerName = computed(() => {
  const keys = pointerKeys(addable.value?.owner ?? '')
  return keys.length ? meaningOf(ui.file.value, addable.value!.owner)?.place ?? keys.at(-1)! : 'The file'
})

function setValue(at: string, next: unknown, label: string): void {
  edit.apply(label, ({ file }) => { putValue(file, at, next) }, { whole: true })
}
function add(key: Addable): void {
  const at = `${addable.value!.owner}${pointer(key.key)}`
  setValue(at, key.value, `Add ${key.key}`)
  session.goTo(at, { focus: true })
}

const problems = computed(() => marks.value.slice(0, 40))
const go = (mark: TextMark) => session.goToOffset(mark.from, { focus: true })

const listed = computed(() => gathered(changes.value))
/** '12 objects', 'stemLeft': what has changed; and beside it what about it. */
const who = ({ count, sort, name: own }: (typeof listed.value)[number]) => count > 1 ? `${count} ${sort || 'value'}s` : own
function what({ kind: how, what: part, to, world }: Difference): string {
  const where = world !== null && Object.keys(ui.file.value.worlds).length > 1 ? `in ${world}` : ''
  return [...how === 'changed' ? [part] : [how, to], where].filter(Boolean).join(' ')
}
const jump = (change: Difference) => { if (change.pointer !== null) session.goTo(change.pointer, { focus: true }) }
</script>

<template>
  <div class="sheet">
    <template v-if="!broken">
      <p v-whole class="sheet__kind clip">{{ kind }}</p>
      <h2 class="sheet__name">{{ name }}</h2>
      <Section v-if="meaning && value && !isThing" :title="meaning.title" class="sheet__meaning">
        <template v-if="now" #aside><span v-whole class="sheet__now clip mono">{{ now }}</span></template>
        <p class="sheet__words">{{ meaning.description || meaning.place }}</p>
        <Row v-if="reference" label="Refers to" class="sheet__line">
          <span class="sheet__reference clip">
            {{ reference.kind }}
            <button v-tip="{ text: 'Go to it', keys: 'F12' }" type="button" class="link mono" @click="session.follow()">
              {{ reference.name }}
            </button>
          </span>
        </Row>
        <Row v-if="meaning.choices.length" label="One of" class="sheet__choices">
          <button
            v-for="choice in meaning.choices" :key="choice" type="button" class="choice"
            :class="{ 'is-on': JSON.stringify(choice) === now }"
            @click="setValue(value, choice, `Change ${meaning.title}`)"
          >
            {{ choice }}
          </button>
        </Row>
        <Row v-else-if="meaning.allowed" label="Allowed" class="sheet__line">{{ meaning.allowed }}</Row>
        <Row v-if="!meaning.isEntry" label="Default" class="sheet__line">
          <span :class="{ mono: meaning.usual }">{{ meaning.usual || (meaning.required ? 'None, it is required' : 'None') }}</span>
        </Row>
      </Section>
      <p v-else-if="meaning" class="sheet__words is-first">{{ meaning.description }}</p>
      <Section v-if="addable?.keys.length" title="Can be added">
        <template #aside><span v-whole class="clip">{{ ownerName }}</span></template>
        <button
          v-for="key in addable.keys" :key="key.key" v-tip="{ text: key.description, side: 'left' }" type="button" class="add"
          @click="add(key)"
        >
          <span class="add__key">{{ key.key }}</span>
          <span class="add__usual clip">{{ key.usual || (typeof key.value === 'number' ? key.value : '') }}</span>
          <Icon name="plus" :size="12" />
        </button>
      </Section>
    </template>
    <template v-else>
      <p class="sheet__kind">{{ foreign ? 'The file' : 'The text' }}</p>
      <h2 class="sheet__name">{{ foreign?.title ?? 'Not readable yet' }}</h2>
      <p class="sheet__words is-first">
        {{ foreign?.words ?? 'The list says what is wrong and where. Until it is right, the other workspaces show the last version that could be read.' }}
      </p>
      <div v-if="foreign && foreign.kind !== 'slips'" class="sheet__leave">
        <Button kind="line" icon="folder-open" @click="ui.run('open')">Open another file</Button>
        <Button @click="ui.run('close')">Close</Button>
      </div>
    </template>

    <Section v-if="problems.length && foreign?.kind !== 'other'" title="Problems" :aside="String(marks.length)">
      <article v-for="(mark, index) in problems" :key="index" class="remark">
        <MarkTag :severity="mark.severity" :number="mark.number" />
        <div>
          <p class="remark__words"><button type="button" class="remark__go" @click="go(mark)">{{ mark.message }}</button></p>
          <button v-if="mark.repair" type="button" class="link remark__repair" @click="mark.repair.run()">
            {{ mark.repair.label }}
          </button>
        </div>
      </article>
    </Section>

    <Section v-if="!foreign" :title="`Changed ${SINCE[since]}`" :aside="changes.length ? String(changes.length) : ''">
      <p v-if="!changes.length" class="sheet__none">{{ broken ? 'Nothing up to the last version that could be read.' : 'Nothing.' }}</p>
      <button
        v-for="(change, index) in listed" :key="index" type="button" class="change" :disabled="change.pointer === null"
        @click="jump(change)"
      >
        <span class="change__line">
          <span v-whole class="change__name clip">{{ who(change) }}</span>
          <span v-whole class="change__what clip">{{ what(change) }}</span>
        </span>
        <span v-if="change.kind === 'changed' && change.count === 1" class="change__values">
          <span v-whole class="clip">{{ change.from }}</span>
          <Icon name="arrow-right" :size="11" />
          <b v-whole class="clip">{{ change.to }}</b>
        </span>
      </button>
      <Button v-if="changes.length" icon="arrow-counter-clockwise" class="sheet__restore" @click="session.restore()">
        {{ since === 'saved' ? 'Back to the saved version' : 'Back to the beginning' }}
      </Button>
    </Section>
  </div>
</template>

<style scoped>
.sheet__kind { font-size: var(--text-label); line-height: 28px; color: var(--ink-3); }
.sheet__name {
  overflow: hidden; text-overflow: ellipsis; font: 400 var(--text-name)/38px var(--serif); letter-spacing: -0.012em;
  text-wrap: pretty; color: var(--ink);
}
.sheet__words { padding: 7px 0 8px; overflow-wrap: anywhere; line-height: 19px; color: var(--ink-2); }
.sheet__words.is-first { padding-top: 4px; }
.sheet__meaning :deep(.section__title h3) { font: var(--medium) var(--text-label)/27px var(--mono); }
.sheet__now { max-width: 150px; color: var(--ink); }
.sheet__line :deep(.row__label) { width: 72px; }
.sheet__line :deep(.row__value) { padding: 4px 0; text-align: right; font-size: var(--text-label); line-height: 18px; }
.sheet__reference { min-width: 0; }
.sheet__choices :deep(.row__label) { width: 56px; align-self: flex-start; }
.sheet__choices :deep(.row__value) { flex-wrap: wrap; }
.choice {
  position: relative; height: 24px; padding: 0 7px; border-radius: var(--radius-s);
  font: var(--regular) var(--text-note)/24px var(--mono); color: var(--ink-3);
}
.choice:hover { background: var(--wash); color: var(--ink); }
.choice.is-on { color: var(--ink); }
.choice.is-on::after {
  content: ''; position: absolute; left: 7px; right: 7px; bottom: 2px; height: 1px; background: currentColor;
}
.sheet__leave { display: flex; gap: 4px; margin-top: 8px; }
.sheet__none { padding: 6px 0; font-size: var(--text-label); color: var(--ink-3); }
.sheet__restore { margin: 6px 0 0 -9px; }
.add {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 26px; border-bottom: 1px solid var(--rule);
  color: var(--ink-3);
}
.add:hover { background: var(--wash); color: var(--blue); }
.add__key { flex: none; font: var(--regular) var(--text-note)/20px var(--mono); color: var(--ink-2); }
.add:hover .add__key { color: var(--blue); }
.add__usual { flex: 1; text-align: right; font: var(--regular) var(--text-note)/20px var(--mono); }
.remark {
  display: flex; gap: 8px; padding: 7px 0; border-bottom: 1px solid var(--rule); font-size: var(--text-label);
  line-height: 17px;
}
.remark .mark { margin-top: 1px; }
.remark__words { overflow-wrap: anywhere; color: var(--ink-2); }
.remark > div { min-width: 0; }
.remark__go { text-align: left; }
.remark__go:hover {
  color: var(--ink); text-decoration: underline; text-decoration-color: var(--ink-4); text-underline-offset: 3px;
}
.remark__repair { margin-top: 2px; font-weight: var(--medium); overflow-wrap: anywhere; } /* a proposed name can be long */
.change {
  display: block; width: 100%; padding: 5px 0; border-bottom: 1px solid var(--rule); font-size: var(--text-label);
  line-height: 17px;
}
.change:not(:disabled):hover { background: var(--wash); }
.change__line { display: flex; gap: 8px; }
.change__name { flex: 0 1 auto; max-width: 62%; font: var(--medium) var(--text-note)/17px var(--mono); color: var(--ink); }
.change__what { flex: 1 1 0; color: var(--ink-3); }
.change__values {
  display: flex; align-items: center; gap: 6px; min-width: 0; font: var(--regular) var(--text-note)/17px var(--mono);
  color: var(--ink-3);
}
.change__values .clip { flex: 0 1 auto; }
.change__values b { font-weight: var(--regular); color: var(--ink); }
.change:disabled .change__name { text-decoration: line-through; color: var(--ink-3); }
</style>
