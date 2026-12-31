const { contextBridge, ipcRenderer, webUtils } = require('electron')

console.log('Preload: Script starting')

/** Calls take(what) for every message of a channel; gives a function that ends it */
const listen = (channel, take) => {
  const heard = (_, what) => take(what)
  ipcRenderer.on(channel, heard)
  return () => { ipcRenderer.removeListener(channel, heard) }
}

// "Control window only": any other window or page gets null or false, and nothing happens
contextBridge.exposeInMainWorld('electron', {
  // ---- scenes, sessions and rehearsals (electron/sceneWindows.cjs) ----

  // Opens the window of a scene: { config, basePath?, experimentFile?, rehearsal?, settings?, subject? }. Resolves to
  // { isOpen, why }, where `why` is '' or a sentence that says why it is not open. `settings` are values for those that
  // the experiment offers, { NAME: value }, and hold from its first trial on; without them it begins as its file says.
  // `subject` is what was said of the animal of a session, by the fields of schema/subject-v1.schema.json, or null if
  // nobody said which one it is. While the window of a session or a rehearsal is open, no other opens. Control window only
  //
  // For an experiment of v1 it gets { design: <path>, hash, subject, settings? } instead. It then resolves once the session
  // runs, some ten seconds later: until then `why` says what has kept it from running, such as a setting beyond its
  // limits, and no window is left. `settings` are by the ids of their variables. { design, rehearsal: true, settings? }
  // rehearses it: it has no `subject`, needs no rig file, and resolves in the same way. A frame clock that has failed its
  // check ends a session before its first sample, and the program
  // asks whether it is to run all the same; with allowFailedClock: true a person has said so before, and with false the
  // page asks. A rehearsal goes on with it
  openScene: (id, given) => ipcRenderer.invoke('open-scene', id, given),
  // What the open window of a session or a rehearsal was given when it opened, and the size of its page in CSS
  // pixels: { id, experimentFile, rehearsal, config, basePath, settings, size: { width, height } }, or null. For a session
  // of v1 `config` is null, and `design` is there: { path, name, worlds, hash, content, basePath, eyeHeight }, with the
  // text of the file that runs, and where its images lie; `seed`, if this session has drawn one of its own for its
  // trials; and `settings`, if any were chosen for the start. Control window only
  shownScene: () => ipcRenderer.invoke('shown-scene'),
  // Closes the window of a session or a rehearsal; resolves, once it is gone, to whether it was open. A session of v1,
  // or its start, is ended first, and nothing of it is left then. Control window only
  closeStimulusWindow: (experimentFile) => ipcRenderer.invoke('close-stimulus-window', experimentFile),
  // On one screen the control window or the scene designer can lie over the stimulus, and then the animal sees that
  // window. The first brings the stimulus to the front and tells whether there is one. The second calls take(isCovered,
  // how) at every change and gives a function that ends it: take(true, 'covered') when one of them lies over the
  // stimulus, take(true, 'minimised') when somebody has minimised that, on whichever screen, and take(false, null) when
  // the animal sees it again. A minimised window draws one frame a second or none, so the ball hardly moves the animal.
  // Control window only
  showStimulus: () => ipcRenderer.invoke('show-stimulus'),
  onStimulusCovered: (take) => {
    let isOver = false
    const tell = (how) => take(how !== null, how)
    const end = listen('stimulus-covered', tell)
    ipcRenderer.invoke('how-stimulus-is-covered').then(how => { if (how && !isOver) tell(how) })
    return () => { isOver = true; end() }
  },
  // Whether any scene window is open: { open }. No thumbnail is drawn meanwhile (src/thumbnails.ts)
  getSceneWindowState: () => ipcRenderer.invoke('get-scene-window-state'),
  onSceneWindowsChanged: (take) => listen('scene-windows-changed', take),
  // What the page of a scene window shows: { sceneName, config, experimentFile, settings }; for the backend `rig`, what is
  // chosen for this computer by the names of an experiment of v0.3, if anything is (electron/rigChoice.cjs), and `animal`,
  // what was said of the animal of a session, if it has one; and for a session of v1 `v1`, the settings of its scene
  // (src/scenes/v1/experimentScene.ts). The page of that says so if it cannot show it. The page of a session of v0.3 says
  // when the backend has begun it: from then on its animal is one that has run
  getSceneConfig: () => ipcRenderer.invoke('get-scene-config'),
  refuseScene: (why) => ipcRenderer.send('scene-refused', why),
  sessionBegan: () => ipcRenderer.send('session-began'),

  // ---- the backend ----

  getWsPort: () => ipcRenderer.invoke('get-ws-port'),
  // For watching a session and stepping in (src/stores/session.js). Control window only
  getOperatorToken: () => ipcRenderer.invoke('get-operator-token'),

  // ---- the rig and the sessions of v1 (electron/rig.cjs, electron/v1Session.cjs) ----

  // The rig file that a person has chosen: { path, name, isSimulated, devices: [{ name, role, what }], dataRoot, folder:
  // { isThere, canWrite, freeBytes }, picture: { eyeHeight, displayMode, displayDelayUs }, water: { limits, flushMs,
  // points, date } or null without a valve, roomNeeded, canChoose, inFile, problems }, or null if none is. `problems` are
  // sentences, each with its place in the file; with one the file cannot be used, and the rest may be missing. All is as it
  // holds with what is chosen for this computer: `canChoose` says what of that the rig has, `inFile` what stands in the
  // file in the place of something chosen, both by the names { dataFolder, ballPort, waterOutput }. chooseRig() asks for
  // another file and resolves to the one that is chosen then; chooseRig(path) takes one of those that getRigFiles() has,
  // which were chosen before, without asking. onRigChanged calls take(rig) when a look has found something new, and
  // gives a function that ends it. Control window only
  getRig: () => ipcRenderer.invoke('get-rig'),
  getRigFiles: () => ipcRenderer.invoke('get-rig-files'),
  chooseRig: (file) => ipcRenderer.invoke('choose-rig', file),
  onRigChanged: (take) => listen('rig-changed', take),
  // What is chosen for this computer in the place of what the experiments and the rig files say (electron/rigChoice.cjs):
  // { dataFolder, ballPort, waterOutput, constants }, each null for as in the file; `constants` has those that are chosen
  // by the names of an experiment of v0.3, { PORT, DATA_DIR, DAQ_DEVICE, DAQ_CHANNEL }, as describe() takes them.
  // chooseForRig('ballPort', 'COM12') takes a text as somebody has typed it, or null for as in the file. It resolves to
  // { isDone, why, choice }: why it cannot be that, such as while a session is on, or, if it is done, that the disk did not
  // take it. chooseDataFolder() asks a person for the folder; `why` is '' if none was chosen. Control window only
  getRigChoice: () => ipcRenderer.invoke('get-rig-choice'),
  chooseForRig: (what, text) => ipcRenderer.invoke('choose-for-rig', what, text),
  chooseDataFolder: () => ipcRenderer.invoke('choose-data-folder'),
  // Opens the valve of that rig once for so many ms while no session is on, so that water fills its line: nobody may be at
  // the spout (electron/flush.cjs). Resolves once it is closed, to { outcome, ms, why, mayBeOpen }. outcome: 'done',
  // 'truncated' if it was closed early, 'refused' if it was not opened, 'failed', or 'unresolved', when nobody can say what
  // came of it; ms: for how long it was open, or null; why: a sentence, '' for one that is done; mayBeOpen: nobody has said
  // that the valve is closed. No session starts meanwhile. stopFlush() closes the valve at once. Control window only
  flushLine: (ms) => ipcRenderer.invoke('flush-line', ms),
  stopFlush: () => ipcRenderer.invoke('stop-flush'),
  // Tests a valve while no session is on (electron/valveTest.cjs): { valve, output, volts, ms, pulses, everyMs } gives so many
  // pulses of ms, one every everyMs. valve: 'rig', that of the chosen rig file; 'output', that on `output`, such as Dev1/ao0,
  // which `volts` open; 'simulated', which gives no water. Nobody may be at the spout. Resolves once it is closed, to
  // { outcome, why, mayBeOpen, given, isCut, openMs, leastMs, meanMs, mostMs, timing } as threemaze/runtime/valve_test.py has them.
  // No session, rehearsal or flush starts meanwhile. stopValveTest() closes the valve at once. Control window only
  testValve: (asked) => ipcRenderer.invoke('test-valve', asked),
  stopValveTest: () => ipcRenderer.invoke('stop-valve-test'),
  // What a flush or a test says meanwhile: take({ what: 'flush' or 'test', ... }) with { pulse, isOpen, given, ... } just before
  // and behind each pulse of a test, and { isClosing: true } when the program that had opened the valve is gone without a
  // word, or could not close it, and another one is closing it. Gives a function that ends it. Control window only
  onValve: (take) => listen('valve-news', take),
  // What the page of the test keeps on this computer, any object: its fields, and what was weighed. Control window only
  getValveTest: () => ipcRenderer.invoke('get-valve-test'),
  keepValveTest: (what) => ipcRenderer.invoke('keep-valve-test', what),
  // The rig runtime of the session: take({ url, token, sessionId, experiment, folder, animal }) once one has begun, also
  // if it began before this page, and take(null) when it has gone. `folder`: that of its data; `animal`: which one it is,
  // or null if nobody has said it. Whoever has the token can open the valve: it is for the hello of this page alone.
  // Gives a function that ends it. Control window only
  onRuntime: (take) => {
    let isOver = false
    const tell = async (isFirst) => {
      const runtime = await ipcRenderer.invoke('get-runtime')
      if (!isOver && (runtime || !isFirst)) take(runtime)
    }
    const end = listen('runtime-changed', () => tell(false))
    tell(true)
    return () => { isOver = true; end() }
  },

  // The animals that have run (electron/animals.cjs): { animals: [{ subject, ranAt }], typed }, the last one first, each
  // as it was described then. `typed` is what keepTypedAnimal() was given last for the next session, any object, and null
  // once a session with an animal runs. Control window only
  getAnimals: () => ipcRenderer.invoke('get-animals'),
  keepTypedAnimal: (typed) => ipcRenderer.invoke('keep-typed-animal', typed),
  // The screen of the stimulus is black after a session of v1, if no window of the program is on it, until the next
  // stimulus is shown (electron/blackScreen.cjs). onBlackScreen calls take(id) with the id of the screen that is black, or
  // null, at once and at every change, and gives a function that ends it. freeScreen() gives it free. Control window only
  onBlackScreen: (take) => {
    let isTold = false
    const end = listen('black-screen', (id) => { isTold = true; take(id) })
    ipcRenderer.invoke('get-black-screen').then(id => { if (!isTold) take(id) })
    return () => { isTold = true; end() }
  },
  freeScreen: () => ipcRenderer.invoke('free-screen'),

  // ---- the window of Look (electron/lookWindow.cjs) ----

  // Looks round a maze or a world of an experiment of v1 in a window of its own, or shows another one in the window that is
  // open: { name, aspect } with { maze } or with { design: { content, basePath }, worlds, world, eyeHeight? }. aspect: how
  // many times as wide as high the screen of the animal is. Resolves to { isOpen, why }: while a session or a rehearsal is
  // on it opens nothing. Control window only
  openLook: (what) => ipcRenderer.invoke('open-look', what),
  // For the page of that window: calls take(what) at once and whenever something else is looked at. Gives a function that
  // ends it
  onLook: (take) => {
    let isTold = false
    const end = listen('look-changed', (what) => { isTold = true; take(what) })
    ipcRenderer.invoke('get-look').then(what => { if (!isTold) take(what) })
    return () => { isTold = true; end() }
  },
  // The page of that window closes it, as its X does
  closeLook: () => ipcRenderer.send('close-look'),

  // ---- the window of the results (electron/resultsWindow.cjs) ----

  // Shows the results of a session or a rehearsal that is over in a window of its own, or in the one that is open: `given`
  // is a text and `told` what can change of it (src/console/results.ts). As long as a stimulus is there the window waits,
  // and it goes when the next one comes. isAsked: true if a person has pressed something for it, who then has the keyboard
  // there. Resolves to whether the window is there or will come. tellResults() says what has changed of it since, and with
  // `given` also what else there is of it by now. Control window only
  openResults: (given, told, isAsked) => ipcRenderer.invoke('open-results', given, told, isAsked),
  tellResults: (told, given) => ipcRenderer.send('tell-results', told, given),
  // For the page of the control window: take() when the window has gone, and answer(sessionId, note) for a note that somebody
  // has written there, which resolves to '' once it is kept, or to why it is not. Each gives a function that ends it
  onResultsClosed: (take) => listen('results-closed', () => take()),
  onSaidInResults: (answer) => listen('results-say', async ({ id, sessionId, note }) => ipcRenderer.send('results-said', id, await answer(sessionId, note))),
  // For the page of that window: calls take({ given, told }) at once and for another session, and take({ told }) when only
  // that has changed. Gives a function that ends it
  onResults: (take) => {
    let isTold = false
    const end = listen('results-changed', (what) => {
      if (isTold || what.given) take(what)
      isTold ||= what.given !== undefined
    })
    ipcRenderer.invoke('get-results').then(what => { if (!isTold && what) take(what); isTold = true })
    return () => { isTold = true; end() }
  },
  // The page of that window keeps a note with the record of its session: '' if it is kept, else why not, or false if nobody
  // has answered
  sayInResults: (sessionId, note) => ipcRenderer.invoke('say-in-results', sessionId, note),
  // The page of that window closes it, as its X does. That of the control window can close it, too
  closeResults: () => ipcRenderer.send('close-results'),

  // ---- screens (electron/screens.cjs) ----

  // [{ id, name, isPrimary, isOwn, bounds, displayFrequency, scaleFactor, pixels: { width, height } }]. isOwn: the
  // one that this window is on. onDisplaysChanged calls take(displays) in the control window when one comes, goes or
  // changes and when the window has moved to another one, and gives a function that ends it
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  onDisplaysChanged: (take) => listen('displays-changed', take),
  // The one on which a stimulus would open now
  stimulusDisplay: () => ipcRenderer.invoke('stimulus-display'),
  // The id of the one that a person has chosen for it, or null. Setting it is for the control window only
  getPreferredDisplay: () => ipcRenderer.invoke('get-preferred-display'),
  setPreferredDisplay: (id) => ipcRenderer.send('set-preferred-display', id),
  getWindowDisplayInfo: () => ipcRenderer.invoke('get-window-display-info'),

  // ---- experiments and mazes (electron/experiments.cjs) ----

  // All of them as their files are now: { experiments: [{ file, about, maze, hash, isFalling, problem? }],
  // mazes: [{ name, content, basePath, hash, problem? }] }. `maze` is null if the file names none. What cannot be read
  // has the hash '', and `problem` is a sentence that says why. And those of v1 (electron/designs.cjs): designs:
  // [{ file, path, isShipped, name, about, worlds: [name], initialWorld, hash, look, content, basePath, problem }], where
  // `problem` is '' for one that can run, and `look` is another one also when one of its images has changed
  getLibrary: () => ipcRenderer.invoke('get-library'),
  // Puts a file of the scene designer on the list, by its path, or takes it off; what ships with the program stays.
  // Resolves to { isDone, why }. Control window only, but the scene designer can add one, too
  // chooseDesigns() asks a person for such files and resolves to their paths. onDesignSaved calls take(path) when the
  // scene designer has saved one, whether it is on the list or not, and gives a function that ends it
  chooseDesigns: () => ipcRenderer.invoke('choose-designs'),
  onDesignSaved: (take) => listen('design-saved', take),
  addDesign: (file) => ipcRenderer.invoke('add-design', file),
  removeDesign: (file) => ipcRenderer.invoke('remove-design', file),
  // Opens 'experiments' or 'mazes', with one of them selected if it is named: the file of an experiment, or a maze.
  // Resolves to whether it was opened. Control window only
  openFolder: (which, name) => ipcRenderer.invoke('open-folder', which, name),
  selectMazeFile: () => ipcRenderer.invoke('select-maze-file'),

  // ---- what is kept from one start to the next (electron/stores.cjs) ----

  storeCustomScene: (sceneData) => ipcRenderer.invoke('store-custom-scene', sceneData),
  getStoredScenes: () => ipcRenderer.invoke('get-stored-scenes'),
  deleteStoredScene: (sceneId) => ipcRenderer.invoke('delete-stored-scene', sceneId),
  storeControlFile: (sceneId, controlFileData) => ipcRenderer.invoke('store-control-file', sceneId, controlFileData),
  getStoredControlFiles: () => ipcRenderer.invoke('get-stored-control-files'),
  deleteControlFile: (sceneId) => ipcRenderer.invoke('delete-control-file', sceneId),
  getThumbnails: (keys) => ipcRenderer.invoke('get-thumbnails', keys),
  storeThumbnail: (key, dataUrl) => ipcRenderer.invoke('store-thumbnail', key, dataUrl),
  // The records of past sessions, all of them, the newest first (electron/records.cjs). Asking for them fails if another
  // program goes on holding one of their files. Of a record only `sessionId` (a string) and `startedAt` (ms) are looked
  // at; one with the same sessionId is replaced. Keeping one resolves to true when it is on the disk, to false if it is
  // not, for example because it has more than 100 000 letters as JSON, and to null for one that was deleted meanwhile. It
  // goes as JSON, whose length the main process knows before it does anything with it. Control window only
  getSessionRecords: () => ipcRenderer.invoke('get-session-records'),
  keepSessionRecord: async (record) => ipcRenderer.invoke('keep-session-record', JSON.stringify(record)),
  // What a person says of some records, by their sessions: { note?, animal?, isArchived? }. It stands under `added` in the
  // record, and keepSessionRecord() neither changes nor loses it. '' and false take it back. Resolves to whether all of it
  // is on the disk. Control window only
  addToSessionRecords: (ids, what) => ipcRenderer.invoke('add-to-session-records', ids, what),
  // Deletes rehearsals: their files go to the recycle bin and their records off the list (electron/discard.cjs). Resolves to
  // [{ sessionId, isGone, files, why }]: `files` is how many went there, and `why` is '' or says in words why one is still
  // there, or its files. Control window only
  discardRehearsals: (ids) => ipcRenderer.invoke('discard-rehearsals', ids),
  // Shows a file in its folder, one of a session or that from which a maze was imported; resolves to whether it is
  // there. Control window and that of the results only
  showSessionFile: (file) => ipcRenderer.invoke('show-session-file', file),
  // Sentences about files of the program that were damaged and have been put aside since it started. Control window only
  getStoreProblems: () => ipcRenderer.invoke('get-store-problems'),

  // ---- the control window itself (electron/controlWindow.cjs) ----

  // 'system', 'light' or 'dark': what prefers-color-scheme says in every window. Setting it is for the control window
  // and the scene designer only
  getTheme: () => ipcRenderer.invoke('get-theme'),
  setTheme: (theme) => ipcRenderer.invoke('set-theme', theme),
  // Flashes the button in the task bar, which stays lit until the window has the focus. Control window only
  askAttention: (on) => ipcRenderer.invoke('ask-attention', on),
  // While the window of a session or a rehearsal is open, the X calls take() instead of closing the control window, at
  // every press. If nobody listens or take() throws, the main process asks a question of its own after 2 s.
  // closeWindow() closes the window, and that of the session before it if it is still open. Control window only
  onCloseAsked: (take) => listen('close-asked', () => {
    take()
    ipcRenderer.send('close-asked-heard')
  }),
  closeWindow: () => ipcRenderer.invoke('close-window'),

  // The scene designer (docs/scene-designer.md): opens its window, with { file: <path> } an experiment in it, with
  // { file, walk: true } that in walk mode, and with { maze } the maze of this name of public/mazes; and gives its page
  // the file handlers of electron/designer.cjs. Each of these resolves to { ok: true, value } or { ok: false, error }
  openDesigner: (options) => ipcRenderer.invoke('open-designer', options),
  designer: {
    open: () => ipcRenderer.invoke('designer:open'),
    openPath: (file) => ipcRenderer.invoke('designer:open-path', file),
    pathOfDropped: (file) => webUtils.getPathForFile(file),
    save: (request) => ipcRenderer.invoke('designer:save', request),
    saveAs: (request) => ipcRenderer.invoke('designer:save-as', request),
    readAsset: (file, relative) => ipcRenderer.invoke('designer:asset-read', file, relative),
    chooseAssets: (options) => ipcRenderer.invoke('designer:asset-choose', options),
    exportV0: (request) => ipcRenderer.invoke('designer:export-v0', request),
    saveDrawing: (request) => ipcRenderer.invoke('designer:save-drawing', request),
    recent: () => ipcRenderer.invoke('designer:recent'),
    addRecent: (entry) => ipcRenderer.invoke('designer:recent-add', entry),
    removeRecent: (file) => ipcRenderer.invoke('designer:recent-remove', file),
    writeDraft: (id, draft) => ipcRenderer.invoke('designer:draft-write', id, draft),
    removeDraft: (id) => ipcRenderer.invoke('designer:draft-remove', id),
    drafts: () => ipcRenderer.invoke('designer:draft-list'),
    setState: (state) => ipcRenderer.invoke('designer:state', state),
    setTheme: (dark) => ipcRenderer.send('designer:theme', dark),
    setScale: (factor) => ipcRenderer.invoke('designer:scale', factor),
    onOpenFile: (callback) => { ipcRenderer.on('designer:open-file', (_, file, options) => callback(file, options)) },
    onSettle: (callback) => {
      ipcRenderer.on('designer:settle', () => callback().finally(() => ipcRenderer.send('designer:settled')))
    },
    onSaveForClosing: (callback) => {
      ipcRenderer.on('designer:save-for-closing', async () => {
        let saved = false
        try {
          saved = await callback()
        } finally {
          ipcRenderer.send('designer:saved-for-closing', saved === true)
        }
      })
    }
  }
})

console.log('Preload: Script initialized')