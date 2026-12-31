<template>
  <div class="scene-container" :class="{ rehearsal }">
    <canvas ref="canvas"></canvas>

    <div v-if="error" class="error-overlay">
      <div class="error-content">
        <h3>Error</h3>
        <p>{{ error }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
// The stimulus window of a Python experiment: the maze as the animal sees it, and nothing else. Only an error is
// written over it: why no session begins, or what the backend could not do during one. This stays there, though the
// session may go on. What the operator wants to know of a running session, the control window gets from the backend.
//
// The backend can black out the window: its message `display` with { blank: true } counts from the next frame on,
// { blank: false } shows the maze again. Its answer to the window's `connect`, `connected`, has the same field, for a
// window that opens while the stimulus is blanked. The window is black until that answer is there. In a black
// window all else goes on: the physics, the positions sent to the backend and the check of the frame clock.
//
// The maze is built and drawn by src/console/mazeScene.ts, as everywhere in the control window, and the animal's body
// moves by src/console/body.ts.
//
// Comments and documents that cite lines of this file mean the file at commit 4310070
import { ref, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { createV0Renderer, placeV0Camera } from '@/compat/v0/index.ts'
import { createBody } from '@/console/body.ts'
import { attachDrive } from '@/console/drive.js'
import { loadMaze } from '@/console/mazeScene.ts'
import { createMouseLook } from '@/rehearsal/mouseLook.ts'
import { MinimalBackendClient } from '@/services/MinimalBackendClient'
import { FrameClockMonitor } from '@/utils/frameClock.js'

const route = useRoute()
const canvas = ref(null)
const error = ref(null)
const experimentFile = ref(null)
// A rehearsal is the same experiment without ball and valve (backend/src/rehearsal.py): keys and mouse move the animal
// here. The main process puts it into the address (electron/sceneWindows.cjs, open-scene)
const rehearsal = 'rehearsal' in route.query
let settings = null  // with which the experiment is to begin, { NAME: value }; without any, with those of its file
let rig = null  // what is chosen for this computer in the place of its port, its folder and its output (electron/rigChoice.cjs)
let animal = null  // what was said of it before the start, for the backend; null if nobody has
let isActive = true

let maze = null
let renderer = null
let body = null
let theta = 0 // the animal's heading

const backendClient = new MinimalBackendClient()

// Whether the backend runs the experiment of this window. Only then are samples answered: a window that was refused gets
// those of the experiment that runs, and with a second answer to each its trials would count twice
let isRegistered = false

// Whether the window is black. null, black too, until the backend has said which
let blank = null

let serialData = null  // the newest sample, until a frame takes it
let lastSeq  // its number
let pendingSerialData = null  // the sample that a frame has taken, until it is answered
let resetTo = null  // where the backend puts the animal next

// Only in a rehearsal, once the backend has said that it is one: what draws the heading that the mouse wants, ahead of the ball
// (src/rehearsal/mouseLook.ts), and the heading that the backend has said last. Of that nothing is lost, although a frame takes the
// newest sample only
let look = null
let heading = null

// The window is black until the backend answers. After this long without an answer it says why
const SILENT_BACKEND_MS = 5000

// Experiment registration opens the serial port and waits for the firmware, so allow longer than the default
const EXPERIMENT_REGISTER_TIMEOUT_MS = 30000

let stopDriving = null  // in a rehearsal, ends what keys and mouse do

// Frame-clock self-check: the VR gain depends on the frame rate (see utils/frameClock.js)
const frameClock = new FrameClockMonitor()
let windowDisplay = null             // display the scene window is on (refresh rate, primary flag)
let lastClockKinds = null            // warning kinds last written to the console

let isPictureLost = false  // as the backend knows it

// Animation loop
function animate(tRaf) {
  if (!isActive) return

  requestAnimationFrame(animate)
  const clockReport = frameClock.addFrame(tRaf, windowDisplay)
  if (clockReport) reportFrameClock(clockReport)

  // === 1. The newest sample ===
  // Its velocity is one in the maze: the backend has worked it out with the heading that the sample leads to
  if (serialData) {
    const data = serialData
    serialData = null
    if (data.velocity) body.run(data.velocity)
    theta += data.deltaTheta ?? 0
    pendingSerialData = data
  }

  // === 2. A reset by the backend ===
  if (resetTo) {
    body.put(resetTo)
    theta = resetTo.theta
    resetTo = null
    // No answer to a sample from before the reset: its position could end another trial
    pendingSerialData = null
  }
  if (look) theta = heading ?? theta

  // === 3. The body moves, and the eye with it ===
  body.step()
  const { x, y, z } = body.place
  placeV0Camera(maze.rig, { x, y, z }, look ? look.heading({ yaw: theta, seq: lastSeq }) : theta)

  // === 4. The answer: where the sample has led the animal ===
  if (pendingSerialData && isRegistered && backendClient.connected) {
    backendClient.send('position_update', { seq: pendingSerialData.seq, x, y, z, theta })
    pendingSerialData = null
  }

  // === 5. The picture ===
  renderer.render(maze.scene, maze.camera)
  // Blanked: black over the finished picture. The maze is drawn all the same, so that a frame costs what it always
  // does: the frame clock's reports stay true, and the first picture shown waits for no shader and no texture
  if (blank !== false) {
    renderer.setClearColor(0x000000) // each time: in a maze with a sky the shadows leave white as the clear colour
    renderer.clear()
  }

  // Without its graphics context the window is black, while positions, trials and water go on: the operator has to hear of it
  const isLost = renderer.getContext().isContextLost()
  if (isLost !== isPictureLost && backendClient.connected) {
    backendClient.send('renderer_status', { picture: isLost ? 'lost' : 'shown' })
    isPictureLost = isLost
  }
}

// Log frame-clock warnings and send every window's numbers to the backend, which keeps them
// with the session data
function reportFrameClock(report) {
  const kinds = report.warnings.map(warning => warning.kind)
  const texts = report.warnings.map(warning => warning.text)

  // Only when the set of warnings changes
  if (kinds.join(',') !== lastClockKinds) {
    lastClockKinds = kinds.join(',')
    texts.forEach(text => console.warn('[Frame clock]', text))
  }

  if (!isRegistered || !backendClient.connected) return
  try {
    backendClient.send('renderer_status', {
      level: kinds.length ? 'warning' : 'info',
      kinds,
      message: kinds.length ? texts.join(' | ') : `Frame clock OK: ${report.effectiveHz.toFixed(2)} Hz`,
      details: {
        effectiveHz: report.effectiveHz,
        vsyncHz: report.vsyncHz,
        vrGain: report.gain,
        droppedFrames: report.droppedFrames,
        medianMs: report.medianMs,
        p5Ms: report.p5Ms,
        p95Ms: report.p95Ms,
        maxMs: report.maxMs,
        displayHz: windowDisplay?.displayFrequency ?? null,
        isPrimaryDisplay: windowDisplay?.isPrimary ?? null
      }
    })
  } catch (err) {
    console.error('Failed to report frame clock:', err)
  }
}

function handleSerialData(data) {
  // Every experiment numbers its samples from 1, and the window hears its own from the first one on: this is one of the
  // experiment that has run until now, whose window is gone
  if (!isRegistered && lastSeq === undefined && data.seq > 1) return
  // And this one is of the next experiment, in another window
  if (isRegistered && data.seq <= lastSeq) {
    isRegistered = false
    backendClient.off('serial_data', handleSerialData)
    return
  }
  lastSeq = data.seq
  serialData = data
  if (!look) return
  heading = data.heading
  look.heard({ seq: data.seq, turned: 0, rolled: data.look, gain: data.held ? 0 : 1 })
}

function handlePositionConfirm(data) {
  if (data.action !== 'set') return
  resetTo = data
  heading = data.theta
}

function onWindowResize() {
  maze.camera.aspect = window.innerWidth / window.innerHeight
  maze.camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
}

onMounted(async () => {
  console.log('========== PythonCustomScene: Component mounting ==========')

  if (!canvas.value) return

  try {
    // Get scene configuration
    let sceneConfig = null
    const sceneId = route.params.id
    console.log('PythonCustomScene: Scene ID:', sceneId)

    if (window.electron) {
      const data = await window.electron.getSceneConfig()
      console.log('PythonCustomScene: Received data for:', data?.sceneName)  // and not all of it: no log has anything of the animal

      if (data && data.config) {
        sceneConfig = data.config
        experimentFile.value = data.experimentFile
        settings = data.settings
        rig = data.rig
        animal = data.animal
      }
    }

    if (!sceneConfig) {
      error.value = 'Scene configuration not found'
      return
    }
    console.log('PythonCustomScene: Scene:', sceneConfig.name, '-', sceneConfig.description)

    maze = await loadMaze(sceneConfig, window.innerWidth / window.innerHeight)
    const sky = maze.missing.find(({ kind }) => kind === 'skybox')
    // No session without it: the sky is part of the stimulus, and it lights the maze
    if (sky) throw new Error(`The image of the sky, ${sky.path}, cannot be loaded: ${sky.why}`)
    for (const line of maze.diagnostics) console.warn(line)  // an image that is missing, or a shape that there is not

    // Display info for the frame-clock check (not available outside Electron)
    try {
      windowDisplay = await window.electron?.getWindowDisplayInfo?.() ?? null
    } catch (err) {
      console.warn('Could not query the display info:', err)
    }

    body = await createBody(sceneConfig)
    if (!isActive) return body.free()  // the page was left meanwhile, and its canvas is gone
    renderer = createV0Renderer({ canvas: canvas.value, width: window.innerWidth, height: window.innerHeight })

    window.addEventListener('resize', onWindowResize)
    onWindowResize()  // the size can have changed while the maze was loading

    // Start animation loop
    animate()
    console.log('PythonCustomScene: Animation loop started')

    // Connect to Python backend. One that hangs takes the connection without a word, and may still answer later
    try {
      const silence = setTimeout(() => { error.value = 'The Python backend does not answer' }, SILENT_BACKEND_MS)
      await backendClient.connect().finally(() => clearTimeout(silence))
      error.value = null
      console.log('PythonCustomScene: Connected to backend')

      // Set up event listeners
      backendClient.on('serial_data', handleSerialData)
      backendClient.on('position_confirm', handlePositionConfirm)
      backendClient.on('connected', (data) => { blank ??= data.blank === true })  // `display` may be there first
      backendClient.on('display', (data) => { blank = data.blank === true })
      backendClient.on('error', (data) => {
        console.error('[ERROR] Backend error:', data)
        error.value = `Backend error: ${data.message || JSON.stringify(data)}`
      })

      // Register (load) experiment if specified. Wait for the reply: if loading fails
      // (missing file, busy serial port, missing data folder...) the session must not look like it is running
      if (experimentFile.value) {
        if (rehearsal) document.title = `Rehearsal: ${experimentFile.value}`  // in the task bar too
        let begun
        try {
          begun = await backendClient.request('experiment_register', {
            filename: experimentFile.value,
            // The backend refuses what is not allowed
            config: { ...(Object.keys(settings ?? {}).length > 0 && { settings }), ...(rig && { rig }), ...(animal && { animal }) },
            rehearsal
          }, EXPERIMENT_REGISTER_TIMEOUT_MS)
        } catch (err) {
          console.error('[ERROR] Failed to register experiment:', err.message)
          error.value = `Failed to load experiment: ${err.message}`
          // A window without an experiment moves nobody
          backendClient.off('serial_data', handleSerialData)
          if (err.code === 'TIMEOUT') {
            // The backend may still finish loading the experiment and start it behind the error
            // message: stop it as soon as the late reply arrives (it comes as a plain event)
            const stopLateExperiment = (data) => {
              if (data?.filename !== experimentFile.value) return
              backendClient.off('experiment_registered', stopLateExperiment)
              try {
                backendClient.send('experiment_stop', {})
              } catch (stopErr) {
                console.error('[ERROR] Failed to stop the late experiment:', stopErr)
              }
            }
            backendClient.on('experiment_registered', stopLateExperiment)
          }
          return
        }
        if (rehearsal) {
          if (!begun.state?.rehearsal) {
            // The backend of an older three-maze, which knows no rehearsals: the valve can open in what has begun
            backendClient.off('serial_data', handleSerialData)
            backendClient.send('experiment_stop', {})
            error.value = 'Failed to load experiment: This backend cannot rehearse, and has begun a session. It was ' +
              'stopped. Another three-maze may be open: close that one'
            return
          }
          look = createMouseLook()
          const send = (data) => { if (backendClient.connected) backendClient.send('drive', data) }
          stopDriving = attachDrive(window, send, { mouse: canvas.value, look })
        }
        isRegistered = true
        window.electron?.sessionBegan?.()
      }

      // Start experiment (just notification, actual start happens in register)
      await backendClient.send('experiment_start', {})
    } catch (err) {
      console.error('PythonCustomScene: Backend connection error:', err)
      error.value = 'Failed to connect to Python backend: ' + err.message
    }

  } catch (err) {
    console.error('PythonCustomScene: Error in setup:', err)
    error.value = err.message
  }
})

onUnmounted(() => {
  isActive = false

  window.removeEventListener('resize', onWindowResize)
  stopDriving?.()

  if (backendClient.connected) {
    // Its own experiment only: another window's may be running
    if (isRegistered) backendClient.send('experiment_unregister', {})
    backendClient.disconnect()
  }
  if (renderer) {
    renderer.dispose()
    renderer.forceContextLoss()
    body.free()
  }
})
</script>

<style scoped>
.scene-container {
  width: 100vw;
  height: 100vh;
  position: relative;
  overflow: hidden;
  background: black;
  cursor: none;
}

/* In a rehearsal a person moves the animal and needs the pointer. While the page holds it, the browser hides it */
.scene-container.rehearsal {
  cursor: default;
}

canvas {
  width: 100%;
  height: 100%;
}

.error-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
  cursor: default;
}

.error-content {
  background: #ff4444;
  padding: 20px;
  border-radius: 8px;
  color: white;
  text-align: center;
}
</style>
