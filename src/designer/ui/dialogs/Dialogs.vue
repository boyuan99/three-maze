<script setup lang="ts">
// The dialog that is open, if any (bench.dialog, src/designer/app/workbench.ts).
import type { Component } from 'vue'
import { useDesigner } from '../context.ts'
import DeleteDialog from '../look/DeleteDialog.vue'
import ArrayDialog from './ArrayDialog.vue'
import GeneratorDialog from './GeneratorDialog.vue'
import ImportNotesDialog from './ImportNotesDialog.vue'
import PatternDialog from './PatternDialog.vue'
import ShortcutsDialog from './ShortcutsDialog.vue'
import SkyDialog from './SkyDialog.vue'
import SwitchDialog from './SwitchDialog.vue'

const { bench } = useDesigner()
const DIALOGS: Record<string, Component> = {
  new: GeneratorDialog, generator: GeneratorDialog, array: ArrayDialog, pattern: PatternDialog, switch: SwitchDialog, sky: SkyDialog,
  shortcuts: ShortcutsDialog, 'import-notes': ImportNotesDialog, 'delete-material': DeleteDialog,
}
</script>

<template>
  <!-- Another dialog, or the same one about something else, starts afresh -->
  <component :is="DIALOGS[bench.dialog.name]" v-if="bench.dialog" :key="JSON.stringify(bench.dialog)" />
</template>
