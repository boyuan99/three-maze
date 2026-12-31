<script setup lang="ts">
// The plate at rest: a picture of what is chosen, and beside it what a start of the experiment will open and give, or what a maze without an experiment
// holds. The words are made in cells.ts, and for an experiment of v1 in onRig.ts.
import { computed } from 'vue'
import { folderOf } from '../../console/words.ts'
import IconButton from '../../ui/parts/IconButton.vue'
import { vWhole } from '../../ui/whole.ts'
import type { OwnOfPc } from '../../electron.d.ts'
import { useLibraryStore } from '../../stores/library.ts'
import { useControl } from '../control.ts'
import Cell from '../parts/Cell.vue'
import Cells from '../parts/Cells.vue'
import FilePath from '../parts/FilePath.vue'
import Picture from '../parts/Picture.vue'
import Plate from '../parts/Plate.vue'
import { useSerialPort } from '../serial/port.ts'
import { ballCell, dataCell, endedWith, lastFileIn, mazeCells, otherThan, settingsOf, stimulusCell, waterCell } from './cells.ts'
import type { Before, CellAct, CellWords } from './cells.ts'
import ChosenMark from './ChosenMark.vue'
import FlushLine from './FlushLine.vue'
import { ballOn, dataOn, longestFlush, namesOn, waterOn } from './onRig.ts'
import PcChoice from './PcChoice.vue'
import { usePicture } from './pictures.ts'
import RigChoice from './RigChoice.vue'
import ScreenChoice from './ScreenChoice.vue'
import { useShelf } from './shelf.ts'
import StillPicture from './StillPicture.vue'

const control = useControl(), { view, now, answers, screens, rest } = control, { what, entry, maze, described, isAsking } = rest
const library = useLibraryStore(), serial = useSerialPort(), { showData, showMaze, hasFile, keepKeyboard } = useShelf()

// This plate comes in the place of the last session
rest.atRest()

// ---- the picture ----
/** The one that the experiment names, also if there is none of that name */
const mazeName = computed(() => maze.value?.name ?? (entry.value ? rest.namedBy(entry.value.file) : null))
const example = computed(() => what.value?.kind === 'example' ? what.value.example : null)
const { picture, isDrawing } = usePicture(rest.pictures, () => example.value && { id: example.value.id, version: '', draw: example.value.previewGenerator })

// ---- the cells ----
const before = computed((): Before => ({
  described: described.value, ports: rest.look.value?.ports ?? null, isAway: !answers.value, monitor: serial.isOpen ? serial.name : '', tries: view.tries, waterShutAt: view.waterShutAt, valveOpen: view.valveOpen,
  records: library.records, lastRun: entry.value?.lastRun ?? null, startWith: view.startWith[entry.value?.id ?? ''] ?? {}, choice: rest.choice.now.value ?? null, now: now.value
}))
const design = computed(() => entry.value?.design ?? null)
/** Of an experiment of v1, whose ball, water and data are those of the rig file */
const onRig = computed(() => {
  const { ports, monitor, tries, waterShutAt, valveOpen, records, now } = before.value
  return { rig: rest.rig.now.value, rewards: rest.rewards.value, ports, monitor, tries, waterShutAt, valveOpen, records, now }
})
const stimulus = computed(() => {
  const { value: screen } = screens.chosen, black = screens.all.value.find(({ id }) => id === rest.black.value)
  return stimulusCell(screen, {
    number: screen ? screens.numberOf(screen) : 0, where: screen ? screens.whereIs(screen) : '', count: screens.all.value.length, anyRate: design.value !== null, black: black ? screens.numberOf(black) : null
  })
})
const cells = computed((): Array<{ label: string, words: CellWords }> => {
  if (what.value?.kind === 'maze') return ['Floor, cm', 'Objects', 'Problems', 'File'].map((label, i) => ({ label, words: mazeCells(maze.value!)[i]! }))
  const own = { label: 'Stimulus', words: stimulus.value }
  if (!entry.value) return example.value ? [own] : []
  const { value: known } = onRig, [ball, water, data] = design.value ? [ballOn(known), waterOn(known), dataOn(known)] : [ballCell(before.value), waterCell(before.value), dataCell(before.value)]
  return [own, { label: 'Ball', words: ball }, { label: 'Water', words: water }, { label: 'Data', words: data }]
})
/** What stands there and can be chosen for this PC: by which name, and what the file has in its place, if that is something else */
const own = computed(() => {
  const { description } = described.value ?? {}, its = design.value ? rest.rig.now.value : description
  const names = design.value ? namesOn(rest.rig.now.value) : { dataFolder: description?.folder.path ?? null, ballPort: description?.port ?? null, waterOutput: description?.output ?? null }
  // Of a rig with which no session begins the cells show the port alone, which may be to blame
  const isShown = (what: OwnOfPc) => what === 'ballPort' || !(design.value && rest.rig.now.value?.problems.length)
  return (what: OwnOfPc) => rest.choice.now.value && its?.canChoose?.[what] && isShown(what) ? { what, name: names[what], ...its.inFile && what in its.inFile && { inFile: its.inFile[what] ?? null } } : null
})
const CELLS: Record<string, OwnOfPc> = { Ball: 'ballPort', Data: 'dataFolder' }
/** What the file has if another folder is chosen, else undefined */
const folderInFile = computed(() => own.value('dataFolder')?.inFile)
const flushMs = computed(() => design.value ? longestFlush(onRig.value) : null)
/** What the button beside the folder of the data opens */
const data = computed(() => {
  const { now: { value: rig } } = rest.rig, its = design.value ? { path: rig?.dataRoot ?? null, isThere: rig?.folder?.isThere ?? null } : described.value?.description?.folder
  const { path = null, isThere = null } = its ?? {}, last = lastFileIn(library.records, path)
  if (design.value && !path) return { folder: '', last: '' }
  return { folder: isThere === false ? '' : path ?? folderOf(last), last }
})

const act = (what: CellAct) => keepKeyboard(() => {
  const { id = '', lastRun = null } = entry.value ?? {}
  if (what === 'monitor') control.goTo('serial')
  else if (what === 'problems') void control.openProblems()
  else if (what === 'water-on') control.answer('water-on')
  else if (what === 'free-screen') void window.electron?.freeScreen?.()
  else if (what === 'choose-folder') void rest.choice.chooseFolder().then(({ why }) => { if (why) control.tell(why) })
  else if (what === 'start-last') view.startWith[id] = otherThan(settingsOf(described.value?.description), endedWith(lastRun))
  else delete view.startWith[id]
})
</script>

<template>
  <Plate :aria-busy="isAsking || undefined">
    <template #picture>
      <Picture v-if="example" :aria-busy="isDrawing || undefined"><img v-if="picture" :src="picture" :alt="example.name" draggable="false"><template #caption>As it opens</template></Picture>
      <StillPicture v-else-if="what" :maze="mazeName" :settings="entry ? rest.settingsFor(entry).settings : []" />
      <Picture v-else kind="empty" />
    </template>
    <Cells kind="words">
      <Cell v-for="{ label, words } in cells" :key="label" :label="label" :tone="words.tone" :class="{ 'can-be-long': !words.act }" :data-key="`cell ${label}`">
        <template #value>
          <template v-if="label === 'Stimulus'"><span>{{ words.value ?? '\u2013' }}</span><ScreenChoice /></template>
          <PcChoice v-else-if="CELLS[label] && own(CELLS[label]!)" v-bind="own(CELLS[label]!)!" :words="words.value ?? '\u2013'" :ports="before.ports" />
          <span v-else v-whole class="clip">{{ words.value ?? '\u2013' }}</span>
          <RigChoice v-if="label === 'Ball' && design" />
          <FlushLine v-if="label === 'Water' && flushMs" :most="flushMs" />
          <IconButton v-if="label === 'Data' && data.folder" icon="folder-open" label="Open the folder" :size="26" data-key="data folder" @click="showData(data.folder, data.last)" />
          <IconButton v-if="label === 'File' && hasFile(maze)" icon="folder-open" label="Show the maze’s file" :size="26" data-key="maze file" @click="showMaze(maze)" />
          <small v-if="label === 'Water' && own('waterOutput')" class="aside"><PcChoice v-bind="own('waterOutput')!" :words="words.aside || '\u2013'" /></small>
          <small v-else-if="label === 'Data' && folderInFile !== undefined" class="aside is-marked"><ChosenMark :in-file="folderInFile" class="aside__mark" />{{ words.aside }}</small>
          <small v-else-if="words.aside" class="aside">{{ words.aside }}</small>
        </template>
        {{ words.more }}<FilePath v-if="words.file" :path="words.file" /><b v-if="words.other" class="is-warned">{{ ` ${words.other}` }}</b>
        <template v-if="words.act">{{ ' ' }}<button type="button" class="link" data-keeps-focus :data-key="`act ${words.act.run}`" @click="act(words.act.run)">{{ words.act.label }}</button></template>
      </Cell>
    </Cells>
  </Plate>
</template>

<style scoped>
/* At most three lines: what stands below the cells must not move. A tooltip has all of it; where something can be pressed at the end nothing is cut */
.cell.can-be-long :deep(.cell__more) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.aside { position: absolute; right: 0; top: 7px; font: var(--regular) var(--text-note)/20px var(--mono); letter-spacing: -0.02em; color: var(--ink-3); }
.aside.is-marked { display: flex; column-gap: 12px; }
.aside__mark { font-size: var(--text-note); line-height: 20px; }
</style>
