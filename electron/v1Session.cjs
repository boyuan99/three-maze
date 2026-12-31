'use strict'
// A session of v1, from the press on Run until nothing is left of it: the rig file and the experiment are read, a rig
// runtime of its own starts (electron/runtime.cjs), is told which animal it is, and arms the rig, and only then the
// stimulus window opens. What goes wrong before the animal moves is the answer to whoever has pressed.
//
// The runtime owns the session. Whoever or whatever ends it, a person, the program that quits, a window that shows
// nothing any more, tells the runtime, which closes the valve and the files and writes down who it was. The window is
// closed when the session is over: one that goes first is a picture that was lost (protocol/v1/SPEC.md, R5). Its screen
// is black by then and stays so (blackScreen.cjs), whatever has become of the session.
//
// A rehearsal goes the same way, with a runtime that simulates every device of the rig (threemaze/runtime/rehearsal.py). There
// is no animal: nobody is asked for one, its screen need not stay black, and a frame clock that fails is told and stops nothing.
// It runs on any computer, so it needs no rig file: without one that can be used it has the simulated rig that ships.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { randomInt } = require('crypto')
const os = require('os')
const path = require('path')

/** How long a stimulus window may take from its opening to the first sample, ms: its pictures, its shaders, and 5 s of its frame clock */
const START_MS = 60_000
/** For the record: the page of the stimulus knows nothing of it */
const COVERED = 'three-maze: a window of three-maze covers the stimulus from now on'
/** How long the window of a session that is over may take to close, ms. Its page may hang */
const CLOSE_MS = 3000

/** What the runtime says of a session that did not begin because of the frame clock (threemaze/runtime/process.py) */
const isOfTheClock = (why) => /frame clock/.test(why) && /self-test/.test(why)

/**
 * Why the rig was not armed, for a person. A path has no slashes when it comes over the link (protocol/v1/SPEC.md, E3),
 * and a mistake of the disk is that of the data folder: what is wrong with a device the runtime says in its own words
 */
function whyNotArmed (why, folder) {
  const [, ofTheDisk] = /^arming failed: \[(?:WinError|Errno) \d+\] ([^:]*)/.exec(why) ?? []
  return ofTheDisk ? `the data folder ${folder} cannot be written: ${ofTheDisk}. Another one can be chosen on the page of the experiment, beside Data`
    : why.replace(folder.replace(/[\\/]/g, ' '), folder)
}

const sentence = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}${/[.!?]$/.test(words) ? '' : '.'}`

const given = new Set()
/** The name of a new session, and of the folder of its data: as the runtime would name it (threemaze/record/session_dir.py) */
function newSessionId (rig) {
  const at = new Date(), [year, ...others] = [at.getFullYear(), at.getMonth() + 1, at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()]
  const [month, day, ...time] = others.map(part => String(part).padStart(2, '0'))
  const name = `ses-${year}${month}${day}T${time.join('')}_rig-${rig}`
  let id = name
  for (let n = 2; given.has(id); n++) id = `${name}-${n}` // of the same second
  given.add(id)
  return id
}

/**
 *   rig               electron/rig.cjs
 *   rigOptions()      what is chosen for this computer in the place of the rig file's (electron/rigChoice.cjs)
 *   designs           electron/designs.cjs
 *   start(options)    starts a rig runtime (electron/runtime.cjs)
 *   python()          { interpreter, detached }
 *   animals           electron/animals.cjs
 *   rigInfo           electron/rigInfo.cjs
 *   handover          electron/handover.cjs
 *   black             electron/blackScreen.cjs
 *   openStimulus(id, given)   opens a stimulus window, by the rules of electron/sceneWindows.cjs; gives the window
 *   onOver()          one is over, or its start, and nothing of it is left
 *   setPriority(pid, priority)   os.setPriority
 *   pageUrl(route)    the address of a page of the renderer
 */
function createV1Session ({
  app, ipcMain, dialog, powerMonitor, screen, screens, rig, rigOptions, designs, start, python, checkout, animals, rigInfo, handover, black, openStimulus, setPriority,
  onOver = () => {}, pageUrl, controlWindow, isControlPage
}) {
  /**
   * The one that there is, until its runtime and its window are gone: { id, file, isRehearsal, runtime, window, display, told }, with
   * endedBy, why somebody wants it to end; question, the one that is asked; isOver, and released, which waits until it is
   * gone
   */
  let own = null
  /** A window of three-maze lies over the stimulus */
  let isCovered = false

  /** To the page of the control window. The token does not go with it: the page asks for it, and is looked at then */
  const tell = () => controlWindow()?.webContents.send('runtime-changed')

  // ---- the start ----

  /** The animal is not to see the desktop of Windows, neither before its window has gone nor after that. No end waits for this in vain */
  const darken = async ({ display, isRehearsal }) => {
    if (display && !isRehearsal) await black.cover(display).catch(error => console.error('The screen of the stimulus is not black:', error))
  }
  /** Ends the session because the animal does not see it any more */
  function lose (mine, why) {
    mine.runtime?.end('abort', why)
    darken(mine)
  }

  function openWindow (mine, design, { url, rig: { picture } }, sessionId) {
    const { eyeHeight, displayMode, displayDelayUs } = picture
    // What is this session's own: all that compile the file for it have to have the same. A seed where the file wants
    // another order of trials every time, as short as those of the scene designer, since people write it down; and what
    // the operator has chosen for its settings
    const ofItsOwn = {
      ...design.hasOwnSeed && { seed: randomInt(1, 100_000_000) },
      ...Object.keys(design.settings).length > 0 && { settings: design.settings }
    }
    const window = mine.window = openStimulus(mine.id, {
      experimentFile: design.file,
      basePath: design.basePath,
      rehearsal: mine.isRehearsal,
      design: { path: design.path, name: design.name, worlds: design.worlds, hash: design.hash, content: design.content, basePath: design.basePath, eyeHeight, ...ofItsOwn },
      // The settings of the scene (ExperimentSceneConfig in src/scenes/v1/experimentScene.ts)
      v1: {
        link: url, session: sessionId, experiment: design.file, given: { bytes: design.bytes, base: design.basePath }, ...ofItsOwn,
        eyeHeight, displayMode, ...displayDelayUs === null ? {} : { displayDelayUs }, ...mine.isRehearsal && { rehearsal: true }
      }
    })
    mine.display = screens.screenOf(window)
    const onRemoved = (event, { id }) => { if (id === mine.display.id) lose(mine, 'the screen of the stimulus has gone') }
    screen.on('display-removed', onRemoved)
    window.on('closed', () => screen.removeListener('display-removed', onRemoved))
    window.on('minimize', () => lose(mine, 'the stimulus window was minimised'))
    window.on('hide', () => lose(mine, 'the stimulus window was hidden'))
    window.on('close', () => lose(mine, 'the stimulus window was closed'))
    window.webContents.on('render-process-gone', (event, { reason }) => lose(mine, `the page of the stimulus window has died (${reason})`))
    window.loadURL(pageUrl('v1/experiment'))
      .catch(error => lose(mine, `the page of the stimulus window could not be loaded (${error.code ?? error.message})`))
  }

  /** Starts the runtime, and resolves when its link listens. By then it has read what it was told in files, and these are gone */
  async function launch (mine, options, subject) {
    try {
      const subjectFile = subject && await handover.give('subject', subject).catch(({ code }) => {
        throw new Error(`The rig runtime could not be told which animal it is (${code}). Is the disk full on which three-maze keeps its files?`)
      })
      // No session is to fail for this: its record says then that nobody said it
      const info = await rigInfo.read(), rigInfoFile = info && await handover.give('rig-info', info).catch(() => null)
      if (mine.endedBy) throw new Error(mine.endedBy)
      mine.runtime = start({ ...options, subjectFile, rigInfoFile })
      return await mine.runtime.listening
    } finally {
      await handover.clear()
    }
  }

  /**
   * While a session runs, two processes come before ordinary programs, as the runtime does (threemaze/core/priority.py):
   * that of the stimulus, whose worker moves the animal, and that of the network, through which the worker talks with the
   * runtime. On a computer with much else to do they got no processor for some tenths of a second now and then, and the
   * picture stood still meanwhile. The network is that of all windows, so it goes back to its place at the end
   */
  function comeFirst (window) {
    if (process.platform !== 'win32' || window.isDestroyed()) return // elsewhere the administrator alone may
    const { PRIORITY_ABOVE_NORMAL, PRIORITY_NORMAL } = os.constants.priority
    const network = app.getAppMetrics().find(({ serviceName }) => serviceName === 'network.mojom.NetworkService')?.pid
    const set = (pid, priority) => {
      if (!pid) return // nobody's would be that of this process
      try { setPriority(pid, priority) } catch (error) { console.warn('A priority stays as it is:', error) }
    }
    set(network, PRIORITY_ABOVE_NORMAL)
    set(window.webContents.getOSProcessId(), PRIORITY_ABOVE_NORMAL)
    window.once('closed', () => set(network, PRIORITY_NORMAL))
  }

  /** The rig file that is chosen, as rig.look() has it. A rehearsal needs none, and `insteadOf` is one that it cannot have */
  async function rigFor ({ isRehearsal }) {
    const chosen = await rig.look()
    return isRehearsal && (!chosen || chosen.problems.length) ? { ...rig.simulated, insteadOf: chosen?.path } : chosen
  }

  /** Resolves once the session runs. Else it fails and says why, and something of it may be left */
  async function begin (mine, { design: file, hash, settings = {}, subject = null }, allowFailedClock) {
    const [chosen, design] = await Promise.all([rigFor(mine), designs.open(file, settings)])
    if (!chosen) throw new Error('No rig file is chosen. It says where the ball, the valve and the data are. The file sim.json in the folder rigs is that of a simulated rig.')
    if (chosen.problems.length) throw new Error(`The rig file ${chosen.name} cannot be used. ${chosen.problems.map(sentence).join(' ')}`)
    if (design.problem) throw new Error(`The experiment ${design.name} cannot run. ${sentence(design.problem)}`)
    if (hash && design.hash !== hash) throw new Error('The experiment file was changed a moment ago. This page has it as it is now.')
    const sessionId = newSessionId(chosen.name)
    // What the runtime has read counts: the file may have been changed since
    const listening = await launch(mine, {
      python: python(), checkout, rig: chosen.path, rigOptions: rigOptions(), experiment: design.id, experimentFile: design.path, world: design.initialWorld, sessionId, allowFailedClock,
      rehearsal: mine.isRehearsal
    }, subject)
    const { runtime } = mine
    if (listening.rig.problems.length) throw new Error(`The rig file ${chosen.name} cannot be used. ${listening.rig.problems.map(sentence).join(' ')}`)
    mine.told = { url: listening.url, token: runtime.token, sessionId, experiment: design.id, folder: path.join(listening.rig.dataRoot, sessionId), animal: subject?.id ?? null }
    tell()
    await runtime.reaches('armed').catch(({ message }) => { throw new Error(whyNotArmed(message, listening.rig.dataRoot)) })
    // The runtime finishes a step that has begun before it hears of the end
    if (mine.endedBy) throw new Error(mine.endedBy)
    openWindow(mine, design, listening, sessionId)
    const late = setTimeout(() => lose(mine, `the stimulus window was not ready within ${START_MS / 1000} s`), START_MS)
    await runtime.reaches('running').finally(() => clearTimeout(late))
    mine.runs = true // before that the runtime takes no note
    if (isCovered && !mine.isRehearsal) runtime.note(COVERED)
    if (chosen.insteadOf) runtime.note(`three-maze: ${chosen.insteadOf} cannot be used, so this rehearsal has the simulated rig that comes with the program`)
    comeFirst(mine.window) // it is shown by now: Chromium sets the priority itself when that changes
  }

  /** A person may want to try an experiment out on a PC whose screen keeps no time. That is asked, never assumed */
  async function mayRunAllTheSame (mine, why) {
    mine.question = new AbortController()
    const { response } = await dialog.showMessageBox(controlWindow(), {
      signal: mine.question.signal,
      type: 'warning',
      title: 'three-maze',
      message: 'The frames of the stimulus do not keep time.',
      detail: `${sentence(why)} The session has ended before its first sample.\n\n` +
        'With an animal, do not run it so: wake up the screen of the stimulus, make it the main one, and start again. ' +
        'To try the experiment out, on a PC in the office for example, it can run all the same. Its record will say so.',
      buttons: ['Do not run', 'Run all the same'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    mine.question = null
    return response === 1
  }

  /**
   * Runs an experiment, or says why not: { isOpen, why }. hash: that of the file which stands on the page; as another one
   * it does not start, since its water could be another. settings: with what it is to start, by the ids of the variables
   * that the experiment offers as settings. subject: what was said of the animal (schema/subject-v1.schema.json), or
   * null: then the record says that nobody said which one it was. allowFailedClock: true if a person has said already
   * that it is to run all the same, false if nobody is to be asked: then that is the answer. rehearsal: it is one, and has
   * no animal
   */
  async function open (id, given) {
    const { design: file, allowFailedClock = null } = given, isRehearsal = Boolean(given.rehearsal), subject = isRehearsal ? null : given.subject ?? null
    if (subject !== null && typeof subject.id !== 'string') return { isOpen: false, why: 'What was said of the animal does not say which one it is.' }
    const released = Promise.withResolvers()
    const mine = own = { id, file: path.basename(file), isRehearsal, released: released.promise }
    const release = async () => {
      mine.isOver = true
      await clear(mine)
      own = null
      released.resolve()
      onOver()
    }
    for (let isAllowed = allowFailedClock === true; ; isAllowed = true) {
      const why = await begin(mine, { ...given, subject }, isAllowed).then(() => '', ({ message }) => message)
      if (!why) {
        if (subject) await animals.ran(subject)
        mine.runtime.over.then(release)
        return { isOpen: true, why: '' }
      }
      await clear(mine, why)
      const isAsked = allowFailedClock === null && !isAllowed && !mine.endedBy && isOfTheClock(why)
      if (isAsked && await mayRunAllTheSame(mine, why) && !mine.endedBy) continue
      await release()
      return { isOpen: false, why: sentence(mine.endedBy ?? why) }
    }
  }

  // ---- the end ----

  function closed (window) {
    if (!window || window.isDestroyed()) return
    return new Promise(resolve => {
      const late = setTimeout(() => window.destroy(), CLOSE_MS)
      window.once('closed', () => {
        clearTimeout(late)
        resolve()
      })
      window.close()
    })
  }

  /** Ends its runtime, with this reason for a session that is not over yet, waits until it is, and closes its window */
  async function clear (mine, why = 'the session is over') {
    const { runtime, window } = mine
    if (!runtime) return
    runtime.end('shutdown', why)
    await runtime.over
    await darken(mine)
    await closed(window)
    await runtime.gone
    Object.assign(mine, { runtime: null, window: null, display: null, told: null })
    tell()
  }

  /**
   * Ends the session, or its start, for the reason that its record will have: 'shutdown' if somebody wants that, and
   * 'abort' if the animal does not see it any more. Resolves when nothing of it is left
   */
  async function end (why, word = 'shutdown') {
    const mine = own
    if (!mine) return
    mine.endedBy ??= why
    mine.question?.abort()
    mine.runtime?.end(word, why)
    await mine.released
  }

  // The page of the stimulus notices neither: behind the lock screen of Windows its frames go on at their full rate
  powerMonitor.on('lock-screen', () => { end('the computer was locked', 'abort') })
  powerMonitor.on('suspend', () => { end('the computer went to sleep', 'abort') })

  // Its page says that it cannot show what it was given (src/scenes/v1/ExperimentScene.vue)
  ipcMain.on('scene-refused', (event, why) => {
    if (own?.window && event.sender === own.window.webContents) lose(own, `the stimulus window cannot show the experiment: ${why}`)
  })
  ipcMain.handle('get-runtime', (event) => isControlPage(event) ? own?.told ?? null : null)

  return {
    open,
    end,
    /** What the animal sees instead of the stimulus: 'covered', 'minimised', or null if it sees it again. The page of the stimulus knows nothing of it,
     *  and its frames are recorded as shown */
    seen (how) {
      isCovered = how === 'covered'
      if (own?.runs && !own.isRehearsal && how !== 'minimised') own.runtime?.note(how ? COVERED : 'three-maze: the stimulus is not covered any more')
    },
    /** Whether one is starting, running or ending */
    isOn: () => own !== null,
    isRehearsal: () => own?.isRehearsal === true,
    /** Whether it is of this file, with or without its ending: so the runtime calls it */
    isOf: (name) => own !== null && (name === own.file || `${name}.experiment.json` === own.file),
    /** While one is ending, what resolves when it is gone; else null */
    ending: () => own?.isOver || own?.endedBy ? own.released : null,
    /** Holds a quit until the session has ended */
    holdQuit () {
      app.on('before-quit', (event) => {
        if (!own) return
        event.preventDefault()
        end('the program was closed').finally(() => app.quit())
      })
    }
  }
}

module.exports = { createV1Session }
