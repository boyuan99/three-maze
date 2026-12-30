// The frame of the window: its keys, its buttons, the end of a session, and the alarms. Each part has a name and works a page of its own;
// what it gets are the helpers of electronHands.cjs.
const BARE = { types: false }, CTRL = ['control'], SHIFTED = ['control', 'shift']
const STATE = '.voice__state', WHY = '.voice__why', RUNS = 'Running'
const byHand = ({ state }) => state('session.status.manualRewards')
const kinds = ({ state }) => state('session.events.filter(({ kind }) => ["operator", "note", "mark"].includes(kind)).length')

export default {
  async 'run, by mouse, pressed twice' (it) {
    const { open, press, text, check, focused, wait, run, count, state } = it
    await open('')
    check('ready', await text(STATE), 'Ready')
    check('the button names the screen', await text('[data-key="run"]'), /^Run on screen 2/)
    check('the page has given it no keyboard', await focused(), 'BODY')
    await press('[data-key="run"]', { times: 2 })
    check('a double press starts, it does not cancel', await text(STATE), 'Starting')
    check('and it starts once', await state('world.count("openScene")'), 1)
    check('the steps are off', await run('[...document.querySelectorAll(".step")].every(step => step.getAttribute("aria-disabled") === "true")'), true)
    check('so many', await count('.step'), n => n > 3)
    await wait(2800)
    check('runs', await text(STATE), RUNS)
    check('time goes', await text('[data-key="cell time"] .cell__value'), /^0:0[0-9]$/)
    check('the title of the window', await run('document.title'), /^Running 0:\d\d - three-maze$/)
  },
  async 'a start that is cancelled' (it) {
    const { open, press, text, check, key, wait, state, run } = it
    await open('')
    await press('[data-key="run"]')
    await wait(700)
    await key('Escape', [], BARE)
    check('Escape cancels it, and it says so', await text(STATE), 'Start cancelled')
    check('its window is closed', await state('world.shown'), null)
    await wait(600)
    check('and nothing of it comes back', await text(STATE), 'Start cancelled')
    await wait(3700)
    check('for a while', await text(STATE), 'Ready')
    // The wrong one, and the right one at once
    await run('hands.control.run()')
    await wait(400)
    await key('Escape', [], BARE)
    await run('hands.control.choose({ kind: "experiment", id: "serial_custom_experiment_hallway01_experiment.py" }), hands.control.run()')
    await wait(3500)
    check('the right one runs', [await text(STATE), await state('session.status.experiment')].join(), `${RUNS},hallway01_experiment.py`)
  },
  async 'a start that fails, and the next one' (it) {
    const { open, press, text, check, wait, state } = it
    await open('failed')
    check('why', await text(STATE), 'COM3 is in use')
    await press('[data-key="run"]')
    await wait(3000)
    check('Try again starts it, once the window with the error has gone', [await text(STATE), await state('world.count("openScene")')].join(), `${RUNS},1`)
    await open('failed')
    await press('[data-key="close-session"]')
    check('closed: its window goes, too', [await text(STATE), await state('world.shown')].join(), 'Ready,')
    await state('world.electron.openScene = undefined')
    await wait(500)
    await it.move(300, 300)
    await press('[data-key="run"]')
    await wait(100)
    check('a window that does not open is a start that failed', await text(STATE), 'It did not start')
  },
  async 'steps by key' (it) {
    const { open, key, text, check, wait, state } = it
    await open('running')
    check('by hand', await byHand(it), 2)
    await key('g')
    await wait(600)
    check('G alone gives no water', await byHand(it), 2)
    await key('g', CTRL)
    check('Ctrl G gives water', await byHand(it), 3)
    check('the step says so', await text('[data-key="water"] small'), '70 ms given')
    await wait(600)
    await key('g', CTRL, { times: 3, gap: 400 })
    check('the same press again is one dose', await byHand(it), 4)
    check('and nothing is refused', await state('view.outcomes.water?.tone ?? "good"'), 'good')
    await wait(600)
    await key('g', CTRL)
    check('after half a second it is another one', await byHand(it), 5)
    await wait(2300)
    check('the key stands there again', await text('[data-key="water"] small'), 'Ctrl G')
    await key('b')
    await wait(600)
    check('B alone does nothing', await state('session.trial.returns'), 0)
    await key('b', CTRL)
    check('Ctrl B: back to start', [await state('session.trial.returns'), await text('[data-key="back"] small')].join(), '1,at the start')
    await key('1', SHIFTED)
    check('Ctrl Shift 1: the action of the experiment', await text('[data-key="action start_probes"] small'), 'done')
    await key('m')
    check('M: a mark, at once', await text('[data-key="mark"] small'), 'mark 2')
    await key('e')
    await wait(600)
    check('E alone does not ask', await text(STATE), RUNS)
  },
  async 'a step whose answer is on its way' (it) {
    const { open, run, press, text, check, wait } = it
    await open('running')
    await run(`(() => { globalThis.said = []; const water = document.querySelector('[data-key="water"]'), note = () => said.push(water.querySelector('small').textContent + (water.ariaDisabled ? ', off' : ''))
      new MutationObserver(note).observe(water, { subtree: true, childList: true, characterData: true, attributes: true }) })()`)
    await press('[data-key="water"]', { after: 400 })
    check('does not turn grey while the valve is open', await run('[...new Set(said)].join("; ")'), '70 ms given')
    await run('(() => { hands.world.backend.session.faults.silent.push("reward") })()')
    await wait(2000)
    await press('[data-key="water"]', { after: 900 })
    check('says so when the answer takes long', await text('[data-key="water"] small'), 'waiting')
  },
  async 'pause is never missed' (it) {
    const { open, key, text, check, wait, press, hold } = it
    for (const [times, gap] of [[1, 0], [2, 120], [2, 400], [4, 200]]) {
      await open('running')
      await key('p', [], { times, gap, pause: 300 })
      check(`P ${times} times, ${gap} ms apart`, await text(STATE), /^Paused for/)
    }
    await open('running')
    await hold('p', [], 10)
    check('P held down', await text(STATE), /^Paused for/)
    await open('running')
    await key('p', [], { pause: 20 })
    await key('s')
    check('P, then S at once: paused and black', await it.state('session.status.blank'), true)
    await wait(600)
    await key('p', [], { pause: 700 })
    check('goes on, and the animal sees the maze again', [await text(STATE), await it.state('session.status.blank')].join(), `${RUNS},false`)
    await press('[data-key="pause"]', { times: 2, gap: 120 })
    check('a double click on Pause', await text(STATE), /^Paused for/)
    await open('serial-running')
    await key('p')
    check('P on the page of the serial monitor', await text('.band__voice'), /^Paused for/)
  },
  async 'no stray key or press does anything twice' (it) {
    const { open, press, key, check, wait, run, text, has, hold } = it
    await open('running')
    await hold('g', CTRL, 12)
    check('a key that is held down gives one drop', await byHand(it), 3)
    await wait(600)
    for (const [one, more] of [['water', 1], ['back', 1], ['mark', 1], ['action start_probes', 1]]) {
      const before = await kinds(it)
      await press(`[data-key="${one}"]`, { times: 2, gap: 120 })
      check(`${one}: a double click is one`, await kinds(it), before + more)
      await wait(600)
      await key('Space', [], BARE)
      await key('Enter', [], BARE)
      check('Space and Enter do not press it again', await kinds(it), before + more)
    }
    const before = await byHand(it)
    await run('document.querySelector(\'[data-key="water"]\').focus()')
    for (let i = 0; i < 3; i++) {
      await key('Enter', [], BARE)
      await wait(550)
    }
    check('reached with the Tab key, Enter gives none', await byHand(it), before)
    check('but says which key does', await text('.tip'), 'Ctrl G gives water')
    await it.later(3)
    check('for some seconds', await has('.tip'), false)
    for (const words of ['Moved the spout', 'Drops it, map v2 s p m']) {
      await open('running')
      await it.write(words)
      await wait(700)
      check(`it runs after "${words}" without a field`, [await text(STATE), await byHand(it), await it.state('session.trial.returns')].join(), `${RUNS},2,0`)
    }
  },
  async 'a note' (it) {
    const { open, key, write, value, focused, check, state, text, run, press, wait } = it
    await open('running')
    const before = await kinds(it)
    await key('n', [], BARE)
    check('N: the field has the keyboard', await focused(), 'note')
    check('the letters of the steps are faint', await run('document.documentElement.hasAttribute("data-writing")'), true)
    await write('Moved the spout. Went back')
    check('no letter of it is a command', [await kinds(it), await text(STATE)].join(), `${before},${RUNS}`)
    await key('g', CTRL)
    check('but Ctrl G gives water from here, too', await byHand(it), 3)
    check('and the note is as it was', await value('[data-key="note"]'), 'Moved the spout. Went back')
    await key('Enter', [], BARE)
    check('it is kept, and the field is left', [await state('session.events.find(({ kind }) => kind === "note").text'), await value('[data-key="note"]'), await focused()].join(), 'Moved the spout. Went back,,BODY')
    await key('n', [], BARE)
    await write('Licks')
    await press('[data-key="water"]')
    check('a press on a step leaves the caret in a note that has words', await focused(), 'note')
    await key('Escape', [], BARE)
    check('Escape leaves the field and keeps the words', [await value('[data-key="note"]'), await focused()].join(), 'Licks,BODY')
    await press('[data-key="ask-end"]')
    await wait(460)
    check('the question knows of it', await text(WHY), /The note is kept, too\./)
    await press('[data-key="end"]')
    await wait(1700)
    check('and it is the last entry', await state('session.events.find(({ kind }) => kind === "note").text'), 'Licks')
    await open('running')
    await key('n', [], BARE)
    await press('[data-key="water"]')
    check('a press on a step leaves an empty note', await focused(), 'BODY')
    await open('note-refused')
    check('a note that nobody took is back in its field', await value('[data-key="note"]'), 'Spout wiped, licks again')
  },
  async 'ending asks' (it) {
    const { open, press, key, text, check, focused, wait, run, state } = it
    await open('running')
    await press('[data-key="ask-end"]', { times: 2 })
    check('a double press asks and does not end', await text(STATE), 'End this session?')
    check('the harmless answer has the keyboard', await focused(), 'keep')
    await wait(500)
    await key('Left', [], BARE)
    check('the arrow keys go between the answers', await focused(), 'end')
    await key('Right', [], BARE)
    await key('Enter', [], BARE)
    check('Enter keeps it running', await text(STATE), RUNS)
    await key('e', CTRL)
    await wait(500)
    await key('e', CTRL)
    check('Ctrl E asks, and once more still asks', await text(STATE), 'End this session?')
    await key('g', CTRL)
    check('no step while it asks', await byHand(it), 2)
    await key('n', [], BARE)
    await key(',', CTRL)
    check('and no key leads away from it', await focused(), 'keep')
    await key('Escape', [], BARE)
    check('Escape, too, keeps it running', await text(STATE), RUNS)
    await key('e', CTRL)
    await wait(500)
    await key('e', SHIFTED)
    check('Ctrl Shift E ends it', await text(STATE), 'Ending')
    check('without a button to press again', await it.count('.voice__act button'), 0)
    await wait(1700)
    check('ended', [await text(STATE), await run('document.title'), await state('world.shown')].join(), 'Ended,Ended - three-maze,')
    check('the keyboard is on the name', await focused(), 'name')
    await key('Enter', [], BARE)
    await key('Space', [], BARE)
    check('Enter does not start the next one', await text(STATE), 'Ended')
  },
  async 'the keyboard is on the name of the page' (it) {
    const { open, key, press, text, check, focused, wait, run } = it
    for (const [name, state, words] of [['a session that ended well', 'running', /^Ended$/], ['one with something to say', 'no-valve', /^Ended, no water given$/], ['a rehearsal', 'rehearsal', /^Rehearsal ended$/]]) {
      await open(state)
      await key('e', CTRL)
      await wait(500)
      await key('e', SHIFTED)
      await wait(1700)
      check(name, [words.test(await text(STATE)), await focused()].join(), 'true,name')
      await press('[data-key="close-session"]')
      check(`${name}, closed`, [await text(STATE), await focused()].join(), 'Ready,name')
    }
    await open('running')
    await run('hands.world.closeStimulus()')
    await wait(300)
    check('one that ended by itself', [await text(STATE), await focused()].join(), /^Ended by itself at .*,name$/)
    await open('failed')
    await press('[data-key="close-session"]')
    check('a start that failed, closed', [await text(STATE), await focused()].join(), 'Ready,name')
  },
  async 'a second press at the same place starts nothing' (it) {
    const { open, press, key, at, wait, check, state, text, move } = it
    for (const [name, gap] of [['the moment it appears', 0], ['two seconds later', 2000]]) {
      await open('')
      await press('[data-key="run"]')
      await wait(3000)
      await press('[data-key="ask-end"]')
      await wait(500)
      const place = await at('[data-key="end"]')
      await press(place)
      await it.run('(async () => { while (!document.querySelector("[data-main]")) await new Promise(resolve => setTimeout(resolve, 4)) })()')
      await wait(gap)
      await press(place)
      check(name, await state('session.state'), 'ended')
    }
    check('it says why', await text('.tip'), /^This place has just been pressed/)
    await move(300, 700)
    await press('[data-main]')
    check('a pointer that has left it once can press it', await text(STATE), 'Starting')
    const cancel = await at('[data-key="cancel"]')
    await open('')
    await press(cancel, { times: 2, gap: 900 })
    check('Cancel, which comes in the place of Run', await text(STATE), 'Starting')
    await open('running')
    await press('[data-key="ask-end"]')
    const end = await at('[data-key="end"]')
    await key('Escape', [], BARE)
    await move(...end)
    await key('e', CTRL, { pause: 600 })
    await press(end)
    check('nor does End, which comes under a pointer that lies there', await text(STATE), 'End this session?')
  },
  async 'a press that the page hears of late' (it) {
    const { open, press, key, at, run, check, state, text } = it
    /** Notes when what is called so comes on the page, as globalThis.came */
    const watch = name => run(`(() => { new MutationObserver((_, me) => {
      if (!document.querySelector('[data-key="${name}"]')) return
      me.disconnect()
      globalThis.came = performance.timeOrigin + performance.now()
    }).observe(document.body, { subtree: true, childList: true }) })()`)
    await open('running')
    const place = await run('(() => { const { right, top, height } = document.querySelector(\'[data-key="pause"]\').getBoundingClientRect(); return [Math.round(right - 14), Math.round(top + height / 2)] })()')
    await watch('black')
    await press(place, { after: 600 })
    await press(place, { from: await run('came') + 200 })
    check('one that was made as Black had just come there', await state('session.status.blank'), false)
    await press(place)
    check('one that is made now', await state('session.status.blank'), true)
    await open('running')
    await watch('end')
    await key('e', CTRL, { pause: 600 })
    await key('e', SHIFTED, { from: await run('came') + 200 })
    check('nor does a key answer a question that had just come', await text(STATE), 'End this session?')
    await key('e', SHIFTED)
    check('but it does now', await text(STATE), 'Ending')
    await open('running')
    for (const name of ['pause', 'ask-end']) {
      const its = await at(`[data-key="${name}"]`)
      await key('2', CTRL, BARE)
      await watch(name)
      await key('1', CTRL, { ...BARE, pause: 600 })
      await press(its, { from: await run('came') + 200 })
    }
    check('nor is one meant for a page that had just come back', await text(STATE), RUNS)
  },
  async 'the X asks, and then closes the window' (it) {
    const { open, press, key, text, check, wait, has, state } = it
    await open('running')
    await press('[data-key="close-window"]')
    check('the same question', await text(STATE), 'End this session?')
    check('says what comes of it', await text(WHY), /then this window closes\.$/)
    await key('Escape', [], BARE)
    await key('Escape', [], BARE)
    check('Escape never quits', [await text(STATE), await state('world.isWindowClosed')].join(), `${RUNS},false`)
    await press('[data-key="close-window"]')
    await wait(500)
    await press('[data-key="end"]')
    await wait(1800)
    check('closed', await has('[data-key="open-window"]'), true)
    await open('ended')
    await press('[data-key="close-window"]')
    check('without a session it closes at once', await state('world.isWindowClosed'), true)
  },
  async 'the question of the X comes before what lies over the page' (it) {
    const { open, press, key, text, check, has, focused, wait, run } = it
    for (const [name, opens] of [['a menu', () => press('[data-key="theme-menu"]')], ['the list of keys', () => key('?', ['shift'], BARE)]]) {
      await open('running')
      await opens()
      check(`${name} is open`, await has('.popover, .dialog'), true)
      await run('hands.world.pressX()')
      await wait(500)
      check(`${name} has gone`, [await text(STATE), await has('.popover, .dialog'), await focused()].join(), 'End this session?,false,keep')
      await key('Escape', [], BARE)
      check('and the keys work', await text(STATE), RUNS)
    }
  },
  async 'the valve that may be open' (it) {
    const { open, press, text, check, run, key, wait, later, state } = it
    await open('valve-open')
    check('comes first', [await text(STATE), await run('document.title')].join(), 'The valve may be open,The valve may be open - three-maze')
    await press('[data-key="water"]')
    check('no water can be given', await byHand(it), 2)
    await later(600)
    check('does not go by itself', await text(STATE), 'The valve may be open')
    await key('2', CTRL, BARE)
    check('and on the other page', await text('.band__voice'), 'The valve may be open')
    await key('1', CTRL, BARE)
    await wait(500) // what has just come takes no press yet
    await press('[data-key="ask-end"]')
    await wait(500)
    await press('[data-key="end"]')
    await wait(1700)
    check('and after the end, where nothing else is offered', [await text(STATE), await text('.voice__act')].join(), 'The valve may be open,Close I have shut off the water')
    await press('[data-key="close-session"]')
    check('and at rest', [await text(STATE), await run('document.title')].join(), 'The valve may be open,The valve may be open - three-maze')
    await key('Enter', CTRL, BARE)
    check('no session begins', await state('world.count("openScene")'), 0)
    await run('hands.control.start({ entry: "", experiment: "hallway04_experiment.py", maze: null, rehearsal: true, settings: [], open: async () => ({ isOpen: true, why: "" }) })')
    check('nor by another way', await text('.message'), /^First shut off the water by hand/)
    await key('2', CTRL, BARE)
    check('it stands on the other page at rest, too', await text('.band'), /^The valve may be open.*I have shut off the water$/)
  },
  async 'the water is shut off by an impatient hand' (it) {
    const { open, press, check, state } = it
    await open('valve-open')
    await press('[data-key="water-shut"]', { times: 3, gap: 900 })
    check('it is not on again', await state('view.waterShutAt !== null'), true)
    check('and is written down once', await state('session.events.filter(({ text }) => /^The water is /.test(text)).length'), 1)
    await it.move(300, 700)
    await press('[data-key="water-on"]')
    check('a hand that means it can say so', await state('view.waterShutAt'), null)
    await it.run('localStorage.clear()')
  },
  async 'the valve is not forgotten by a page that is loaded again' (it) {
    const { open, text, check, press, state } = it
    await open('rest-valve-open')
    check('at rest', await text(STATE), 'The valve may be open')
    await open('')
    check('loaded again, of a backend that knows nothing of it', await text(STATE), 'The valve may be open')
    await press('[data-key="water-shut"]')
    check('until somebody has shut off the water', await text(STATE), 'Ready')
    check('which is not forgotten either', await state('view.waterShutAt !== null'), true)
    await it.run('localStorage.clear()')
  },
  async 'alarms ask for somebody' (it) {
    const { open, check, state, key, has, run, text } = it
    await open('running')
    check('nothing is wrong', await state('world.isFlashing'), false)
    await key('?', ['shift'], BARE)
    check('the list of keys', await text('.dialog__title'), 'Keys')
    await key('g', CTRL)
    check('nothing works through it', await byHand(it), 2)
    await key('?', ['shift'], BARE)
    check('its key closes it, too', await has('.dialog'), false)
    await key('?', ['shift'], BARE)
    await run('hands.world.backend.session.faults.gaps.push({ from: 1459, to: 1e9 })')
    await it.later(5)
    check('an alarm takes it away', await has('.dialog'), false)
    check('the task bar flashes', await state('world.isFlashing'), true)
    check('and the title says it', await run('document.title'), /^No samples for \d s - three-maze$/)
    await open('running')
    await state('(world.closeStimulus(), 0)')
    await it.wait(200)
    check('one that ends by itself asks for somebody, too', [await text(STATE), await state('world.isFlashing')].join(), /^Ended by itself at \d\d:\d\d,true$/)
  },
  async 'a window without the keyboard' (it) {
    const { window, open, run, text, has, check, wait } = it, { debugger: page } = window.webContents
    await page.sendCommand('Page.enable')
    const { identifier } = await page.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: 'Document.prototype.hasFocus = () => false' })
    await open('running')
    check('knows it from the start', await has('[data-deaf]'), true)
    await page.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    await open('running')
    await run('dispatchEvent(new Event("blur"))')
    await wait(60)
    check('says so', await text('.tabs'), /Keys work after a click here/)
    check('its keys are faint', await has('[data-deaf]'), true)
    await run('dispatchEvent(new Event("focus"))')
    await wait(60)
    check('and has them again', await has('[data-deaf]'), false)
  },
  async 'light, dark, and the pages' (it) {
    const { open, press, key, run, state, check, text, has } = it
    await open('')
    await press('[data-key="theme-menu"]')
    await key('End', [], BARE)
    await key('Enter', [], BARE)
    await it.wait(150)
    check('dark', [await run('document.documentElement.dataset.theme'), await state('world.theme')].join(), 'dark,dark')
    await open('running')
    await press('[data-key="designer"]')
    check('while a session runs the scene designer stays shut', await state('world.count("openDesigner")'), 0)
    await key('2', CTRL, BARE)
    check('Ctrl 2: the serial monitor, with the session above it', [await state('view.page'), await text('.band__voice')].join(), `serial,${RUNS}`)
    await key('n', [], BARE)
    check('N leads to the note', [await state('view.page'), await it.focused()].join(), 'experiments,note')
    await key('Escape', [], BARE)
    await press('[data-key="tab experiments"]')
    await key('1', CTRL, BARE)
    check('Ctrl 1 once more leads back to the session', await text('.tab.is-on'), 'This session')
    await state('view.lower = "trials"')
    await it.wait(60)
    check('a list that is not there now gives its place to the first one', await text('.tab.is-on'), 'This session')
    check('one tab is the stop of the Tab key', await run('[...document.querySelectorAll(".tab")].filter(tab => tab.tabIndex === 0).length'), 1)
    check('nobody is asked', await has('[data-key="keep"]'), false)
  },
  async 'keys that lead to a field' (it) {
    const { open, press, key, run, state, text, check } = it
    const field = () => run('document.activeElement.closest("[data-key]")?.dataset.key ?? document.activeElement.tagName')
    await open('running')
    await key('f', CTRL)
    check('Ctrl F: the list, and its search', [await state('view.lower'), await field()].join(), 'experiments,find')
    await key('2', CTRL, BARE)
    await key(',', CTRL)
    check('Ctrl , from the other page: the first of the settings', [await state('view.page'), await state('view.lower'), await field()].join(), 'experiments,console,field WATER_DURATION_MS')
    check('what is typed takes its place', await run('(() => { const { selectionStart, selectionEnd, value } = document.activeElement; return selectionEnd - selectionStart === value.length })()'), true)
    await key('Escape', [], BARE)
    await run('(() => { const { view } = hands.control; view.modules = view.modules.filter(id => id !== "settings") })()')
    await key(',', CTRL)
    check('also if the settings were not shown', [await field(), await state('view.modules.includes("settings")')].join(), 'field WATER_DURATION_MS,true')
    await open('')
    await key('2', CTRL, BARE)
    await key('n', [], BARE)
    await key(',', CTRL)
    check('where nothing runs there is no note and no setting', await state('view.page'), 'serial')
    await key('1', CTRL, BARE)
    await press('[data-key="tab sessions"]')
    await key('f', CTRL)
    check('a list that has a search keeps it', [await state('view.lower'), await field()].join(), 'sessions,find')
    await key('Escape', [], BARE)
    await run('document.querySelector(".page").append(Object.assign(document.createElement("button"), { textContent: "Another" }))')
    await run('document.querySelector(".page > button").dataset.main = ""')
    await key('Enter', CTRL, BARE)
    check('a key that two buttons show presses neither', await text(STATE), 'Ready')
  },
  async 'a file that is dropped beside its place' ({ open, run, check }) {
    await open('running')
    for (const type of ['dragover', 'drop']) {
      check(`${type}: it does not take the place of the page`, await run(`document.querySelector('.voice').dispatchEvent(new DragEvent('${type}', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))`), false)
    }
  },
  async 'what runs next' (it) {
    const { open, press, move, key, text, check, wait, run, state } = it
    const end = async () => {
      await key('e', CTRL)
      await wait(500)
      await key('e', SHIFTED)
      await wait(1700)
    }
    await open('running')
    await run('hands.control.choose({ kind: "experiment", id: "serial_custom_experiment_hallway01_experiment.py" })')
    await wait(60)
    check('stands in the line of the one that runs', await text('[data-key="fact next"]'), 'next hallway01')
    await end()
    check('it is the button with the key', await text('[data-main]'), /^Run hallway01/)
    await move(300, 700)
    await press('[data-key="run-again"]')
    check('the other one runs again what is on the page', await state('session.status.experiment'), 'hallway04_experiment.py')
    await open('rehearsal')
    await end()
    await key('Enter', CTRL, BARE)
    check('after a rehearsal the key rehearses again: it opens no valve by habit', await state('session.state + session.status.rehearsal'), 'startingtrue')
    await wait(2900)
    check('and the walker moves the animal', await state('session.status.driver'), 'walker')
    // The summary of an earlier session lies there: not what was started last
    await open('ended')
    await run('hands.control.openPast(hands.world.records.find(({ sessionId }) => sessionId.startsWith("hallway02")))')
    await wait(600)
    await key('Enter', CTRL, BARE)
    check('and Run again is of the summary that stands there', await state('session.status.experiment'), 'hallway02_experiment.py')
  },
  async 'a page that cannot be drawn' (it) {
    const { open, run, text, check, press, has, wait, forgive, state } = it
    await open('running')
    await run('(() => { hands.world.backend.garble = status => ({ ...status, window: undefined }) })()')
    await wait(1700)
    check('says so', await text(STATE), 'This page cannot be drawn')
    check('without the figures that it had', await has('.cell'), false)
    await press('[data-key="ask-end"]')
    check('and the session can still be ended', await has('[data-key="end"]'), true)
    await run('(() => { hands.world.backend.garble = null })()')
    await wait(1100)
    check('it comes back with the next status that can be understood', await text(STATE), 'End this session?')
    // And one that fails while it is drawn: what stands in the third place of the modules cannot be read any more
    await open('running')
    await state(`(() => {
      let isBroken = false
      Object.defineProperty(view, 'third', { get () { if (isBroken) throw new Error('Nothing to draw'); return 'events' }, set () { isBroken = true } })
      view.third = 'health'
    })()`)
    await wait(60)
    check('nor does half a page stand there', [await text(STATE), await has('.cell'), await has('[data-key="ask-end"]')].join(), 'This page cannot be drawn,false,true')
    await state('(world.closeStimulus(), 0)')
    await wait(200)
    check('with the next thing that happens it is tried again', await text(STATE), /^Ended by itself/)
    forgive(/cannot be understood|Nothing to draw/)
  },
  async 'a press of which nothing comes' (it) {
    const { open, run, press, text, check, count, wait, forgive } = it
    await open('running')
    const cells = await count('.cell')
    for (const fails of ['() => { throw new Error("No such step") }', 'async () => { throw new Error("No such step") }']) {
      await run(`(() => { hands.control.steps.mark = ${fails} })()`)
      await press('[data-key="mark"]')
      check('says so', await text('.message'), 'That did not work: No such step')
      check('and takes nothing off the page', [await text(STATE), await count('.cell')].join(), `${RUNS},${cells}`)
      await wait(600)
    }
    forgive(/No such step/)
  },
  async 'nothing moves from state to state' ({ open, run, check }) {
    const places = () => run('JSON.stringify([".voice", ".plate", ".cells", ".line", ".tabs"].map(one => { const { top, bottom } = document.querySelector(one).getBoundingClientRect(); return [Math.round(top), Math.round(bottom)] }))')
    await open('running')
    const usual = await places()
    for (const state of ['starting', 'paused', 'paused-black', 'no-samples', 'no-valve', 'valve-open', 'covered', 'stop', 'rehearsal', 'backend-gone', 'sparse', 'running-long']) {
      await open(state)
      check(state, await places(), usual)
    }
  },
  async 'a low window' ({ window, open, key, run, wait, check }) {
    window.setContentSize(960, 600)
    await wait(200)
    await open('no-samples')
    window.webContents.sendInputEvent({ type: 'mouseWheel', x: 300, y: 420, deltaX: 0, deltaY: -400 })
    await wait(400)
    check('the alarm and the end stay in view', await run('(() => { const page = document.querySelector(".page").scrollTop, { top } = document.querySelector(\'[data-key="ask-end"]\').getBoundingClientRect(); return page > 0 && top > 44 })()'), true)
    window.setContentSize(960, 420)
    await open('running')
    await key(',', CTRL)
    check('a field to which a key leads comes into view', await run('(() => { const { activeElement } = document, { top, bottom } = activeElement.getBoundingClientRect(); return activeElement.matches("input") && top > 44 && bottom < innerHeight })()'), true)
    window.setContentSize(1024, 768)
  }
}
