<script setup lang="ts">
// The bar at the top, which is also the window's title bar (electron/designer.cjs draws the window
// buttons over its right end): the file, undo and redo, the three workspaces, the checks, Save, Walk.
// A long name of the file gives way to everything else; where the bar is short, the words of the
// checks shrink to their number.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { capital } from '../../../experiment/words.ts'
import { WORKSPACES } from '../../app/workbench.ts'
import type { Workspace } from '../../app/workbench.ts'
import { plural as count } from '../../core/words.ts'
import { useDesigner } from '../context.ts'
import Button from '../../../ui/parts/Button.vue'
import Icon from '../../../ui/parts/Icon.vue'
import IconButton from '../../../ui/parts/IconButton.vue'
import MenuButton from '../../../ui/parts/MenuButton.vue'
import { breakable } from '../start/when.ts'
import { vTip } from '../../../ui/tip.ts'
import { commandMenu } from './commandMenu.ts'

const ui = useDesigner()
const { bench, status } = ui
const framed = !!window.electron?.designer

// 'maze.experiment.json': the name counts, its ending is quiet and the first to go when there is no room
const name = computed(() => /^(.*?)((?:\.experiment)?\.json)?$/i.exec(status.name)!)
const where = computed(() => status.origin.kind === 'file' ? breakable(status.origin.path) : 'Not saved to a file yet')
const menu = computed(() => commandMenu(ui, [
  'new', 'open', 'rule', 'save', 'save-as', 'rule',
  'add-to-list', 'add-as-mazes', 'export-v0', 'export-drawing', 'rule',
  { label: 'Lengths', icon: 'ruler', items: ['unit-mm', 'unit-cm', 'unit-m'] },
  { label: 'Appearance', icon: 'circle-half', items: ['theme-light', 'theme-dark', 'theme-system', 'rule', 'smooth', 'rule', 'scale-up', 'scale-down', 'scale-usual'] },
  'shortcuts', 'rule', 'close',
]))
/** Whether the checks have looked at this experiment once: before that nobody knows that it has no problems. */
const isKnown = ref(!status.checking)
watch(() => status.checking, (is) => { if (!is) isKnown.value = true })
onBeforeUnmount(ui.model.subscribe(({ topic }) => { if (topic === 'opened') isKnown.value = false }))
/** What the checks can find, the worst first: that gives the sign. */
const KINDS = [
  { severity: 'error', word: 'error', icon: 'warning-octagon', tone: 'is-bad' },
  { severity: 'warning', word: 'warning', icon: 'warning', tone: 'is-warned' },
  { severity: 'info', word: 'note', icon: 'info', tone: '' },
] as const
const checks = computed(() => {
  if (bench.unreadable) return { text: 'The text cannot be read', short: '', icon: 'warning-octagon', tone: 'is-bad' }
  const { value: problems } = ui.problems
  const found = KINDS.map(kind => ({ ...kind, n: problems.filter(({ severity }) => severity === kind.severity).length })).filter(({ n }) => n > 0)
  const [worst] = found
  if (worst) {
    const text = found.map(({ n, word }) => count(n, word)).join(', ')
    return { text, short: String(problems.length), icon: worst.icon, tone: worst.tone }
  }
  if (!isKnown.value) return { text: 'Checking', short: '', icon: 'circle-dashed', tone: '' }
  return { text: 'No problems', short: '', icon: 'check-circle', tone: 'is-good' }
})
/** The File workspace has no tray: there the problems are listed on the sheet, and marked in the text. */
const isInText = computed(() => bench.workspace === 'file')
function showChecks(): void {
  if (isInText.value) bench.panels.inspector = true
  else ui.run('problems')
}
/** What each workspace is, or why it cannot be opened. */
const spaceTip = (id: Workspace) => ui.can(`go-${id}`) ? { text: `The ${id}`, keys: ui.command(`go-${id}`).keys?.[0] } : 'Repair the text first'
</script>

<template>
  <header class="bar" :class="{ 'is-framed': framed }">
    <div class="bar__file">
      <span class="file">
        <MenuButton :items="menu" label="File" words align="start">
          <span v-tip="where" class="file__words"><span class="file__name clip">{{ name[1] }}</span><span class="clip">{{ name[2] }}</span></span>
          <span v-if="status.dirty" v-tip="'Changes that are not saved'" class="file__unsaved" />
          <Icon name="caret-down" :size="12" />
        </MenuButton>
      </span>
      <IconButton icon="arrow-u-up-left" :label="status.undoLabel ? `Undo: ${status.undoLabel}` : 'Undo'" keys="Ctrl+Z" :disabled="!status.undoLabel" @click="ui.run('undo')" />
      <IconButton icon="arrow-u-up-right" :label="status.redoLabel ? `Redo: ${status.redoLabel}` : 'Redo'" keys="Ctrl+Shift+Z" :disabled="!status.redoLabel" @click="ui.run('redo')" />
    </div>
    <nav class="workspaces" aria-label="Workspaces">
      <button
        v-for="id in WORKSPACES" :key="id" v-tip="spaceTip(id)" type="button" class="workspace"
        :class="{ 'is-current': bench.workspace === id }" :aria-current="bench.workspace === id ? 'page' : undefined"
        :disabled="!ui.can(`go-${id}`)" @click="ui.run(`go-${id}`)"
      >
        {{ capital(id) }}
      </button>
    </nav>
    <div class="bar__end">
      <button
        v-tip="isInText ? checks.text : { text: `${checks.text}. Show or fold the list`, keys: 'Ctrl+3' }" type="button" class="checks"
        :class="[checks.tone, { 'is-checking': status.checking }]" :aria-label="checks.text"
        :aria-pressed="isInText ? undefined : ui.isOn('problems')" @click="showChecks"
      >
        <Icon :name="checks.icon" /><span class="checks__words">{{ checks.text }}</span><span v-if="checks.short" class="checks__number">{{ checks.short }}</span>
      </button>
      <Button kind="line" :disabled="!status.dirty && status.origin.kind === 'file'" :tip="{ text: 'Save the experiment', keys: 'Ctrl+S' }" @click="ui.run('save')">Save</Button>
      <Button
        kind="primary" icon="person-simple-walk" :disabled="!ui.can('walk')" :tip="{ text: ui.can('walk') ? 'Walk through it as the animal does' : bench.unreadable ? 'Repair the text first' : 'Repair the errors first', keys: 'F5' }"
        @click="ui.run('walk')"
      >
        Walk
      </Button>
    </div>
  </header>
</template>

<style scoped>
.bar { container-type: inline-size; grid-area: bar; display: flex; align-items: center; min-width: 0; height: var(--bar); border-bottom: 1px solid var(--rule); background: var(--page); -webkit-app-region: drag; }
.bar.is-framed { padding-right: var(--window-buttons); }
/* The bar moves the window, its buttons do not: those inside the parts, too, such as the file menu's */
.bar :deep(button) { -webkit-app-region: no-drag; }
.bar__file { display: flex; align-items: center; flex: none; width: max(var(--contents), 240px); padding: 0 10px 0 calc(var(--gutter) - 8px); }
.file { display: flex; flex: 0 1 auto; min-width: 0; }
.file :deep(.menu-button) { flex: 0 1 auto; min-width: 0; color: var(--ink-3); }
.file__words { display: flex; min-width: 0; }
/* The ending gives way wholly before the name loses a letter */
.file__name { flex: none; max-width: 100%; font-weight: var(--medium); color: var(--ink); }
.file__unsaved { flex: none; width: 6px; height: 6px; border-radius: 3px; background: var(--ink); }
.workspaces { display: flex; align-self: stretch; padding-left: 8px; }
.workspace { position: relative; padding: 0 12px; color: var(--ink-3); }
.workspace:hover { color: var(--ink); }
.workspace:disabled { color: var(--tick); }
.workspace.is-current { color: var(--ink); font-weight: var(--medium); }
.workspace.is-current::after { content: ''; position: absolute; left: 12px; right: 12px; bottom: -1px; height: 2px; background: var(--ink); }
.bar__end { display: flex; align-items: center; gap: 8px; margin-left: auto; padding-right: 12px; }
.checks { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: var(--radius-m); color: var(--ink-2); white-space: nowrap; }
.checks:hover, .checks[aria-pressed="true"] { background: var(--wash); }
.checks__number { display: none; }
@container (max-width: 900px) {
  .checks__words { display: none; }
  .checks__number { display: inline; }
}
.checks.is-warned .icon { color: var(--yellow); }
.checks.is-bad .icon { color: var(--red); }
.checks.is-good { color: var(--ink-3); }
.checks.is-good .icon { color: var(--green); }
.checks.is-checking .icon { opacity: 0.5; }
</style>
