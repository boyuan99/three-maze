<script setup lang="ts">
// The control window (address /): the bar, the session in a band above the serial monitor, and one of two pages. It holds the link
// to the backend, whichever page is shown, and all that the pages share (control.ts).
import { computed, onBeforeUnmount, provide, watchEffect } from 'vue'
import '../ui/base.css'
import './window.css'
import { attachWindow } from './attach.ts'
import { CONTROL, createControl } from './control.ts'
import ExperimentsPage from './ExperimentsPage.vue'
import { createKeyboard, KEYBOARD } from './keyboard.ts'
import LookPage from './rest/LookPage.vue'
import Band from './serial/Band.vue'
import SerialPage from './serial/SerialPage.vue'
import Bar from './shell/Bar.vue'
import Guard from './shell/Guard.vue'
import KeyList from './shell/KeyList.vue'
import { createTheme } from './shell/theme.ts'

const control = createControl(), { view, session, isOn, isRunning, isRehearsal, title, message } = control
const keyboard = createKeyboard(() => isRehearsal.value && isRunning.value)
provide(KEYBOARD, keyboard)
provide(CONTROL, control)
const theme = createTheme()

control.store.connect()
// Some parts measure their words: once more when the letters are there
void Promise.all(['400 13px Geist', '500 13px Geist', '400 13px "Geist Mono"'].map(font => document.fonts.load(font))).then(control.onResize)

/** The session stands above the serial monitor as long as it goes on; so does the valve that may be open, also at rest */
const hasBand = computed(() => view.page === 'serial' && (isOn.value || view.valveOpen))
const page = computed(() => view.look ? 'look' : view.page)
const PAGES = { look: LookPage, serial: SerialPage, experiments: ExperimentsPage }

watchEffect(() => { document.title = title.value })
watchEffect(() => { document.documentElement.toggleAttribute('data-deaf', isRunning.value && !view.hasKeyboard) })
const ends = [keyboard.listen(window), attachWindow(control, keyboard)]
onBeforeUnmount(() => {
  for (const end of ends) end()
  document.documentElement.removeAttribute('data-deaf')
  void control.store.disconnect()
})
defineExpose({ control, theme })
</script>

<template>
  <div class="notebook control">
    <Bar :theme="theme" />
    <Guard v-if="hasBand" what="band" :again="session?.state"><Band /></Guard>
    <!-- The two pages stay alive while the other one is shown: to build the live view anew disturbs the process that also draws the stimulus -->
    <Guard what="page" :again="`${page} ${session?.state} ${session?.status.sessionId}`">
      <KeepAlive :include="['ExperimentsPage', 'SerialPage']"><component :is="PAGES[page]" /></KeepAlive>
    </Guard>
    <KeyList v-if="control.isKeyListOpen.value" @close="control.isKeyListOpen.value = false" />
    <p v-if="message" class="message" role="status">{{ message }}</p>
  </div>
</template>

<style scoped>
.message {
  position: fixed; z-index: 70; left: 50%; bottom: 20px; max-width: min(560px, calc(100vw - 48px)); padding: 6px 14px; border: 1px solid var(--rule-firm); border-radius: var(--radius-m);
  background: var(--plate); color: var(--ink); box-shadow: var(--shadow); transform: translateX(-50%);
}
</style>
