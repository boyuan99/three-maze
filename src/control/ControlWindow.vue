<script setup lang="ts">
// The control window (address /): the bar, the session in a band above the pages that are not about it, and one of three pages. It holds the link
// to the backend, whichever page is shown, and all that the pages share (control.ts).
import { computed, onBeforeUnmount, provide, watchEffect } from 'vue'
import '../ui/base.css'
import './window.css'
import { attachWindow } from './attach.ts'
import { CONTROL, createControl } from './control.ts'
import ExperimentsPage from './ExperimentsPage.vue'
import { createKeyboard, KEYBOARD } from './keyboard.ts'
import Message from './parts/Message.vue'
import Band from './serial/Band.vue'
import SerialPage from './serial/SerialPage.vue'
import { useGivenScene } from './session/scene.ts'
import { SHOWN } from './session/shown.ts'
import Bar from './shell/Bar.vue'
import Guard from './shell/Guard.vue'
import KeyList from './shell/KeyList.vue'
import { createTheme } from './shell/theme.ts'

const control = createControl(), { view, session, isOn, isRunning, isRehearsal, title, now, size, tell } = control, scenes = useGivenScene()
const keyboard = createKeyboard(() => isRehearsal.value && isRunning.value)
provide(KEYBOARD, keyboard)
provide(CONTROL, control)
provide(SHOWN, { session, isRunning, now, view, size, tell, scene: computed(() => session.value && scenes.of(session.value)), trackChanges: () => control.store.trackChanges })
const theme = createTheme()

control.store.connect()
// Some parts measure their words: once more when the letters are there
void Promise.all(['400 13px Geist', '500 13px Geist', '400 13px "Geist Mono"'].map(font => document.fonts.load(font))).then(control.onResize)

/** The session stands above the serial monitor as long as it goes on; so does the valve that may be open, also at rest */
const hasBand = computed(() => view.page !== 'experiments' && (isOn.value || view.valveOpen))
const PAGES = { serial: SerialPage, experiments: ExperimentsPage }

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
    <!-- The pages stay alive while another one is shown: to build the live view anew disturbs the process that also draws the stimulus -->
    <Guard what="page" :again="`${view.page} ${session?.state} ${session?.status.sessionId}`">
      <KeepAlive><component :is="PAGES[view.page]" /></KeepAlive>
    </Guard>
    <KeyList v-if="control.isKeyListOpen.value" @close="control.isKeyListOpen.value = false" />
    <Message :text="control.message.value" />
  </div>
</template>
