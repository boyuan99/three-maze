<script setup lang="ts">
// The bar at the top, which is also the title bar of the window: the pages, the way to the scene designer, the list of keys, and how
// the window looks. It moves the window; the system draws its own three buttons over the right end.
import { computed } from 'vue'
import { KEYS } from '../../console/keys.ts'
import type { Theme } from '../../electron.d.ts'
import Icon from '../../ui/parts/Icon.vue'
import IconButton from '../../ui/parts/IconButton.vue'
import MenuButton from '../../ui/parts/MenuButton.vue'
import { vTip } from '../../ui/tip.ts'
import { useControl } from '../control.ts'
import { useSerialPort } from '../serial/port.ts'
import type { ThemeChoice } from './theme.ts'

const props = defineProps<{ theme: ThemeChoice }>()
const control = useControl(), { view, isBusy } = control, serial = useSerialPort()

const PAGES = [{ id: 'experiments', label: 'Experiments' }, { id: 'serial', label: 'Serial monitor' }] as const
const THEMES: Array<{ value: Theme, label: string }> = [{ value: 'system', label: 'As the system' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]
const themes = computed(() => THEMES.map(({ value, label }) => ({ label, on: props.theme.chosen.value === value, run: () => props.theme.choose(value) })))
</script>

<template>
  <header class="bar">
    <span class="bar__name"><img src="../../ui/three-maze.svg" alt="" width="20" height="20" draggable="false">three-maze</span>
    <nav class="pages" aria-label="Pages">
      <button
        v-for="{ id, label } in PAGES" :key="id" v-tip="{ text: label, keys: KEYS[id] }" type="button" class="pages__one" :class="{ 'is-current': view.page === id }"
        :aria-current="view.page === id ? 'page' : undefined" :data-key="`page ${id}`" @click="control.goTo(id)"
      >
        {{ label }}<i v-if="id === 'serial' && serial.isOpen" class="pages__dot" role="img" aria-label="its port is open" />
      </button>
      <button
        v-tip="isBusy ? 'The stimulus comes first: this works again after the session' : 'Build and change mazes, in a window of its own'" type="button" class="pages__one" :class="{ 'is-off': isBusy }"
        :aria-disabled="isBusy || undefined" data-key="designer" @click="control.openDesigner()"
      >
        Scene designer<Icon name="arrow-square-out" :size="14" />
      </button>
    </nav>
    <span class="push" />
    <IconButton icon="keyboard" label="Which key does what" :keys="KEYS.help" data-key="keys" @click="control.isKeyListOpen.value = true" />
    <MenuButton :items="themes" label="Light, dark or as the system" icon="circle-half" data-key="theme-menu" />
  </header>
</template>

<style scoped>
.bar { display: flex; align-items: center; flex: none; height: var(--bar); padding: 0 calc(var(--window-buttons) + 8px) 0 var(--edge); border-bottom: 1px solid var(--rule); -webkit-app-region: drag; }
.bar :deep(button) { -webkit-app-region: no-drag; }
.bar__name { display: flex; align-items: center; gap: 8px; margin-right: 16px; font-size: var(--text-lead); font-weight: var(--semibold); letter-spacing: -0.01em; color: var(--ink); }
.pages { display: flex; align-self: stretch; }
.pages__one { position: relative; display: flex; align-items: center; gap: 7px; padding: 0 12px; color: var(--ink-3); white-space: nowrap; }
.pages__one:hover { color: var(--ink); }
.pages__one:focus-visible { outline-offset: -3px; }
.pages__one.is-off { color: var(--tick); }
.pages__one.is-current { color: var(--ink); font-weight: var(--medium); }
.pages__one.is-current::after { content: ''; position: absolute; left: 12px; right: 12px; bottom: -1px; height: 2px; background: var(--ink); }
.pages__dot { width: 6px; height: 6px; border-radius: 3px; background: var(--ink); }
</style>
