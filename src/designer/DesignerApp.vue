<script setup lang="ts">
// The scene designer's page (route /designer, docs/scene-designer.md): it makes the model, the file
// service and the bridge to the interface, and lays the page out: a bar, a list on the left, the
// drawing in the middle with its tray and caption, a data sheet on the right. Each workspace brings
// its own list, middle and sheet.
//
// The route takes ?open=<path> (electron/main.js, openDesignerWindow), with &walk=1 to walk through it at once,
// ?example=<url> of a shipped experiment (/mazes/Hallway02/Hallway02.experiment.json), ?maze=tMaze to start with a
// generated one, and &workspace=task; tests and links use them.
import { computed, nextTick, onBeforeUnmount, onMounted, provide, watch, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import packageJson from '../../package.json'
import { warmValidator } from '../experiment/index.ts'
import { createModel } from './app/model.ts'
import { WORKSPACES } from './app/workbench.ts'
import { emptyExperiment } from './core/worlds.ts'
import { createBrowserFiles, createElectronFiles } from './files/service.ts'
import { generatorById } from './generators/index.ts'
import { createDesignerUi, DESIGNER } from './ui/context.ts'
import Dialogs from './ui/dialogs/Dialogs.vue'
import FileContents from './ui/file/FileContents.vue'
import FilePlate from './ui/file/FilePlate.vue'
import FileSheet from './ui/file/FileSheet.vue'
import Splitter from '../ui/parts/Splitter.vue'
import AskDialog from './ui/shell/AskDialog.vue'
import Caption from './ui/shell/Caption.vue'
import Messages from './ui/shell/Messages.vue'
import Palette from './ui/shell/Palette.vue'
import TopBar from './ui/shell/TopBar.vue'
import Tray from './ui/shell/Tray.vue'
import { newExperiment } from './ui/start/make.ts'
import StartScreen from './ui/start/StartScreen.vue'
import TaskContents from './ui/task/TaskContents.vue'
import TaskPlate from './ui/task/TaskPlate.vue'
import TaskSheet from './ui/task/TaskSheet.vue'
import WalkScreen from './ui/walk/WalkScreen.vue'
import WorldContents from './ui/world/WorldContents.vue'
import WorldPlate from './ui/world/WorldPlate.vue'
import WorldSheet from './ui/world/WorldSheet.vue'
import './ui/base.css'

const bridge = window.electron?.designer
const service = bridge ? createElectronFiles(bridge) : createBrowserFiles({
  // Asked for only when it is needed: where a browser allows no storage there are no backups, and it says so
  storage: {
    getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value),
  },
  choose: (accept, multiple) => new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple })
    input.addEventListener('change', () => resolve([...input.files ?? []]))
    input.addEventListener('cancel', () => resolve([]))
    input.click()
  }),
  download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data], { type }))
    Object.assign(document.createElement('a'), { href: url, download: name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  },
})
const model = createModel({
  files: service,
  // The compiler loads no Rapier, so it is told which build the motion core runs (ADR-0001 R8)
  rapierVersion: packageJson.dependencies['@dimforge/rapier3d-compat'],
  file: emptyExperiment(),
  onBackupFailed: reason => ui.notify(`Your changes are not being backed up: ${reason.replace(/\.$/, '')}. Save them now and then`, { tone: 'bad' }),
})
const ui = createDesignerUi(model, service, window.electron)
provide(DESIGNER, ui)
const { bench, files, status, widths } = ui

const PARTS = {
  world: { contents: WorldContents, plate: WorldPlate, sheet: WorldSheet },
  task: { contents: TaskContents, plate: TaskPlate, sheet: TaskSheet },
  file: { contents: FileContents, plate: FilePlate, sheet: FileSheet },
}
const parts = computed(() => PARTS[bench.workspace])
/** Columns that were made wide in a large window leave room for the drawing in a small one, too. */
const columns = computed(() => ({
  '--contents': bench.panels.tree ? `min(${widths.value.tree}px, 28vw)` : '0px',
  '--sheet': bench.panels.inspector ? `min(${widths.value.inspector}px, 35vw)` : '0px',
}))

// ---- the page and the window around it ----

const root = document.documentElement
const themeBefore = root.dataset.theme
watchEffect(() => {
  // Walk mode is dark whatever is chosen, also if that changes meanwhile (ui/walk/WalkScreen.vue)
  const theme = bench.screen === 'walk' ? 'dark' : ui.theme.value
  root.dataset.theme = theme
  bridge?.setTheme(theme === 'dark')
})
// In a browser its own zoom does this
watchEffect(() => { void bridge?.setScale(bench.scale) })
watchEffect(() => {
  const editing = bench.screen !== 'start'
  document.title = editing ? `${status.dirty ? '\u2022 ' : ''}${status.name} \u2013 Scene designer` : 'Scene designer'
  void bridge?.setState({ dirty: editing && status.dirty, title: status.name, hasFile: status.origin.kind === 'file' })
})

// A file dropped anywhere opens; without this the page itself would go to it
const onDragOver = (event: DragEvent) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault() }
async function onDrop(event: DragEvent): Promise<void> {
  const file = event.dataTransfer?.files[0]
  if (!file || event.defaultPrevented) return
  event.preventDefault()
  if (/\.json$/i.test(file.name)) await files.openDropped(file)
  else ui.notify('Drop an experiment here, or an image on the materials')
}

/** A file that another window of the program has asked for, to look at or to walk through at once. */
async function openAsked(path: string, walk: boolean): Promise<void> {
  if (await files.openPath(path) && walk) ui.run('walk')
}

const route = useRoute()
onMounted(async () => {
  addEventListener('keydown', ui.onKey)
  addEventListener('dragover', onDragOver)
  addEventListener('drop', onDrop)
  bridge?.onOpenFile((path, { walk }) => { void openAsked(path, walk) })
  bridge?.onSettle(async () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    await nextTick()
  })
  bridge?.onSaveForClosing(async () => {
    if (!await files.save()) return false
    // The window stays with what a save could not take, as text that cannot be read yet
    if (model.typed !== null) bench.workspace = 'file'
    return !model.unsaved
  })
  void files.refresh()
  const { open, walk, example, maze, workspace } = route.query
  if (typeof open === 'string') await openAsked(open, walk === '1')
  else if (typeof example === 'string') await files.openExample(example)
  else if (typeof maze === 'string') {
    const generator = generatorById(maze), { file, options } = newExperiment(generator, {}, generator.build())
    await files.create(file, options)
  }
  const wanted = WORKSPACES.find(id => id === workspace)
  if (wanted) ui.run(`go-${wanted}`)
  // With the first mistake it meets the validator looks up much of the format: now, while nobody waits for it
  requestIdleCallback(warmValidator)
})
// The list that is open takes the cursor; a wish that nobody took must not come true later
watch(() => bench.finding, async (asked) => {
  if (!asked) return
  await nextTick()
  await nextTick()
  bench.finding = false
})
onBeforeUnmount(() => {
  removeEventListener('keydown', ui.onKey)
  removeEventListener('dragover', onDragOver)
  removeEventListener('drop', onDrop)
  model.dispose()
  if (themeBefore === undefined) delete root.dataset.theme
  else root.dataset.theme = themeBefore
})
</script>

<template>
  <div class="notebook designer" :class="`is-${bench.screen}`">
    <StartScreen v-if="bench.screen === 'start'" />
    <WalkScreen v-else-if="bench.screen === 'walk'" />
    <div v-else class="page" :style="columns">
      <TopBar />
      <aside v-if="bench.panels.tree" class="page__contents">
        <component :is="parts.contents" />
        <Splitter :value="widths.tree" :min="200" :max="480" side="left" label="Width of the list" :usual="0" @change="value => { bench.sizes.tree = value }" />
      </aside>
      <main class="page__middle">
        <component :is="parts.plate" />
        <Tray v-if="bench.workspace !== 'file'" />
        <Caption v-if="bench.workspace === 'world'" />
      </main>
      <aside v-if="bench.panels.inspector" class="page__sheet">
        <div class="page__scroll scroll"><component :is="parts.sheet" /></div>
        <Splitter :value="widths.inspector" :min="260" :max="520" side="right" label="Width of the data sheet" :usual="0" @change="value => { bench.sizes.inspector = value }" />
      </aside>
    </div>
    <Dialogs />
    <Palette v-if="bench.palette" />
    <AskDialog />
    <Messages />
  </div>
</template>

<style scoped>
.page { display: grid; height: 100%; grid-template: "bar bar bar" var(--bar) "contents middle sheet" minmax(0, 1fr) / var(--contents) minmax(0, 1fr) var(--sheet); }
.page__contents { position: relative; grid-area: contents; display: flex; flex-direction: column; min-width: 0; min-height: 0; border-right: 1px solid var(--rule); background: var(--page); }
.page__middle { grid-area: middle; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--plate); }
.page__sheet { position: relative; grid-area: sheet; min-width: 0; min-height: 0; border-left: 1px solid var(--rule); background: var(--page); }
/* The bar of a long sheet has its place reserved, so that a sheet does not get narrower as it grows */
.page__scroll { height: 100%; padding: 12px calc(var(--margin) - 6px) 24px var(--margin); scrollbar-gutter: stable; }
</style>
