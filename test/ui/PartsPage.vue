<script setup lang="ts">
// Every basic part of the interface in every state it can have, side by side: usual, empty, mixed (the
// selected things differ), wrong, disabled, and with names that are too long. What only a hand shows
// (hover, focus, an open list) one has to try.
import '../../src/ui/base.css'
import { ref } from 'vue'
import ActionLine from '../../src/ui/parts/ActionLine.vue'
import AddLine from '../../src/ui/parts/AddLine.vue'
import Button from '../../src/ui/parts/Button.vue'
import Dialog from '../../src/ui/parts/Dialog.vue'
import Empty from '../../src/ui/parts/Empty.vue'
import Entry from '../../src/ui/parts/Entry.vue'
import Figure from '../../src/ui/parts/Figure.vue'
import FindField from '../../src/ui/parts/FindField.vue'
import IconButton from '../../src/ui/parts/IconButton.vue'
import Keys from '../../src/ui/parts/Keys.vue'
import LineList from '../../src/ui/parts/LineList.vue'
import MarkTag from '../../src/ui/parts/MarkTag.vue'
import MenuButton from '../../src/ui/parts/MenuButton.vue'
import NameField from '../../src/ui/parts/NameField.vue'
import NumberInput from '../../src/ui/parts/NumberInput.vue'
import OnOff from '../../src/ui/parts/OnOff.vue'
import Picker from '../../src/ui/parts/Picker.vue'
import Row from '../../src/ui/parts/Row.vue'
import Section from '../../src/ui/parts/Section.vue'
import Splitter from '../../src/ui/parts/Splitter.vue'
import TextInput from '../../src/ui/parts/TextInput.vue'
import Words from '../../src/ui/parts/Words.vue'

/** What can be typed in a field in cm. */
const LENGTHS = { mm: (value: number) => value / 10, cm: (value: number) => value, m: (value: number) => value * 100 }

const log = ref<string[]>([])
const note = (what: string) => { log.value = [what, ...log.value].slice(0, 6) }

const height = ref(10), across = ref(-5.5)
const field = (name: string, get: () => number, set: (value: number) => void) => ({
  change: (v: number) => { set(v); note(`${name}: ${v}`) }, start: () => { before = get() }, move: set, end: () => note(`${name}: dragged to ${get()}`),
  cancel: () => { set(before); note(`${name}: back to ${before}`) },
})
let before = 0
const view = ref('Perspective'), collide = ref<boolean | null>(true), material = ref<string | null>('stemGrating'), shading = ref('unlit'), name = ref('stemLeft')
const nameCheck = (text: string) => /^[A-Za-z]\w*$/.test(text) ? null : 'A name starts with a letter'
const wide = ref(312)
const dialog = ref<'small' | 'long' | null>(null), isBusy = ref(false), text = ref('rows')
const asOptions = (values: readonly string[]) => values.map(value => ({ value, label: value }))
const VIEWS = asOptions(['Perspective', 'Top', 'Front', 'Right'])
const SHADINGS = [{ value: 'unlit', label: 'Unlit' }, { value: 'lambert', label: 'Matte' }, { value: 'standard', label: 'Standard', hint: 'needs a light' }, { value: 'glass', label: 'Glass', disabled: true }]
const query = ref(''), some = ref('stem')
const LONG = 'aVeryLongNameThatDoesNotFitIntoTheColumnAtAll'
const MATERIALS = ['floorGrey', 'wallGrey', 'stemGrating', 'leftDots', 'rightStripes', 'cueOne', 'cueTwo', 'cueThree', 'cueFour', 'cueFive', LONG].map((value, i) =>
  ({ value: value as string | null, label: value, hint: `${i} uses`, group: i < 2 ? 'Plain' : 'Patterns' }))
const MENU = [
  { title: 'stemLeft' }, { label: 'Duplicate', icon: 'copy-simple', keys: 'Ctrl+D', run: () => note('duplicate') }, { label: 'Hide', icon: 'eye-slash', keys: 'H' },
  { label: 'Align', icon: 'align-left', items: [{ label: 'Left edges', run: () => note('left edges') }, { label: 'Centres' }, { label: 'Right edges' }] },
  'rule' as const, { label: 'Snap to grid', on: true }, { label: 'Snap to objects', on: false }, { label: 'Not now', disabled: true },
  'rule' as const, { label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, run: () => note('delete') },
]
const KINDS = ['primary', 'line', 'plain', 'danger'] as const
const lines = Array.from({ length: 1000 }, (_, i) => ({ id: `wall${i}`, size: `${i}\u00d710` }))
</script>

<template>
  <div class="notebook page" :style="{ '--sheet': `${wide}px` }">
    <aside class="left">
      <FindField v-model="query" label="Find in tmaze" :found="0"><MenuButton :items="MENU" label="Add something" icon="plus" /></FindField>
      <FindField v-model="some" label="Find in tmaze, with words in it" :found="3" />
      <Entry kind="world" name="tmaze" figure="92×112" />
      <Entry kind="section" name="Objects" figure="15" :open="true" />
      <Entry name="stemFloor" icon="parallelogram" figure="10×100" :depth="1" />
      <Entry kind="group" name="Stem" icon="stack" figure="3" :depth="1" :open="true" />
      <Entry name="stemLeft" icon="wall" figure="100" :depth="2" selected>
        <template #actions><IconButton icon="eye" label="Hide" :size="20" :icon-size="13" /><IconButton icon="lock-simple-open" label="Lock" :size="20" :icon-size="13" /></template>
      </Entry>
      <Entry :name="LONG" icon="cube" figure="100×12×40" :depth="2" />
      <Entry :name="LONG" icon="cube" figure="100×12×40" :depth="2" selected :mark="{ number: 12, severity: 'error' }" />
      <Entry name="hiddenOne" icon="cube" figure="4" :depth="2" faint />
      <Entry name="withoutFigure" icon="cube" :depth="2" />
      <Entry v-for="state in ['selected', 'faint']" :key="state" :name="state" icon="cube" figure="4" :depth="2" v-bind="{ [state]: true }"><template #name><span class="own">its own name</span></template></Entry>
      <Entry kind="group" name="Closed" icon="stack" figure="3" :depth="1" :open="false" />
      <Entry kind="section" name="Zones" figure="3" :open="true" />
      <Entry name="goalRight" icon="selection" figure="6×10" :depth="1" :mark="{ number: 1, severity: 'warning' }" />
      <Entry name="goalLeft" icon="selection" figure="12×10" :depth="1" :mark="{ number: 2, severity: 'error' }" />
      <Entry kind="section" name="Lights" figure="0" />
      <div class="long"><LineList :items="lines" :key-of="line => line.id"><template #default="{ item }"><Entry :name="item.id" icon="wall" :figure="item.size" /></template></LineList></div>
    </aside>
    <main class="middle scroll">
      <Section title="Buttons">
        <div v-for="kind in KINDS" :key="kind" class="line">
          <Button :kind="kind" icon="person-simple-walk">Walk</Button><Button :kind="kind">Save</Button><Button :kind="kind" disabled>Not now</Button><Button :kind="kind" icon="plus" disabled>Not now</Button>
          <Button :kind="kind" busy>Saving</Button>
        </div>
        <div class="line">
          <IconButton icon="arrow-counter-clockwise" label="Undo" keys="Ctrl+Z" /><IconButton icon="magnet" label="Snap" :on="true" /><IconButton icon="magnet" label="Snap, off" :on="false" />
          <IconButton icon="arrow-clockwise" label="Redo" disabled /><IconButton icon="eye" label="Small" :size="20" :icon-size="13" />
          <MenuButton :items="MENU" label="More" class="more" /><MenuButton :items="MENU" label="File" words align="start" class="file">tmaze-alternation</MenuButton><MenuButton :items="MENU" label="No menu" disabled />
        </div>
      </Section>
      <Section title="Words in a row">
        <div class="line"><Words :value="view" :options="VIEWS" label="View" @change="v => { view = v }" /></div>
        <div class="line"><Words :value="null as string | null" :options="asOptions(['Unlit', 'Lit'])" label="Shading, mixed" /><Words value="Top" :options="VIEWS" label="View, disabled" disabled /></div>
        <div class="line"><Words value="Top" :options="VIEWS.map((view, i) => ({ ...view, disabled: i === 2 }))" label="View, one of them disabled" /></div>
      </Section>
      <Section title="Marks and keys">
        <div class="line"><MarkTag :number="1" severity="error" /><MarkTag :number="2" severity="warning" /><MarkTag :number="12" severity="info" /><button type="button" class="link">Make it 7.05 cm</button><Keys keys="Ctrl+Shift+Z" /><Keys keys="ArrowLeft" /></div>
      </Section>
      <Section title="Nothing there yet">
        <Empty title="No zones yet">A zone tells the task when the animal is somewhere: in a goal arm, at a door.<template #actions><Button icon="selection-plus">Draw a zone</Button></template></Empty>
        <Empty>Nothing is called that here.<template #actions><Button>Show everything</Button></template></Empty>
      </Section>
      <Section title="Lines that do something">
        <ActionLine icon="stack" label="Group" keys="Ctrl+G" @click="note('group')" /><ActionLine icon="stack" label="Not now" disabled /><ActionLine icon="trash" label="Delete" keys="Delete" danger />
        <div class="line"><AddLine what="Action" label="Add an action" @click="note('add')" /><AddLine what="Condition" label="Add a condition" :items="MENU" /></div>
      </Section>
      <Section title="Over the page">
        <div class="line"><Button kind="line" class="open-dialog" @click="dialog = 'small'">Open a dialog</Button><Button kind="line" class="open-long" @click="dialog = 'long'">Open a long one</Button></div>
      </Section>
      <pre class="log mono">{{ log.join('\n') }}</pre>
    </main>
    <aside class="right">
      <div class="right__scroll scroll">
        <NameField class="title" :name="name" :check="nameCheck" @change="t => { name = t }" />
        <NameField name="4 walls" :check="nameCheck" fixed="These are several walls" />
        <Section title="Numbers" aside="also on stemRight">
          <Row label="From"><NumberInput :value="across" axis="x" label="From x" :units="LENGTHS" v-on="field('from x', () => across, v => { across = v })" /><NumberInput :value="-100" axis="z" unit="cm" label="From z" /></Row>
          <Row label="Height"><NumberInput class="height" :value="height" unit="cm" :units="LENGTHS" :min="0.1" :max="50" label="Height" v-on="field('height', () => height, v => { height = v })" /></Row>
          <Row label="Very long"><NumberInput :value="-123456.7891" unit="cm" label="Very long" /></Row>
          <Row label="Depth" tip="Along the corridor"><NumberInput :value="6" unit="cm" label="Depth" mark="warning" /></Row>
          <Row label="Radius"><NumberInput :value="80" unit="cm" label="Radius" mark="error" /></Row>
          <Row label="Thickness"><NumberInput :value="null" unit="cm" label="Thickness" class="mixed-number" /></Row>
          <Row label="Seed"><NumberInput :value="null" placeholder="none" label="Seed" whole /></Row>
          <Row label="Turned"><NumberInput :value="22.5" unit="°" label="Turned" disabled /></Row>
          <Row label="Between"><NumberInput :value="10" axis="from" label="Between, from" /><NumberInput :value="100" axis="to" unit="cm" label="Between, to" /></Row>
          <Row label="Only read"><Figure value="92×112" unit="cm" /></Row>
          <Row label="Too little"><Figure value="12" unit="ms" warned /></Row>
          <Row label="Not there yet"><button type="button" class="link is-value">Give it a value</button></Row>
        </Section>
        <Section title="Choices" aside="more words than there is room for beside a title">
          <Row label="Collisions"><OnOff :value="collide" label="Collisions" @change="v => { collide = v }" /></Row>
          <Row label="Shadows"><OnOff :value="null" label="Shadows" /></Row>
          <Row label="Recorded"><OnOff :value="true" label="Recorded" disabled /></Row>
          <Row label="Material"><Picker class="material" :value="material" :options="MATERIALS" label="Material" mono @change="v => { material = v }" /></Row>
          <Row label="Long name"><Picker :value="LONG" :options="MATERIALS" label="Long name" mono /></Row>
          <Row label="Shading"><Picker class="shading" :value="shading" :options="SHADINGS" label="Shading" @change="v => { shading = v }" /></Row>
          <Row label="Material"><Picker :value="undefined as string | undefined" :options="SHADINGS" label="Material, mixed" /></Row>
          <Row label="Material"><Picker value="unlit" :options="SHADINGS" label="Material, disabled" disabled /></Row>
        </Section>
        <Section title="Text">
          <Row label="Name"><TextInput class="name" :value="name" label="Name" mono align="right" :check="nameCheck" @change="t => { name = t }" /></Row>
          <Row label="Title"><TextInput value="" placeholder="Untitled experiment" label="Title" align="right" /></Row>
          <Row label="Long"><TextInput :value="LONG" label="Long" mono align="right" /></Row>
          <Row label="Fixed"><TextInput value="start" label="Fixed" mono align="right" disabled /></Row>
          <Row label="Notes" stack open><TextInput value="Bars are 2 cm black, 2 cm white. Same phase as stemRight, so the stem gives no side cue." label="Notes" :rows="3" /></Row>
        </Section>
      </div>
      <Splitter :value="wide" :min="260" :max="520" side="right" label="Width of the data sheet" :usual="312" @change="value => { wide = value }" />
    </aside>
    <Dialog v-if="dialog" title="Repeat in a ring" lead="Copies of the selected things, turned about a point." :height="dialog === 'long' ? 900 : 0" @close="dialog = null">
      <Section title="Ring">
        <Row label="Copies"><NumberInput :value="8" label="Copies" whole data-first /></Row><Row label="Radius"><NumberInput :value="30" unit="cm" label="Radius" /></Row>
        <Row label="Material"><Picker class="in-dialog" :value="material" :options="MATERIALS" label="Material in the dialog" mono @change="v => { material = v }" /></Row>
        <Row label="Name"><TextInput class="dialog-name" :value="text" label="Name in the dialog" mono align="right" @change="t => { text = t }" /></Row>
        <template v-if="dialog === 'long'"><Row v-for="n in 30" :key="n" :label="`Copy ${n}`"><NumberInput :value="n * 12" unit="°" :label="`Copy ${n}`" /></Row></template>
      </Section>
      <template #foot><Button @click="dialog = null">Cancel</Button><Button kind="primary" :busy="isBusy" class="make" @click="isBusy = true; note('made')">Make 7 copies</Button></template>
    </Dialog>
  </div>
</template>

<style scoped>
.page { position: fixed; inset: 0; display: grid; grid-template: minmax(0, 1fr) / 256px minmax(0, 1fr) var(--sheet); }
.left, .right { position: relative; display: flex; flex-direction: column; min-height: 0; background: var(--page); }
.left { border-right: 1px solid var(--rule); }
.right { border-left: 1px solid var(--rule); }
.title { margin-top: 12px; }
.right__scroll { padding: 0 calc(var(--margin) - 6px) 120px var(--margin); scrollbar-gutter: stable; }
.middle { padding: 0 24px 24px; background: var(--plate); }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
.log { height: 120px; margin-top: 24px; }
.long { display: flex; flex: 1; min-height: 0; margin-top: 12px; border-top: 1px solid var(--rule); }
</style>
