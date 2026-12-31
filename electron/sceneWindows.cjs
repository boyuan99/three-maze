'use strict'
// The windows of the scenes. That of a session or of a rehearsal (backend/src/rehearsal.py) is the stimulus window:
// it shows the animal the maze, on a screen of its own if there is one, and nothing else. While it is open no other
// scene opens. The backend runs one experiment at a time, and what opens on the same screen would cover the maze.
// A session or a rehearsal of v1 has the same window; what else it is made of, from the press on Run on, electron/v1Session.cjs has.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { liesOver } = require('./screens.cjs')

/** What an experiment runs in is a maze from a file; the others are scenes in code (src/scenes/kinds.js), each with an address of its own */
const isFromFile = (id) => id.startsWith('serial_custom_')

/**
 *   screens           electron/screens.cjs
 *   controlWindow()   the control window, or null
 *   isControlPage(event)   whether its page asks
 *   pageUrl(route)    the address of a page of the renderer
 *   gate()            gate mode's recorder (electron/gateMode.cjs), or null
 *   keepScene(id, config)   stores a scene from a file, if that has not been done
 *   v1()              what runs the sessions of v1 (electron/v1Session.cjs), or null in a program without them
 *   isFlushing()      whether the valve is open for its line to be flushed (electron/flush.cjs)
 *   isTesting()       whether somebody tests the valve (electron/valveTest.cjs)
 *   chosenForRig()    what is chosen for this computer, by the names of an experiment of v0.3 (electron/rigChoice.cjs)
 *   onBegin()         a session or a rehearsal begins: what draws beside it, and is not needed for it, goes (sideWindow.cjs)
 *   onOver()          the stimulus of one has gone, and nothing runs any more. v1Session.cjs tells of its own
 *   onShown()         a window of a scene is seen: whatever was on its screen before has had its time (blackScreen.cjs)
 *   onSubject(subject)   a session of v0.3 has begun with this animal (electron/animals.cjs). v1Session.cjs tells of its own
 */
function createSceneWindows ({
  BrowserWindow, ipcMain, screen, powerSaveBlocker, screens, controlWindow, isControlPage, pageUrl, preload, isDevelopment, gate, keepScene,
  v1 = () => null, isFlushing = () => false, isTesting = () => false, chosenForRig = () => ({}), onBegin = () => {}, onOver = () => {}, onShown = () => {}, onSubject = () => {}
}) {
  /** The open ones by their names: { name, id, given, window, since }. What a page gets of its scene was given when it opened */
  const open = new Map()
  const isStimulus = ({ given }) => Boolean(given.experimentFile)
  /** The one of a session or a rehearsal, if it is open */
  const stimulus = () => [...open.values()].find(isStimulus)
  /** 'session' or 'rehearsal' while the window of one is open, else null. Of v1 one begins before its window opens */
  const running = () => stimulus() ? stimulus().given.rehearsal ? 'rehearsal' : 'session' : v1()?.isOn() ? v1().isRehearsal() ? 'rehearsal' : 'session' : null
  const isWithControlWindow = (window) =>
    controlWindow() !== null && screens.screenOf(controlWindow()).id === screens.screenOf(window).id

  /** Tells the control window whether a scene is open. It draws no thumbnail meanwhile (src/thumbnails.ts) */
  function tellOpen () {
    controlWindow()?.webContents.send('scene-windows-changed', open.size > 0)
  }

  // ---- whether the animal sees something else than the stimulus ----

  /**
   * The stimulus window and those that can lie over it, the control window and that of the scene designer, in the order
   * in which they came to the front: the last one lies over the others
   */
  const order = []
  const toFront = (window) => { order.push(...order.splice(order.indexOf(window), 1)) }
  /** What howCovered() has said last */
  let how = null
  /** 'covered' if one of them lies over the stimulus, 'minimised' if that is minimised, and null if the animal sees it */
  function howCovered () {
    const window = stimulus()?.window
    if (window?.isMinimized()) return 'minimised'
    if (!window?.isVisible()) return null
    const covers = (other) => other.isVisible() && !other.isMinimized() && liesOver(other.getBounds(), window.getBounds())
    return order.slice(order.indexOf(window) + 1).some(covers) ? 'covered' : null
  }
  function lookWhetherCovered () {
    if (howCovered() === how) return
    how = howCovered()
    controlWindow()?.webContents.send('stimulus-covered', how)
    v1()?.seen?.(how)
  }
  function watchFront (window) {
    order.push(window)
    window.on('focus', () => { toFront(window); lookWhetherCovered() })
    window.on('closed', () => { order.splice(order.indexOf(window), 1); lookWhetherCovered() })
    for (const change of ['move', 'resize', 'minimize', 'restore']) window.on(change, lookWhetherCovered)
  }

  // ---- opening ----

  /** How often the page has asked for the end of a session. A start that waits for the one before must not begin after that */
  let ends = 0

  /**
   * Where a PC with one screen shows the picture of a rehearsal: beside the control window, at the bottom. It has the
   * shape of the screen, since a narrower one shows less at its sides than a session. If there is hardly any room,
   * its window covers a lower corner of the control window, away from its title and menu
   */
  function besideControlWindow ({ bounds, workArea: { x, y, width, height } }) {
    const FRAME = 8 // of the window, to the left, to the right and below; above is its title bar
    const control = controlWindow()?.getBounds() ?? { x, width: 0 }
    const left = control.x - x
    const right = width - left - control.width
    const free = Math.min(Math.max(left, right), 1024)
    const own = { width: (free >= 320 ? free : Math.round(width / 3)) - 2 * FRAME }
    own.height = Math.round(own.width * bounds.height / bounds.width)
    return { ...own, x: right >= left ? x + width - own.width - FRAME : x + FRAME, y: y + height - own.height - FRAME }
  }

  function createSceneWindow (name, id, given) {
    const display = screens.forStimulus()
    const isBeside = Boolean(given.rehearsal) && screen.getAllDisplays().length === 1
    const { x, y, width, height } = isBeside ? besideControlWindow(display) : display.bounds
    const window = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: true,
      show: false,
      fullscreen: !isBeside,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload,
        // Keep rendering (and the closed loop it drives) running when the window is occluded
        backgroundThrottling: false,
        // A zoom of its own: Chromium keeps one for all windows that show pages of the same address, also for the
        // next start, so Ctrl and + in the control window would change the stimulus
        zoomMode: 'isolated'
      },
      backgroundColor: '#1a1a1a',
      titleBarStyle: 'default'
    })
    const scene = { name, id, given, window, since: Date.now() }
    // Known before its page loads: a second click on the scene finds this window instead of opening another, which
    // would count every trial and reward twice, and the page gets its configuration whenever it asks
    open.set(name, scene)
    tellOpen()

    // Keep the displays awake while a scene is shown: if the OS turns a monitor off, the stimulus goes dark and
    // Chromium falls back to a ~56.5 Hz timer-driven frame clock
    const awake = powerSaveBlocker.start('prevent-display-sleep')
    window.on('closed', () => {
      if (powerSaveBlocker.isStarted(awake)) powerSaveBlocker.stop(awake)
      open.delete(name)
      tellOpen()
      lookWhetherCovered()
      if (isStimulus(scene) && !running()) onOver()
    })

    // Gate mode: the trace starts when the page has loaded and stops when the window closes
    gate()?.watchWindow(window, 'scene')

    // The menu that Electron gives every window can close and reload it, zoom and leave the full screen, all by keys,
    // and Alt and F opens it over the maze
    window.removeMenu()
    if (isBeside) window.setContentBounds({ x, y, width, height }) // its options count title bar and edges as well
    if (isDevelopment) {
      window.webContents.on('before-input-event', (event, { type, control, shift, code }) => {
        if (type === 'keyDown' && control && shift && code === 'KeyI') window.webContents.toggleDevTools()
      })
    }

    if (isStimulus(scene)) watchFront(window)
    // A page that has died shows nothing any more, and its window would be in the way of the next start. Of a session of
    // v1 the runtime is told first (electron/v1Session.cjs)
    if (isStimulus(scene) && !given.v1) window.webContents.on('render-process-gone', () => window.destroy())
    window.once('ready-to-show', () => {
      if (isStimulus(scene)) toFront(window)
      try {
        if (!isBeside) window.setFullScreen(true)
        window.show()
      } finally {
        onShown() // in any case: what is black lies over the stimulus as long as it is there
      }
      // The keys of the console work in the control window. The stimulus had to come to the front first all the same:
      // Windows puts the task bar of a screen below a full-screen window only when that one is activated
      if (isStimulus(scene) && !isWithControlWindow(window)) controlWindow()?.focus()
    })
    return scene
  }

  const close = ({ window }) => new Promise(resolve => {
    window.once('closed', resolve)
    window.close()
  })

  /** Opens the window of a scene, or says why not: { isOpen, why } */
  async function openScene (id, given) {
    const before = v1()?.ending(), endsBefore = ends
    if (before) await before
    if (ends !== endsBefore) return { isOpen: false, why: 'The start was given up.' }
    if (running()) {
      const file = stimulus()?.given.experimentFile
      return { isOpen: false, why: file ? `The window of a ${running()} is open already (${file}). Close it first.` : 'Another session is still starting or ending.' }
    }
    // Both would open the valve. A rehearsal opens none
    if (isFlushing() && !given.rehearsal && (given.design || given.experimentFile)) {
      return { isOpen: false, why: 'The line of the valve is being flushed. Start the session when that is over.' }
    }
    if (isTesting() && (given.design || given.experimentFile)) {
      return { isOpen: false, why: `The valve is being tested. Start the ${given.rehearsal ? 'rehearsal' : 'session'} when that is over.` }
    }
    if (given.design || given.experimentFile) onBegin()
    if (given.design) return v1().open(id, given)
    // The name of a window is also its address, by which its page knows that it is a rehearsal
    const name = given.rehearsal ? `${id}?rehearsal` : id
    if (open.has(name)) {
      const { window } = open.get(name)
      if (window.isMinimized()) window.restore()
      window.focus()
      return { isOpen: true, why: '' }
    }

    // The port, the folder and the output are those that hold now, whatever the page has given
    const { window } = createSceneWindow(name, id, given.experimentFile ? { ...given, rig: chosenForRig() } : given)
    let why = ''
    window.once('close', () => { why ||= 'The window was closed before its page was loaded.' })
    const closed = new Promise(resolve => window.once('closed', resolve))
    try {
      await window.loadURL(pageUrl(`${isFromFile(id) ? 'scene/custom' : 'scene'}/${name}`))
    } catch (error) {
      if (!why) {
        console.error('The page of a scene window did not load:', error)
        why = `The page of the window could not be loaded (${error.code ?? error.message}).`
        window.close()
      }
      await closed // the next start would find it still open
      return { isOpen: false, why }
    }
    // A scene from a file was stored when it was loaded. If that failed, it is stored now. That of an experiment
    // stays in its files
    if (isFromFile(id) && !id.startsWith('serial_custom_experiment_')) {
      keepScene(id, given.config).catch(error => console.error('The scene is not kept:', error))
    }
    return { isOpen: true, why: '' }
  }

  // ---- what the pages ask ----

  ipcMain.handle('open-scene', (event, id, given) => isControlPage(event)
    ? openScene(id, given ?? {})
    : { isOpen: false, why: 'Only the control window opens scenes.' })

  // What the page of a scene window shows
  const sceneOf = (event) => [...open.values()].find(({ window }) => window.webContents === event.sender)
  ipcMain.handle('get-scene-config', (event) => {
    const scene = sceneOf(event)
    if (!scene?.given.config && !scene?.given.v1) return null
    const { config, experimentFile, settings, rig = {}, subject, v1 } = scene.given
    return {
      sceneName: scene.name, config: config ?? null, experimentFile: experimentFile || null, settings: settings ?? null,
      ...(Object.keys(rig).length > 0 && { rig }), ...(subject && { animal: subject }), ...(v1 && { v1 })
    }
  })
  // Only now is its animal one that has run: what was typed of it is there as long as a start can still fail
  ipcMain.on('session-began', (event) => {
    const { subject, rehearsal } = sceneOf(event)?.given ?? {}
    if (subject && !rehearsal) onSubject(subject)
  })

  ipcMain.handle('get-scene-window-state', () => ({ open: open.size > 0 }))

  // What the stimulus window was given, for the live view and the map of the control window. The page of a full-screen
  // window has the size of the screen. The window itself says so only while it is shown and not minimised
  ipcMain.handle('shown-scene', (event) => {
    const scene = isControlPage(event) && stimulus()
    if (!scene) return null
    const { id, window, given: { experimentFile, rehearsal, config, basePath, settings, design } } = scene
    const { width, height } = window.isFullScreen() ? screens.screenOf(window).bounds : window.getContentBounds()
    return {
      id, experimentFile, rehearsal: Boolean(rehearsal), config: config ?? null, basePath: basePath ?? null, settings: settings ?? null,
      ...(design && { design }), size: { width, height }
    }
  })

  // Closes the stimulus window of a session, by the name of its experiment file. Answers whether there was one,
  // once it is gone: only then does another open in its place
  ipcMain.handle('close-stimulus-window', async (event, experimentFile) => {
    if (isControlPage(event)) ends++
    if (isControlPage(event) && v1()?.isOf(experimentFile)) {
      await v1().end('the operator ended the session')
      return true
    }
    const scene = isControlPage(event) && stimulus()
    if (!scene || scene.given.experimentFile !== experimentFile) return false
    await close(scene)
    return true
  })

  // Brings the stimulus in front of the control window. On a screen of its own it needs no keyboard for that
  ipcMain.handle('show-stimulus', (event) => {
    const window = isControlPage(event) && stimulus()?.window
    if (!window) return false
    if (window.isMinimized()) window.restore()
    // In a rehearsal whoever wants it wants to move the animal there
    if (isWithControlWindow(window) || running() === 'rehearsal') window.focus()
    else {
      window.moveTop()
      controlWindow().focus()
    }
    return true
  })
  ipcMain.handle('how-stimulus-is-covered', (event) => isControlPage(event) ? how : null)

  return {
    openScene,
    running,
    /** Whether a record is that of the rehearsal whose window is open: of its experiment, begun since, and not over */
    isRehearsing ({ experiment, startedAt, sawEnd }) {
      const { given, since } = stimulus() ?? {}
      return Boolean(given?.rehearsal) && experiment === given.experimentFile && startedAt >= since && sawEnd !== true
    },
    /** Whether an animal, or a person in its place, looks at a stimulus */
    isShown: () => Boolean(stimulus()),
    /** Opens the window of a session of v1, which loads its page itself. Gives the window */
    openStimulus: (id, given) => createSceneWindow(id, id, given).window,
    /** Ends a session or a rehearsal with its window, for a control window that goes */
    async closeStimulus () {
      if (v1()?.isOn()) return v1().end('the control window was closed')
      const scene = stimulus()
      if (scene) await close(scene)
    },
    /** Follows whether a window lies over the stimulus: the control window, or that of the scene designer */
    watchFront
  }
}

module.exports = { createSceneWindows }
