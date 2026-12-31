<script setup>
// The v1 experiment scene (plan item MOT-12; ADR-0003 1a, 1b, 1c): a shell of a canvas, the render
// host and the end screen around ./experimentScene.ts. The motion worker owns the sample socket and
// runs the task; this window only draws what the worker posts. No Vue reactivity on the frame or
// message path: the only reactive state is the screen shown over the stimulus, which is set when the
// scene or the worker fails or the session ends. No cursor and nothing else over the stimulus
// (ADR-0003 1b). Only in a rehearsal there is a pointer: nobody but a person looks on, who can move the animal here as in
// the control window (src/console/drive.js).
//
// Electron's main process opens a window for every session (electron/v1Session.cjs), which so has a graphics
// context and a clock of its own, and gives it what it shows. What keeps the scene from joining the session, such as
// an image that is missing or an animal that would start in a wall, it tells the main process, too, which then ends
// the session: the rig runtime would wait for this scene in vain. After that the runtime hears it over the link.
//
// Without a main process, as in tests, the settings are in the address: #/v1/experiment
// ?link=ws://127.0.0.1:<port>&session=<id>&experiment=<path>&displayMode=latest|smooth. <path> is that of an
// .experiment.json file from the root of the app, with any number of worlds; the session must begin in the
// world the file begins in. In the place of experiment=<path>, maze=<name> opens a v0 maze of public/mazes.
// The display mode has no default (owner decision D17); optional are, for an experiment, what this session has of its
// own: seed=<n>, that of its trials, and settings=<JSON>, those with which it is to start, such as {"rewardMs": 50}; and
// world=<id>, eyeHeight=<units> and displayDelayUs=<µs>. The address is read once: another one in the same window
// changes nothing.
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import { endScreen } from './endScreen.ts'
import { sceneConfigFromQuery, startExperimentScene } from './experimentScene.ts'

const route = useRoute()
const canvas = ref(null)
// An EndScreen (./endScreen.ts), or null while there is something to show
const screen = shallowRef(null)
let scene = null
let resizeObserver = null
let unmounted = false
let hasJoined = false
const isRehearsal = ref(false)
/** In a rehearsal, ends what keys and mouse do */
let stopDriving = null

function canvasSize() {
  const element = canvas.value
  return [Math.max(1, element.clientWidth), Math.max(1, element.clientHeight)]
}

onMounted(async () => {
  try {
    const given = await window.electron?.getSceneConfig?.()
    const config = given?.v1 ?? sceneConfigFromQuery(route.query)
    const [width, height] = canvasSize()
    // The display the window is on (its refresh rate for the ready report); none outside Electron
    const display = await window.electron?.getWindowDisplayInfo?.() ?? null
    const started = await startExperimentScene({
      canvas: canvas.value,
      config,
      width,
      height,
      pixelRatio: window.devicePixelRatio,
      display,
      scheduler: {
        request: callback => requestAnimationFrame(callback),
        cancel: handle => cancelAnimationFrame(handle)
      },
      onStatus: (status) => {
        hasJoined ||= status.state === 'running'
        if (status.state === 'fault' && !hasJoined) window.electron?.refuseScene?.(status.reason)
        // A worker that was told to stop says so once more: the screen that is there stays
        screen.value = endScreen(status, config.session) ?? screen.value
      }
    })
    if (unmounted) {
      started.stop()
      return
    }
    scene = started
    resizeObserver = new ResizeObserver(() => {
      const [w, h] = canvasSize()
      scene?.resize(w, h, window.devicePixelRatio)
    })
    resizeObserver.observe(canvas.value)
    if (config.rehearsal) await steer(config)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    screen.value = { kind: 'error', title: 'The session cannot start', message }
    window.electron?.refuseScene?.(message)
  }
})

async function steer({ experiment }) {
  isRehearsal.value = true
  document.title = `Rehearsal: ${experiment}` // in the task bar, too
  const { attachDrive } = await import('@/console/drive.js')
  if (!unmounted) stopDriving = attachDrive(window, parts => scene?.drive(parts), { mouse: canvas.value, look: scene.look })
}

function leave(reason) {
  unmounted = true
  stopDriving?.()
  resizeObserver?.disconnect()
  scene?.stop(reason)
  scene = null
}
// A window that is closed unmounts nothing: the scene goes with its page. Without this the rig runtime would
// not hear why, nor get the last frames
const onPageHide = () => leave('its window was closed or reloaded')
onMounted(() => window.addEventListener('pagehide', onPageHide))
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', onPageHide)
  leave()
})
</script>

<template>
  <div class="experiment-scene" :class="{ rehearsal: isRehearsal }">
    <canvas ref="canvas" class="stimulus"></canvas>
    <div v-if="screen" class="scene-screen" :class="screen.kind">
      <div class="screen-content">
        <h3>{{ screen.title }}</h3>
        <p>{{ screen.message }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.experiment-scene {
  width: 100vw;
  height: 100vh;
  position: relative;
  overflow: hidden;
  background: #000;
  cursor: none;
}

/* While the page holds the pointer, the browser hides it */
.experiment-scene.rehearsal {
  cursor: default;
}

.stimulus {
  display: block;
  width: 100%;
  height: 100%;
}

.scene-screen {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
  cursor: default;
}

.screen-content h3 {
  margin-bottom: 8px;
}

.screen-content p {
  white-space: pre-line; /* one line each: the errors of an experiment file, what to do next */
}

.screen-content {
  padding: 20px;
  border-radius: 8px;
  color: white;
  text-align: center;
  max-width: 60vw;
}

.error .screen-content {
  background: #ff4444;
}

.ended .screen-content {
  background: #333;
}
</style>
