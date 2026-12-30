<script setup lang="ts">
// Which rig file the sessions of v1 run with, by the name that it gives itself. It is chosen once for all of them. Those that were chosen before are
// offered again, and the simulated rig that comes with the program.
import { computed } from 'vue'
import { fileOf, folderOf } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import { useControl } from '../control.ts'
import { useShelf } from './shelf.ts'

const { rig } = useControl().rest, { showFile } = useShelf()
const items = computed((): MenuItem[] => [
  { title: 'The rig of all experiments of the scene designer' },
  ...rig.files.value.map((file): MenuItem => ({ label: fileOf(file).replace(/\.json$/i, ''), hint: folderOf(file), on: file === rig.now.value?.path, run: () => { void rig.choose(file) } })),
  'rule',
  { label: 'Choose another file', icon: 'folder-open', run: () => { void rig.choose() } },
  { label: 'Show its file', icon: 'file', disabled: !rig.now.value, run: () => { void showFile(rig.now.value!.path) } }
])
</script>

<template>
  <span class="rig">
    <MenuButton :items="items" words label="The rig file" data-key="rig" data-keeps-focus><span class="clip">{{ rig.now.value?.name ?? 'Choose the rig file' }}</span><Icon name="caret-down" :size="10" /></MenuButton>
  </span>
</template>

<style scoped>
.rig { display: flex; flex: 0 1 auto; min-width: 60px; margin: 0 -8px 0 auto; }
.rig :deep(.menu-button) { flex: 0 1 auto; min-width: 0; height: 25px; font-size: var(--text-body); line-height: 25px; letter-spacing: 0; }
</style>
