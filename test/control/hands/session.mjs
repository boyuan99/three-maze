// The page of a session, from the press on Run to its summary: what is there before the animal runs, the live view, a trial that is picked, the
// events, the settings, the files, and a rehearsal that is steered. What the window itself does with keys and presses is in frame.mjs.
const BARE = { types: false }, CTRL = ['control']
const STATE = '.voice__state', RUNS = 'Running', TIMES = '.trials .chart', LIVE = '.live canvas', OVER = '.picture__over', EVENTS = '[data-key="events"]'
const REWARD = 'WATER_DURATION_MS', FIELD = `[data-key="field ${REWARD}"]`, ROW = `[data-key="setting ${REWARD}"]`
const word = (module, n) => `[data-key="module ${module}"] .module__aside .word:nth-child(${n})`
/** Whether the way of a trial is shown on the map, in blue */
const hasWay = ({ run }) => run('document.querySelector(".map__picked").getAttribute("d") !== ""')
const manual = ({ state }) => state('session.status.manualRewards')
/** The first setting, as the backend has it: '70' or '70, then 50' */
const reward = ({ state }) => state(`(({ value, waiting }) => waiting === undefined ? String(value) : value + ", then " + waiting)(session.status.settings.find(one => one.name === "${REWARD}"))`)
/** Until the trial that runs has ended */
async function nextTrial ({ state, later }) {
  const trials = await state('session.trials.length')
  for (let i = 0; i < 20 && await state('session.trials.length') === trials; i++) await later(5)
}

export default {
  async 'a start opens one thing after the other, and draws before the animal runs' (it) {
    const { open, press, run, wait, text, check } = it
    await open('')
    // Pictures that the live view draws
    await run(`(() => {
      const { prototype: gl } = WebGL2RenderingContext, { clear } = gl
      globalThis.drawn = 0
      gl.clear = function (...what) {
        if (this.canvas === document.querySelector('.live canvas')) drawn++
        clear.apply(this, what)
      }
    })()`)
    await press('[data-key="run"]', { after: 0 })
    // What stands there in every picture of the window until the animal runs
    const seen = await run(`(async () => {
      const all = [], offers = globalThis.offers = new Set(), views = globalThis.views = new Set(), from = performance.now(), { control } = hands, has = selector => document.querySelector(selector) !== null
      for (;;) {
        const { state, status: { window, samples, valve, dataFile } } = control.session.value
        if (state !== 'starting' || performance.now() - from > 9000) break
        const told = [window.connected, samples.count > 0, valve.available, !!dataFile].map(Number).join('')
        const ticks = ['Stimulus', 'Ball', 'Water', 'Data'].map(key => +has('[data-key="cell ' + key + '"].is-good')).join('')
        if (control.session.value.status.settings.length === 0) offers.add(document.querySelector('[data-key="module settings"] .nothing')?.textContent)
        if (has('.live canvas')) views.add(document.querySelector('.live canvas'))
        all.push({ told, ticks, isOver: has('.is-behind .picture__over'), isDrawn: has('.live canvas') && !has('.control [aria-busy="true"]') && drawn > 0, isMap: has('.map__animal'), isBehind: has('.is-behind canvas') })
        await new Promise(next => requestAnimationFrame(next))
      }
      globalThis.canvas = document.querySelector('.live canvas')
      return all
    })()`), last = seen.at(-1)
    check('a tick stands as soon as the backend has told it, and none before', seen.filter(one => one.told !== one.ticks).map(one => `${one.told} ${one.ticks}`).join(), '')
    check('first the window, then a sample of the ball, then the valve', seen.filter(({ told }) => !/^(0000|1000|11..)$/.test(told)).length, 0)
    check('the maze is on the map from the beginning', seen[2].isMap, true)
    check('that it offers no settings nobody says before the backend has loaded it', await run('[...offers].join()'), /^(Not known yet)?$/)
    check('the live view has drawn it before the animal runs', last.isDrawn, true)
    check('and was built once for that', await run('views.size'), 1)
    check('and nobody sees it there', last.isBehind, true)
    check('nor any words over it', seen.some(({ isOver }) => isOver), false)
    await wait(1200)
    check('runs', await text(STATE), RUNS)
    check('with the same live view, now in front', await run('canvas !== null && canvas === document.querySelector(".live canvas") && !document.querySelector(".is-behind")'), true)
    check('over which nothing stands', await text(OVER), null)
    check('the animal is on its way', await run('!document.querySelector(".map__animal").closest("svg").classList.contains("is-still")'), true)
  },
  async 'the live view makes way for the stimulus, and goes on when somebody wants it' (it) {
    const { open, press, key, has, text, check, wait, run } = it
    await open('view-stopped')
    check('it says so', await text(OVER), 'Switched off because the stimulus had late frames Draw it all the same')
    await press('[data-key="view-again"]')
    await wait(700)
    check('it is drawn again', await text(OVER), null)
    await open('running')
    await run('globalThis.first = document.querySelector(".live canvas").getContext("webgl2"), 0')
    await key('v')
    check('V switches it off, with its place', await has('.picture'), false)
    check('and it lets go of the graphics card, which the stimulus needs', await run('first.isContextLost()'), true)
    await wait(600) // sooner it would be the same press
    await key('v')
    await wait(900)
    check('and on again', [await has(LIVE), await text(OVER)].join(), 'true,')
    await press('[data-key="view off"]')
    check('its own button, too', await has(LIVE), false)
    await press('[data-key="modules-menu"]')
    check('the menu knows it', await text('.menu__item[aria-checked="false"]'), /^View/)
    await press('.menu__item[aria-checked="false"]')
    await wait(700)
    check('and brings it back', await has(LIVE), true)
    check('with nothing over it', await run(`document.querySelector('${OVER}') === null`), true)
    await press('[data-key="ask-end"]')
    await key('v')
    check('while the end is asked for the page stays as it is', await has(LIVE), true)
    await open('covered')
    check('below it stands what the animal sees instead', await text('.picture figcaption .clip'), 'What the animal would see: this window covers the stimulus')
  },
  async 'what is drawn beside the stimulus' (it) {
    const { open, run, check } = it
    /** In two seconds: how often the animal is moved on the map, pictures of the page that something asks for, and of the live view; and how often
     *  the way of this trial is painted, on the map and on its small plan, and the speed */
    const drawn = () => run(`(async () => {
      const count = { moves: 0, frames: 0, views: 0, ways: 0, plans: 0, speeds: 0 }, frame = window.requestAnimationFrame, { prototype: gl } = WebGL2RenderingContext, { clear } = gl
      const watchers = [['moves', '.map__moving:has(.map__animal)', 'style'], ['ways', '.map__now', 'd'], ['plans', '.frame.is-running .plan__way', 'd'], ['speeds', '.speed', 'd']].flatMap(([what, where, attribute]) => {
        const one = document.querySelector(where), watcher = new MutationObserver((all) => { count[what] += all.length })
        if (one) watcher.observe(one, { attributeFilter: [attribute] })
        return watcher
      })
      window.requestAnimationFrame = (call) => frame((time) => { count.frames++; call(time) })
      gl.clear = function (...what) { count.views++; clear.apply(this, what) }
      const from = performance.now()
      await new Promise((done) => { const look = () => performance.now() - from > 2000 ? done() : frame(look); look() })
      for (const watcher of watchers) watcher.disconnect()
      Object.assign(gl, { clear })
      window.requestAnimationFrame = frame
      return count
    })()`)
    await open('running')
    const usual = await drawn()
    check('the animal goes along on the map', usual.moves, n => n > 5)
    check('and in the live view', usual.views, n => n > 5)
    const isSeldom = (n, most) => n > 0 && n <= most
    check('its way and the speed are painted four times a second', [usual.ways, usual.speeds].map(n => isSeldom(n, 10)).join(), 'true,true')
    await run('void (hands.control.view.page = "serial")')
    await it.wait(300)
    check('nothing while the other page is shown', Object.values(await drawn()).join(), '0,0,0,0,0,0')
    await open('trials-paths')
    const planOf = () => run('(globalThis.plans ??= []).push(document.querySelector(\'.frame[data-trial="103"]\').__vueParentComponent.props.frame)')
    await planOf()
    check('so is its small plan', isSeldom((await drawn()).plans, 10), true)
    await planOf()
    check('and those of the trials that are over are not even worked out again', await run('plans[0] === plans[1]'), true)
    await open('view-stopped')
    const less = await drawn()
    check('after a late frame it does so half as often', less.moves, n => n > 0 && n < 0.75 * usual.moves)
    check('and its way and the speed once a second', [less.ways, less.speeds].map(n => isSeldom(n, 3)).join(), 'true,true')
    check('and the live view with nothing', less.views, 0)
  },
  async 'the modules, and Health in the place of the events' (it) {
    const { open, press, key, has, text, check, run, wait } = it
    await open('no-samples')
    check('at first the events', [await has('[data-key="module events"]'), await has('[data-key="module health"]')].join(), 'true,false')
    await press('[data-key="fact ball"]')
    check('a fact leads to Health', [await has('[data-key="module events"]'), await has('[data-key="module health"]')].join(), 'false,true')
    check('where the ball is what is wrong', await run('[...document.querySelectorAll(".part.is-bad")].map(one => one.dataset.key).join()'), 'part ball')
    await press('[data-key="module health"] .word:not(.is-on)')
    check('and back', await has('[data-key="module events"]'), true)
    const toggle = async (name) => {
      await press('[data-key="modules-menu"]')
      await run(`[...document.querySelectorAll('.menu__item')].find(one => one.textContent.trim().startsWith('${name}')).click()`)
      await wait(60)
      await key('Escape', [], BARE)
    }
    await toggle('Health')
    await toggle('Health')
    check('one that is switched on is seen in the place that it shares', await has('[data-key="module health"]'), true)
    for (const name of ['Map', 'Speed', 'Trials', 'Events', 'Settings', 'Health']) {
      await toggle(name)
      check(`without ${name}`, await has(`[data-key="module ${name.toLowerCase()}"]`), false)
    }
    check('and without any it says how they come back', await text('.none'), 'No module is shown. Modules, above, brings them back.')
    await open('starting')
    await run('(() => { hands.world.backend.garble = status => ({ ...status, settings: [] }); hands.world.backend.tell(true) })()')
    await wait(100)
    check('that an experiment has no settings nobody says before it is loaded', await text('[data-key="module settings"] .nothing'), 'Not known yet')
  },
  async 'a trial is picked, and let go' (it) {
    const { open, press, key, at, text, state, check, focused, run, move } = it
    // In a pause no trial ends, with which it would be let go
    await open('paused')
    const [x, y] = await at(TIMES), picked = () => state('view.picked')
    await press([x, y])
    const first = await picked()
    check('by a press on the chart', first, n => Number.isInteger(n) && n > 1 && n < 105)
    check('its way is on the map, and its words above it', [await hasWay(it), await text('.picked')].join(), new RegExp(`^true,trial ${first}\\b`, 'i'))
    await press([x, y])
    check('the same once more lets it go', await picked(), null)
    await move(5, 5)
    check('and its way goes', await hasWay(it), false)
    await press([x, y])
    await move(5, 5)
    await key('Right', [], BARE)
    check('the arrows go along', await picked(), first + 1)
    await key('Up', [], BARE)
    const above = await picked()
    check('up and down by ten', Math.abs(above - first - 1), 10)
    await key('Escape', [], BARE)
    check('Escape lets go, and asks nothing', [await picked(), await text(STATE)].join(), /^,Paused for/)
    await key('Right', CTRL, BARE)
    check('an arrow with Ctrl is for something else', await picked(), null)
    await key('Right', [], BARE)
    check('an arrow alone begins somewhere', await picked(), n => Number.isInteger(n))
    await run('document.activeElement.blur()')
    await key('Escape', [], BARE)
    check('Escape lets go from everywhere', await picked(), null)
    await open('running')
    await press([x, y])
    await move(5, 5)
    check('one more', await hasWay(it), true)
    await nextTrial(it)
    check('when the next trial has ended the running one is alone again', await hasWay(it), false)
    await run('document.activeElement.blur()')
    check('and nothing has the keyboard', await focused(), 'BODY')
    await open('running-picked')
    await press('[data-key="ask-end"]')
    await key('Escape', [], BARE)
    check('Escape answers the question before it lets go', [await text(STATE), await picked()].join(), `${RUNS},46`)
  },
  async 'what the map shows' (it) {
    const { window, open, at, move, has, run, text, state, check, press, wait } = it
    const next = () => run('document.querySelector(".map__next").getAttribute("d") !== ""'), isStill = () => has('.is-still .map__animal'), speed = () => text('[data-key="module speed"] .now b')
    await open('running')
    check('the animal, and where trials end', [await isStill(), await next()].join(), 'false,false')
    await open('running-setting')
    check('also where they will end once a change counts', await next(), true)
    await open('no-samples')
    check('of an animal of which nobody knows only where it was', [await isStill(), await speed()].join(), 'true,\u2013')
    await open('backend-gone')
    check('the way of a session of which nothing is heard is grey', [await isStill(), await speed(), await has('.map.is-lost')].join(), 'true,\u2013,true')
    await open('running-picked')
    await move(...await at(TIMES))
    check('another trial for as long as the pointer is on it', [await text('.picked') !== null, await has('[data-key="unpick"]')].join(), 'true,false')
    await move(5, 5)
    await press('[data-key="unpick"]')
    check('the cross above it lets the one go that is picked', await state('view.picked'), null)

    // A maze whose drawing takes all the height that three settings leave it
    window.setContentSize(1440, 900)
    await open('')
    await state('(world.experiments.find(({ name }) => name === "zigzag").settings = world.experiments.find(({ name }) => name === "two_rewards").settings, 0)')
    await run('hands.control.choose({ kind: "experiment", id: "serial_custom_experiment_zigzag_experiment.py" })')
    await wait(500)
    await press('[data-key="run"]')
    await wait(4000)
    const high = () => run('document.querySelector(".map").offsetHeight'), before = await high()
    await state('void (view.left = { name: session.status.settings[0].name, text: "50" })')
    await wait(100)
    check('it keeps its size when a setting says something', [await has('.setting__below'), await high()].join(), `true,${before}`)
    window.setContentSize(1024, 768)
  },
  async 'what the pointer tells' (it) {
    const { open, at, move, press, key, text, check, wait, run } = it
    const tip = async (place) => { await move(...await at(place)); await wait(100); return text('.tip.still') }
    await open('running')
    check('the speed', await tip('[data-key="module speed"] .chart'), /^[\d.\u2212]+ cm\/s, \d+ s ago$/)
    check('a trial', await tip(TIMES), /^Trial \d+, [\d.]+ s, (rewarded|no water)/)
    await move(5, 5)
    check('and nothing once it has gone', await text('.tip.still'), null)
    await press(word('trials', 2))
    check('a trial of the small plans', await tip('.frame[data-trial="103"]'), /^Trial 103, /)
    const [x, y] = await at('.frame[data-trial="103"]')
    it.window.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: 24 })
    await wait(400)
    check('whose words go along when the list is moved', await run(`(() => {
      const { bottom, left, right } = document.querySelector('.tip.still').getBoundingClientRect(), one = document.querySelector('.frame[data-trial="103"]').getBoundingClientRect()
      return [Math.round(one.top - ${y}) > -8, Math.abs((left + right - one.left - one.right) / 2) < 2, Math.abs(one.top - bottom) < 10].join()
    })()`), 'true,true,true')
    it.window.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: 300 })
    await wait(500)
    check('and are gone with it', await text('.tip.still'), null)
    it.window.webContents.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: -900 })
    await wait(500)
    await move(5, 5)
    await press('.frame[data-trial="103"]')
    await key('Left', [], BARE)
    check('the arrow keys tell theirs', await text('.tip.still'), /^Trial 102, /)
  },
  async 'the trials as small plans' (it) {
    const { open, press, key, text, has, state, check, run, wait } = it
    await open('running')
    await press(word('trials', 2))
    await wait(200)
    const box = '.trials .lines__box', running = () => run(`(() => {
      const one = document.querySelector('.frame.is-running')?.getBoundingClientRect(), list = document.querySelector('${box}').getBoundingClientRect()
      return !!one && one.bottom <= list.bottom + 1 && one.top >= list.top
    })()`), top = () => run(`document.querySelector('${box}').scrollTop`)
    const across = await run('document.querySelector(".trials .row").querySelectorAll(".frame").length')
    check('the one that runs is in view', await running(), true)
    check('and no median of times that are not there', await has('[data-key="module trials"] .key'), false)
    for (let i = 0; i < across; i++) await nextTrial(it)
    check('also a row later', await running(), true)
    await run(`document.querySelector('${box}').scrollTop = 0`)
    await wait(100)
    for (let i = 0; i < across; i++) await nextTrial(it)
    check('whoever has gone up stays there', await top(), 0)
    await press('.frame[data-trial="7"]')
    check('a press picks one', [await state('view.picked'), await hasWay(it), await run('document.querySelector(".frame.is-picked").dataset.trial')].join(), '7,true,7')
    await key('Right', [], BARE)
    check('the arrows go along', await state('view.picked'), 8)
    await key('Down', [], BARE)
    check('and down by a row, though the pointer rests on the first', [await state('view.picked'), await run('document.querySelector(".frame.is-picked").dataset.trial')].join(), `${8 + across},${8 + across}`)
    await key('Escape', [], BARE)
    await run(`document.querySelector('${box}').scrollTop = 1e6`)
    await wait(100)
    for (let i = 0; i < across; i++) await nextTrial(it)
    check('at the end the list goes along again', await running(), true)
    await run(`globalThis.list = document.querySelector('${box}'), 0`)
    await key('2', CTRL, BARE)
    await wait(200)
    await key('1', CTRL, BARE)
    await wait(200)
    check('after a look at the other page it is the same list, and none that was made anew', await run('list.isConnected'), true)
    // The browser tells in the next picture that the list was moved, and by then the session can be over
    await open('trials-paths', '&still')
    await run(`(() => { document.querySelector('${box}').scrollTop = 0; hands.world.closeStimulus(); return 0 })()`)
    await wait(300)
    check('a session that ends while the list moves is drawn like every other', await text(STATE), /^Ended by itself/)
  },
  async 'the events' (it) {
    const { open, press, key, state, check, count, text, run, wait } = it
    await open('running')
    check('in short some lines, and hardly a single trial', [await count('.event') < 40, await count('.event.is-trial') < 4].join(), 'true,true')
    check('they end at a whole line, with a rule', await run(`(() => {
      const list = document.querySelector('${EVENTS}'), { bottom } = list.getBoundingClientRect()
      return list.classList.contains('is-cut') && [...list.children].some(line => Math.abs(line.getBoundingClientRect().bottom - bottom) < 1.5)
    })()`), true)
    await press(word('events', 2))
    check('every trial has a line, of which not all are on the page at once', await count('.event'), 100)
    await run(`document.querySelector('${EVENTS}').scrollTop = 1e6`)
    await wait(150)
    check('until one goes down', await count('.event'), n => n > 110)
    check('the last is the beginning', await text('.event:last-child .event__text'), 'Session began')
    await press(word('events', 1))
    await press(word('events', 2))
    check('the other list begins at its top', [await count('.event'), await run(`document.querySelector('${EVENTS}').scrollTop`)].join(), '100,0')
    await press('.event.is-trial')
    const first = await state('view.picked')
    check('a press on one picks its trial', [first === await state('session.trials.at(-1).number'), await hasWay(it)].join(), 'true,true')
    await key('Down', [], BARE)
    check('the older ones are below', await state('view.picked'), first - 1)
    await key('Up', [], BARE)
    check('the newer ones above', await state('view.picked'), first)
    for (let i = 0; i < 14; i++) await key('Down', [], { types: false, pause: 30 })
    await wait(300)
    check('the list goes along, though the pointer still rests on another one', await run(`(() => {
      const one = document.querySelector('.event.is-picked'), { top, bottom } = one.getBoundingClientRect(), list = document.querySelector('${EVENTS}').getBoundingClientRect()
      return [Number(one.dataset.trial), top >= list.top - 1 && bottom <= list.bottom + 1].join()
    })()`), `${first - 14},true`)
    const newest = await text('.event.is-trial .event__text')
    await nextTrial(it)
    check('what happens comes on top', await text('.event.is-trial .event__text'), words => words !== newest)
    await run(`document.querySelector('${EVENTS}').scrollTop = 57`)
    const high = () => run(`document.querySelector('${EVENTS}').offsetHeight`), before = await high()
    await nextTrial(it)
    check('while somebody reads further down the list keeps its end', await high(), before)
    await open('running', '&still')
    await run(`(() => { document.querySelector('${EVENTS}').scrollTop = 60; hands.world.closeStimulus(); return 0 })()`)
    await wait(300)
    check('a session that ends while somebody goes along them is drawn like every other', await text(STATE), /^Ended by itself/)
  },
  async 'a setting counts only after Enter' (it) {
    const { open, press, key, write, text, value, check, focused, state, later, run, wait } = it
    // In a pause no trial ends, after which a change would count
    await open('paused')
    const high = () => run('document.querySelector(".map").offsetHeight'), before = await high()
    await key(',', CTRL)
    check('Ctrl and a comma lead to the first', await focused(), `field ${REWARD}`)
    await write('50')
    check('what is typed takes the place of the whole figure', [await value(FIELD), await reward(it)].join(), '50,70')
    check('and Enter would take it', await text(`${ROW} .setting__more`), 'Enter takes it')
    await key('Enter', [], BARE)
    check('it counts from the next trial on', [await reward(it), await text(`${ROW} .setting__below`)].join(), `70, then 50,from trial ${await state('session.trial.number') + 1}, now 70 Take back`)
    check('and the letters are steps again', await focused(), 'BODY')
    check('the map has kept its size', await high(), before)
    await press(`[data-key="take-back ${REWARD}"]`)
    check('it can be taken back', await reward(it), '70')

    const sent = () => state('world.backend.asked.filter(({ data }) => data?.action === "set").length'), before70 = await sent()
    await press(FIELD)
    await write('70')
    await key('Enter', [], BARE)
    check('the value that it has already is not sent', await sent(), before70)
    await press(FIELD)
    await write('90')
    await key('e', CTRL)
    check('what stands in a field when the end is asked for is not taken', [await value(FIELD), await reward(it)].join(), '70,70')
    await key('Escape', [], BARE)

    await press(FIELD)
    await write('5')
    await press(FIELD)
    await write('90')
    check('each press takes the whole of it', await value(FIELD), '90')
    await press('.voice')
    check('left without Enter it is not taken, and says so', [await reward(it), await value(FIELD), await text(`${ROW} .setting__below`)].join(), '70,70,90 not taken Take 90')
    check('also here the map has kept its size', await high(), before)
    await press('[data-key="take-left"]')
    check('but it can be', await reward(it), '70, then 90')
    await press(FIELD)
    await write('40')
    await press('.voice')
    await later(6)
    check('that something was left goes by itself', await text(`${ROW} .setting__below`), words => !/not taken/.test(words))
    for (const typed of ['40', '90']) {
      await press(FIELD)
      await write(typed)
      await press('.voice')
    }
    check('of what changes nothing nothing is said, nor of what was left before', await text(`${ROW} .setting__below`), words => !/not taken/.test(words))

    await press(FIELD)
    await write('5')
    await key('Enter', [], BARE)
    check('beyond its limits it stays in the field, with them', [await value(FIELD), await text(`${ROW} .setting__more`), await reward(it)].join(), '5,30 to 300 ms,70, then 90')
    await key('Escape', [], BARE)
    await wait(100)
    check('Escape gives back what counts, and need not say that nothing was taken', [await value(FIELD), /not taken/.test(await text(`${ROW} .setting__below`))].join(), '90,false')
    await press(FIELD)
    for (const name of ['Up', 'Down']) await key(name, [], BARE)
    check('the arrows change nothing', [await value(FIELD), await reward(it)].join(), '90,70, then 90')
    await write('88')
    await key('p')
    check('a letter in the field is no step', await state('session.status.frozen'), true)
    // It ends while somebody types
    await state('world.closeStimulus()')
    await wait(200)
    check('and a session that ends meanwhile takes the field along', [await text(STATE), await run(`document.querySelector('${FIELD}') === null`)].join(), /^Ended by itself at \d\d:\d\d,true$/)
  },
  async 'an Enter that ends a word of an input method takes nothing yet' (it) {
    const { open, key, write, run, state, check, focused } = it
    const compose = () => run('(() => { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })); return 0 })()')
    await open('running')
    await key('n', [], BARE)
    await write('a')
    await compose()
    check('no note', [await focused(), await state('view.note')].join(), 'note,a')
    await key(',', CTRL)
    await write('50')
    await compose()
    check('and no setting', [await focused(), await reward(it)].join(), `field ${REWARD},70`)
  },
  async 'a note that nobody has kept' ({ open, text, value, check }) {
    await open('note-refused')
    check('stands in its field again, which says so', [await value('[data-key="note"]'), await text('.note small')].join(), 'Spout wiped, licks again,no answer')
  },
  async 'no water by hand while the valve may be open' (it) {
    const { open, press, key, text, check, state } = it
    await open('valve-open')
    const given = await manual(it)
    check('the button says why', await text('[data-key="water"]'), 'Give water may be open')
    await key('g', CTRL)
    await press('[data-key="water"]')
    check('neither the key nor a press gives any', [await manual(it), await state('world.backend.asked.filter(({ data }) => data?.action === "reward").length')].join(), `${given},0`)
    await open('running')
    const before = await manual(it)
    await key('g', CTRL)
    check('else one press is one drop, and it says so', [await manual(it), await text('[data-key="water"]')].join(), `${before + 1},Give water 70 ms given`)
  },
  async 'the actions of an experiment that offers many' (it) {
    const { open, press, key, state, check, run, wait } = it
    const asked = () => state('world.backend.asked.filter(({ data }) => data?.action === "run").map(({ data }) => data.name).join()')
    await open('running-actions')
    const all = await state('session.status.actions'), last = all.length - 1
    const fits = () => run('(() => { const line = document.querySelector(".line.is-steps .line__row"); return line.scrollWidth <= line.clientWidth })()')
    check('no step sticks out of their line', await fits(), true)
    await press('[data-key="actions-menu"]')
    const items = await run('[...document.querySelectorAll(".menu__item")].map(one => one.innerText.replace(/\\s+/g, " ").trim())')
    check('those that find no room are in a menu', items.length, n => n > 0 && n < all.length)
    check('each with its own key', items.join(), all.map(({ label }, i) => `${label} Ctrl Shift ${i + 1}`).slice(-items.length).join())
    const before = await asked()
    await press(`.menu__item:nth-child(${items.length})`)
    check('a press does what its words say', await asked(), [before, all[last].name].filter(Boolean).join())
    await wait(600)
    await key(String(last), ['control', 'shift'])
    check('and so does the key', await asked(), [before, all[last].name, all[last - 1].name].filter(Boolean).join())
  },
  async 'a warning that is over, made small' (it) {
    const { open, press, text, check, later } = it
    await open('picture-back')
    check('it is large', await text(STATE), 'The stimulus is back')
    await press('[data-key="known"]')
    check('until somebody has seen it', await text(STATE), RUNS)
    await later(5)
    check('and stays small', await text(STATE), RUNS)
  },
  async 'the files of a session' (it) {
    const { open, press, key, wait, state, check, run, text } = it
    await open('ended')
    const file = await state('session.status.dataFile'), asked = () => state('world.asked.filter(([what]) => what === "showSessionFile").map(([, file]) => file).join()')
    await press('[data-key="show-file"]')
    check('the data in their folder', await asked(), file)
    await press('[data-key="steps-file"]')
    check('and what the operator did', await asked(), `${file},${file.replace('.txt', '.operator.jsonl')}`)
    await press('[data-key="copy-path"]')
    check('the path, taken along', [await run('window.copied'), await state('control.message.value')].join(), `${file},Path copied`)
    await run('void (hands.world.electron.showSessionFile = async () => false)')
    await press('[data-key="show-file"]')
    check('one that is not there', await state('control.message.value'), `${file.split('\\').at(-1)} is not there now.`)
    await open('running')
    await run('(() => { hands.world.backend.garble = status => ({ ...status, dataFile: undefined }) })()')
    await key('e', CTRL)
    await wait(500)
    await key('E', ['control', 'shift'])
    await wait(1700)
    check('none is made up where nobody has told of one', await text('.line.is-file .nothing'), 'Nobody has told of one')
    await open('running-all')
    const data = await state('session.status.dataFile')
    await press('[data-key="health data"]')
    check('while it runs Health shows them', await asked(), data)
    await open('failed-other')
    await press('[data-key="failed file"]')
    check('the file with the mistake', await state('world.asked.filter(([what]) => what === "openFolder").join(" ")'), 'openFolder,experiments,hallway04_experiment.py')
  },
  async 'the summary' (it) {
    const { open, key, press, count, has, state, check, text, run, wait, later } = it
    await open('running')
    await key('e', CTRL)
    await wait(500)
    await key('E', ['control', 'shift'])
    await later(3)
    await wait(200)
    check('ended', await text(STATE), 'Ended')
    check('every trial has its small plan', await count('[data-key="sheet"] .frame'), n => n > 60)
    check('the animal is gone from the map, and its ways are there', [await has('.sum .map__animal'), await count('.sum .map__past')].join(), 'false,50')
    await press('[data-key="sheet"] .frame[data-trial="3"]')
    check('one is picked here, too', [await state('view.picked'), await hasWay(it)].join(), '3,true')
    await key('End', [], BARE)
    await wait(100)
    check('End goes to the last', await state('view.picked'), await state('session.trials.at(-1).number'))
    check('and brings it into view', await run('document.querySelector(".frame.is-picked").getBoundingClientRect().bottom <= innerHeight'), true)
    await key('Escape', [], BARE)
    check('Escape lets go, and the summary stays', [await state('view.picked'), await text(STATE)].join(), ',Ended')
    await open('ended-water-shut')
    check('after somebody has shut off the water no trial counts as rewarded', await run('[...document.querySelectorAll(".frame")].slice(-5).map(one => one.classList.contains("is-dry")).join()'), 'false,true,true,true,true')
  },
  async 'what an end offers to run' ({ open, text, key, state, check, wait, run }) {
    for (const lost of ['ended-lost', 'backend-again']) {
      await open(lost)
      check(`${lost}: nothing, as nobody knows whether the last one has let go of the ball`, await text('.voice__act'), 'Close')
    }
    await open('rehearsal')
    await run('hands.control.choose({ kind: "experiment", id: "serial_custom_experiment_hallway01_experiment.py" })')
    await key('e', CTRL)
    await wait(500)
    await key('E', ['control', 'shift'])
    await wait(1700)
    check('after a rehearsal also the one that was prepared', await text('.voice__act'), /^Close Rehearse again .*Run hallway01$/)
    await key('Enter', CTRL, BARE)
    check('but the key rehearses again: it opens no valve by habit', await state('[session.state, session.status.rehearsal].join()'), 'starting,true')
  },
  async 'while nothing is heard of a session nothing on its page goes on' ({ open, state, check, run, wait, later, text, has }) {
    await open('paused')
    check('in a pause the figures of the time are quiet', [await has('.cells.is-held'), await has('.cells.is-old')].join(), 'true,false')
    await open('backend-gone')
    check('here all of them', [await has('.cells.is-held'), await has('.cells.is-old')].join(), 'false,true')
    await state('void Object.assign(view, { trialsAs: "paths", third: "health" })')
    await wait(400)
    const page = () => run(`[...document.querySelectorAll('.cell, .part, [data-key="module map"], [data-key="module speed"], .frame')].map(one => one.innerText + (one.querySelector('.minute, .frame__bar')?.outerHTML ?? '')).join('\\n')`)
    const before = await page()
    check('there is something', before.length, n => n > 1000)
    await later(75)
    check('all stands as it was a minute ago', await page(), before)
    check('and what Health says is quiet', await has('.parts.is-old'), true)
    check('but for how long it has been silent', await text(STATE), /^No news for 1:\d\d min$/)
    await open('ending')
    check('no note can be begun any more', await run('document.querySelector("[data-key=note]").disabled'), true)
    const speed = () => run('document.querySelector(".speed")?.getAttribute("d")'), ends = await speed()
    await wait(400)
    check('nor while it is being closed', [await speed() === ends, await state('session.state')].join(), /^true,running$|,ended$/)
  },
  async 'a session ends while the serial monitor is shown' (it) {
    const { open, state, check, count, text, wait } = it
    await open('serial-running')
    await state('(world.closeStimulus(), 0)')
    await wait(400)
    check('its summary comes', [await state('view.page'), await text(STATE)].join(), /^experiments,Ended by itself at/)
    check('with its ways, its times and its trials', [await count('.sum .map__past'), await count('.sum .dots'), await count('[data-key="sheet"] .frame') > 60].join(), '50,1,true')
  },
  async 'a session whose maze nobody knows' ({ open, run, press, wait, later, key, text, check }) {
    await open('')
    await run('hands.world.electron.shownScene = async () => null, 0')
    await press('[data-key="run"]')
    await wait(4000)
    await later(60)
    check('says so where its picture and its map would be', [await text('.picture__over'), await text('[data-key="module map"] .nothing')].join(), 'No picture Which maze the stimulus shows is not known here,Which maze the stimulus shows is not known here')
    await key('e', CTRL)
    await wait(500)
    await key('E', ['control', 'shift'])
    await wait(1700)
    check('and at its end where one finds its trials', await text('.none'), /The data file has all of them\.$/)
  },
  async 'an earlier session' ({ open, text, check }) {
    await open('past-elsewhere')
    check('has run in the maze that it had then', await text('.facts'), /in Hallway01/)
    check('and nobody says that it had no trials', await text('.none'), /^The paths and times of the trials are kept as long as this window is open/)
  },
  async 'a rehearsal is steered' (it) {
    const { open, key, hold, press, state, check, wait, focused, text, run } = it
    // The backend tells the places ten times a second, and who moves the animal once
    const place = () => state('session.track.position.slice(1, 5).map(n => n.toFixed(2)).join()'), driver = async () => { await wait(1100); return state('session.status.driver') }
    /** Whether the arrow turns the animal; after that nobody moves it */
    const steers = async () => {
      const before = await place()
      await hold('Left', [], 8)
      const after = await place()
      await wait(700)
      return before !== after
    }
    await open('rehearsal')
    check('the walker moves it', await driver(), 'walker')
    await run('globalThis.drivers = [], (function look() { if (drivers.push(hands.control.session.value.status.driver) < 200) requestAnimationFrame(look) })(), 0')
    await hold('Up', [], 20)
    check('until somebody takes an arrow', await run('drivers.includes("keys")'), true)
    await wait(900)
    const rests = await place()
    await wait(500)
    check('and lets go of it', await place(), rests)
    check('the arrows turn it', await steers(), true)
    await key('x', [], { pause: 30 })
    await hold('s', [], 4)
    check('S never takes it back, which is the key of the black stimulus, also not in a word that somebody types', await state('world.backend.asked.filter(({ data }) => data?.forward).map(({ data }) => data.forward > 0)').then(all => [all.length > 1, all.every(Boolean)].join()), 'true,true')
    await press('[data-key="ask-end"]')
    check('but not while the end is asked for', await steers(), false)
    await key('Escape', [], BARE)
    await press('[data-key="modules-menu"]')
    check('nor while they go along a menu', await steers(), false)
    await key('Escape', [], BARE)
    await run('(() => { const list = document.querySelector(".control").appendChild(document.createElement("div")); list.role = "listbox"; list.tabIndex = 0; list.focus() })()')
    check('or a list', await steers(), false)
    await run('document.activeElement.remove()')
    await key('2', CTRL, BARE)
    check('nor on the other page', await steers(), false)
    await key('1', CTRL, BARE)
    // From everywhere: a row of words and the chart of the trials would go along with them
    for (const where of [`${word('trials', 1)}`, TIMES]) {
      await run(`document.querySelector('${where}').focus()`)
      const held = [await focused(), await state('view.picked'), await state('view.trialsAs')].join()
      check(`also from ${where}`, await steers(), true)
      check('which does not go along', [await focused(), await state('view.picked'), await state('view.trialsAs')].join(), held)
    }
    await press('[data-key="note"]')
    check('but not from a field', await steers(), false)
    await key('Escape', [], BARE)
    await run('document.activeElement.blur()')
    // As long as the walker runs the arrows are for what has the keyboard
    await press('.choice .word:nth-child(2)')
    check('the walker again', await driver(), 'walker')
    await run(`document.querySelector('${TIMES}').focus()`)
    await key('Right', [], BARE)
    check('the chart has the arrows then', [await driver(), await state('view.picked !== null')].join(), 'walker,true')
    await run('document.activeElement.blur()')
    await press('.choice .word:nth-child(1)')
    check('a press on Keys takes the animal from it, too', await driver(), who => who !== 'walker')
    await press('.choice .word:nth-child(2)')
    await hold('w', [], 20)
    await wait(1100)
    check('but a letter that steers takes the animal from it', await state('session.status.driver'), who => who !== 'walker')
    await wait(500)
    await key('Space')
    await wait(200)
    check('the space bar holds it', await state('session.status.frozen'), true)
    await key('s')
    await wait(200)
    check('S makes the stimulus black, and does not steer', await state('session.status.blank'), true)
    await wait(500)
    await key('Space')
    await wait(300)
    check('and goes on', [await state('session.status.frozen'), await state('session.status.blank')].join(), 'false,false')
    check('nobody can take it for a session', await text('[data-key="cell time"] .cell__label'), 'Rehearsal')
  },
  async 'after a press on the live view the mouse turns the animal' (it) {
    const { open, press, check, run, text, wait, state } = it
    await open('rehearsal-keys')
    // No window that nobody sees gets hold of the pointer: here the page is told that it has it
    await run(`(() => {
      let holder = null
      const tell = () => document.dispatchEvent(new Event('pointerlockchange'))
      Object.defineProperty(document, 'pointerLockElement', { get: () => holder, configurable: true })
      Element.prototype.requestPointerLock = async function () { holder = this; tell() }
      document.exitPointerLock = () => { holder = null; tell() }
    })()`)
    const caption = () => text('.picture figcaption .clip'), usual = 'Drawn again from the animal\u2019s place, not a copy'
    check('at first it says what it is', await caption(), usual)
    await press('.live')
    check('then how one gets the pointer back', await caption(), 'The mouse turns the animal. Escape gives it back')
    const turn = () => state('session.track.position[4].toFixed(2)'), before = await turn()
    await run(`(async () => { for (let i = 0; i < 12; i++) { document.dispatchEvent(new MouseEvent('mousemove', { movementX: -40 })); await new Promise(next => requestAnimationFrame(next)) } })()`)
    await wait(600)
    check('the mouse turns it', await turn() !== before, true)
    await run('document.exitPointerLock()')
    await wait(60)
    check('and it is given back', await caption(), usual)
  },
  async 'a long session, and one of which little is told' (it) {
    const { open, key, check, count, has, text, state, later, wait, run } = it
    await open('three-hours')
    check('of more than a thousand trials', await state('session.trials.length'), n => n > 1000)
    await state('view.trialsAs = "paths"')
    await wait(200)
    check('only those in view are on the page', await count('.trials .frame'), n => n > 5 && n < 60)
    await key('m')
    check('and it answers', await text('.event .event__text'), /^Mark/)
    await open('sparse')
    check('nothing is made up', [await text('[data-key="cell trials"] .cell__value'), await text('[data-key="cell rewards"] .cell__value'), await text('[data-key="module trials"] .nothing')].join(), '\u2013,\u2013,This experiment does not count them')
    check('and each step that it does not offer says so', await run('[...document.querySelectorAll(".step")].map(one => one.innerText.replace(/\\s+/g, " ").trim()).join()'), 'Pause not offered,Give water not offered,Back to start not offered,Mark M')
    await later(20)
    check('and it goes on', await text(STATE), RUNS)
    await open('opened-late')
    check('a window that was opened later has the view and the map all the same', [await has(LIVE), await has('.map__animal'), await text(OVER)].join(), 'true,true,')
  },
}
