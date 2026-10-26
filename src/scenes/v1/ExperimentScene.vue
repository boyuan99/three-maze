<script setup>
// The v1 experiment scene (plan item MOT-12; ADR-0003 1a, 1b, 1c): a shell of a canvas, the render
// host and the error screen around ./experimentScene.ts. The motion worker owns the sample socket;
// this window only draws what the worker posts. No Vue reactivity on the frame or message path: the
// only reactive state is the screen shown over the stimulus, which is set when the worker fails or
// the session ends. No cursor and nothing else over the stimulus (ADR-0003 1b).
//
// Reachable from tests only, at #/v1/experiment?link=ws://127.0.0.1:<port>&session=<id>&maze=<name>
// &displayMode=latest|smooth (no default: owner decision D17; optional: world=<id>,
// eyeHeight=<units>, displayDelayUs=<µs>), until plan item TS-19a opens it from the session entry.
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRoute } from 'vue-router'
import { sceneConfigFromQuery, startExperimentScene } from './experimentScene.ts'

const route = useRoute()
const canvas = ref(null)
// { kind: 'error' | 'ended', title, message } or null
const screen = shallowRef(null)
let scene = null
let resizeObserver = null
let unmounted = false

function canvasSize() {
  const element = canvas.value
  return [Math.max(1, element.clientWidth), Math.max(1, element.clientHeight)]
}

function onStatus(status) {
  if (status.state === 'fault') {
    screen.value = { kind: 'error', title: 'Error', message: status.reason ?? 'The motion worker stopped.' }
  } else if (status.state === 'ended') {
    screen.value = { kind: 'ended', title: 'Session ended', message: status.reason ?? '' }
  }
}

onMounted(async () => {
  try {
    const config = sceneConfigFromQuery(route.query)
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
      onStatus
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
  } catch (error) {
    screen.value = { kind: 'error', title: 'Error', message: error instanceof Error ? error.message : String(error) }
  }
})

onBeforeUnmount(() => {
  unmounted = true
  resizeObserver?.disconnect()
  scene?.stop()
  scene = null
})
</script>

<template>
  <div class="experiment-scene">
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
