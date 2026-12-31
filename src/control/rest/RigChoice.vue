<script setup lang="ts">
// Which rig file the sessions of v1 run with, by the name that it gives itself. It is chosen once for all of them: so it stands over their list, too, and
// not only beside the ball of the one that is chosen. Those that were chosen before are offered again, and the simulated rig that comes with the program.
import { computed } from 'vue'
import { fileOf, folderOf } from '../../console/words.ts'
import Icon from '../../ui/parts/Icon.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import type { MenuItem } from '../../ui/parts/menu.ts'
import { useControl } from '../control.ts'
import { useShelf } from './shelf.ts'

const props = defineProps<{
  /** Over the list, where it has to say what it is, and that none is chosen */
  ofList?: boolean
}>()
const { isOn, rest: { rig } } = useControl(), { showFile } = useShelf()
/** What is wrong with it is said over the list, whichever experiment is chosen; undefined as long as nobody has looked */
const said = computed(() => {
  const { value: its } = rig.now
  if (its === null) return { text: props.ofList ? 'No rig file' : 'Choose the rig file', tone: 'warned' }
  return its && { text: its.name, tone: its.problems.length ? 'bad' : '' }
})
const items = computed((): MenuItem[] => [
  { title: 'The rig of all experiments but those in Python' },
  ...rig.files.value.map((file): MenuItem => ({ label: fileOf(file).replace(/\.json$/i, ''), hint: folderOf(file), on: file === rig.now.value?.path, run: () => { void rig.choose(file) } })),
  'rule',
  { label: 'Choose another file', icon: 'folder-open', run: () => { void rig.choose() } },
  { label: 'Show its file', icon: 'file', disabled: !rig.now.value, run: () => { void showFile(rig.now.value!.path) } }
])
</script>

<template>
  <span v-if="!ofList || said" class="rig" :class="{ 'of-list': ofList }">
    <MenuButton :items="items" words label="The rig file" :disabled="isOn" :data-key="ofList ? 'rig-of-list' : 'rig'" data-keeps-focus>
      <template v-if="ofList && said!.tone !== 'warned'">Rig</template><span class="clip" :class="ofList && said!.tone && `is-${said!.tone}`">{{ said?.text ?? 'Choose the rig file' }}</span><Icon name="caret-down" :size="10" />
    </MenuButton>
  </span>
</template>

<style scoped>
.rig { display: flex; flex: 0 1 auto; min-width: 60px; margin: 0 -8px 0 auto; }
.rig.of-list { margin: 0; max-width: 220px; color: var(--ink-3); }
.rig.of-list .clip:not(.is-warned, .is-bad) { color: var(--ink); }
.rig :deep(.menu-button) { flex: 0 1 auto; min-width: 0; height: 25px; font-size: var(--text-body); line-height: 25px; letter-spacing: 0; }
</style>
