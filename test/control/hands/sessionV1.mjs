// The page of a session of v1 while it runs and at its end: what an operator can do there that there is not in v0.3, each once and with an answer, and
// what somebody opens to see how the trials went. What both have in common is in session.mjs, and the start of one in restV1.mjs.
const CTRL = ['control']
const STATE = '.voice__state', WATER = '[data-key="water"]', AMOUNT = '[data-key="water-amount"]', OWN = '[data-key="amount own"]', TABLE = '[data-key="outcome table"]', MESSAGE = '.message'
const cell = key => `[data-key="cell ${key}"]`, word = (module, n) => `[data-key="module ${module}"] .module__aside .word:nth-child(${n})`
/** Presses a line of the menu that is open */
async function pick (it, label) {
  await it.until('.menu__item')
  const place = await it.run(`(() => { const one = [...document.querySelectorAll('.menu__item')].find(item => item.textContent.trim().startsWith(${JSON.stringify(label)})), { left, top, width, height } = one?.getBoundingClientRect() ?? {}; return width ? [Math.round(left + width / 2), Math.round(top + height / 2)] : null })()`)
  if (!place) throw new Error(`no menu has ${label}`)
  await it.press(place)
}
/** What the runtime was asked for by this window, and what became of it: 'reward {"durationMs":60} done' */
const asked = (it, since = 0) => it.state(`world.v1.runtime.session.events.flatMap(({ request }) => request ? [Object.entries(request.action).map(([what, how]) => what + ' ' + JSON.stringify(how)).join() + ' ' + request.outcome] : []).slice(${since}).join('; ')`)
const count = it => it.state('world.v1.runtime.session.events.filter(({ request }) => request).length')
const manual = it => it.state('session.status.manualRewards')
/** The figures of the runtime itself, whatever the page says */
const water = it => it.state('(({ water }) => [water.manual, Math.round(water.open_us / 1000)].join())(world.v1.runtime.session.said(1e9).telemetry)')

export default {
  async 'water by hand' (it) {
    const { open, key, press, text, check, wait, write, value, has } = it
    await open('v1-health')
    const [first, before] = (await water(it)).split(',').map(Number), given = await manual(it)
    check('the step says how much a press gives', await text(WATER), /^Give water Ctrl G ?60 ms$/)
    await key('g', CTRL)
    await wait(400)
    check('it is given, and said in the unit that the valve is measured in', await text(WATER), /^Give water 4\.7 µl given$/)
    check('once', [await manual(it) - given, Number((await water(it)).split(',')[0]) - first].join(), '1,1')
    check('the cell tells it as news', await text(cell('since')), /water by hand \d s ago/)
    // Pressed twice in a hurry, or held down: it is one
    await wait(1500)
    await key('g', CTRL, { times: 3, gap: 90 })
    await wait(700)
    check('a key that is hit three times gives once', await manual(it) - given, 2)

    // An amount of one's own, by hand and only within what the rig allows
    await press(AMOUNT)
    check('what the rig allows stands there', await text('.form'), /Up to 300 ms at a time; 5\d\.\d s of 60 s are left in this session/)
    await write('900')
    await key('Enter')
    check('too much is not taken, and says why', await text('.form [role="alert"]'), /300 ms/)
    check('nor sent', await manual(it) - given, 2)
    await press(OWN)
    await key('a', CTRL)
    await write('3')
    await press('.form .word:nth-child(2)')
    await key('Enter')
    await press(OWN).catch(() => {})
    await wait(200)
    if (await has('.form')) await press('[data-key="amount take"]')
    check('three microlitres stand at the step', await text(WATER), /^Give water Ctrl G ?3 µl$/)
    // The task may have given some a moment ago, and the rig wants time between two
    for (let i = 0; i < 5 && !/given$/.test(await text(WATER)); i++) {
      await wait(1500)
      await key('g', CTRL)
      await wait(500)
    }
    check('and are what the runtime is asked for', await asked(it, await count(it) - 1), 'reward {"volumeUl":3} done')
    check('the page says how much came', await text(WATER), /^Give water 3 µl given$/)
    await press(AMOUNT)
    check('it stays, until somebody takes it back', await value(OWN), '3')
    await press('[data-key="amount usual"]')
    await wait(4500)
    check('then a press gives as much as the experiment', await text(WATER), /^Give water Ctrl G ?60 ms$/)
    check('all in all the valve was open for what the page has asked', Number((await water(it)).split(',')[1]) - before, ms => ms >= 60 + 60 + 38)
  },
  async 'water that the rig refuses' (it) {
    const { open, key, text, check, wait, press } = it
    await open('v1-water-over')
    const n = await count(it)
    check('the step says so before anybody presses', await text(WATER), 'Give water used up')
    await key('g', CTRL)
    await wait(300)
    check('and sends nothing', await count(it), n)
    check('nor by the button', (await press(WATER), await wait(300), await count(it)), n)
    await open('v1-water-unknown')
    check('of water that nobody has answered for the cell does not say that it came', await text(cell('rewards')), /1 by hand, 1 unknown/)
    check('and the events say it', await text('[data-key="events"]'), /Water by hand no answer/)
  },
  async 'the animal is sent to another world, and a trial ended' (it) {
    const { open, press, text, check, wait, state, key } = it
    await open('v1-worlds')
    const from = await count(it)
    await press('[data-key="world"]')
    await pick(it, 'night')
    await wait(600)
    check('the runtime was asked once', await asked(it, from), 'switchWorld "night" done')
    check('the animal is there', [await state('session.status.world'), await text('[data-key="of Map"]')].join(), 'night,night')
    check('the step says where', await text('[data-key="world"]'), /^World night$|^World in night$/)
    const { number } = await state('session.trial ?? { number: 0 }')
    await press('[data-key="actions-menu"]')
    await pick(it, 'End this trial')
    await wait(600)
    check('the trial has ended, and is no success', await state(`(({ outcome, rewarded }) => outcome + ' ' + rewarded)(session.trials.find(one => one.number === ${number}))`), 'by_hand false')
    await press(word('trials', 3))
    check('it counts, and has a name of its own', await it.run(`document.querySelector('${TABLE} .is-all').getAttribute('aria-label')`), /^found \d+ of \d+, timeUp 0 of \d+, by hand 1 of \d+$/)
    // Between two trials there is none to end
    await key('p')
    await wait(400)
    check('held', await text(STATE), /^Paused/)
  },
  async 'the buttons of the experiment' (it) {
    const { open, press, key, text, check, wait, state } = it, SHIFTED = ['control', 'shift']
    await open('v1-buttons')
    const from = await count(it), before = await manual(it)
    check('the first stands among the steps, with its key', await text('[data-key="action probes"]'), 'Hold in the dark Ctrl Shift 1')
    await key('2', SHIFTED)
    await wait(1200)
    check('one press is one press, and both drops come', [await asked(it, from), await manual(it) - before].join('|'), 'press "drops" done|2')
    await press('[data-key="module events"] .module__aside .word:nth-child(2)')
    check('the list has what stands on it', await text('[data-key="module events"]'), /Two drops/)
    await press('[data-key="action probes"]')
    await wait(600)
    check('its button does the same, and what it holds is no pause of the operator', [await asked(it, from + 1), await state('session.status.heldBy.join()'), await state('session.status.frozen'), await text(STATE)].join('|'), 'press "probes" done|task|false|Running')
    const { number } = await state('session.trial')
    await press('[data-key="actions-menu"]')
    await pick(it, 'Not counted: next trial')
    await wait(600)
    check('what finds no room is in the menu', [await asked(it, from + 2), await state('session.trial.number') - number].join('|'), 'press "skip" done|1')
    // The key that opens the menu is held down, as by a sleeve: it presses nothing
    const before2 = await count(it)
    await it.run(`document.querySelector('[data-key="actions-menu"]').focus()`)
    await it.hold('Enter', [], 12)
    await wait(600)
    check('Enter that is held on the button of the menu opens it, and presses nothing', [await it.has('.menu__item'), await count(it) - before2].join(), 'true,0')
    await key('Enter')
    await wait(600)
    check('pressed once more it is meant', [await it.has('.menu__item'), await count(it) - before2].join(), 'false,1')
  },
  async 'the values of the task' (it) {
    const { open, press, text, check, wait, state } = it
    await open('v1-running')
    const from = await count(it)
    check('what the file does not offer can only be read', [await it.has('[data-key="field rewardedSide"]'), /rewardedSide/.test(await text('[data-key="module settings"]'))].join(), 'false,true')
    check('a setting is called as the file says', await text('[data-key="setting rewardMs"]'), /^Reward/)
    await press('[data-key="field rewardMs"]')
    await it.key('a', CTRL)
    await it.write('400')
    await it.key('Enter')
    await wait(500)
    check('and has its limits', [await text('[data-key="setting rewardMs"]'), await count(it) - from].join('|'), /20 to 300 ms.*\|0$/)
    await it.key('a', CTRL)
    await it.write('80')
    await it.key('Enter')
    await wait(500)
    check('within them it is sent once, and counts at once', [await asked(it, from), await state('session.status.variables.rewardMs')].join('|'), 'set {"rewardMs":80} done|80')
    check('also for water by hand', await state('session.status.reward.ms'), 80)
  },
  async 'how the trials ended' (it) {
    const { open, press, text, check, wait, later, count: many, state } = it
    await open('v1-three-outcomes')
    check('the table is that of the blocks', await text(TABLE), /^Block World Trials rewarded .*guided 20 100 % 0 %.* stopping 7\d /)
    await press(`${TABLE} .word:nth-child(2)`)
    check('or that of the worlds', await text(TABLE), /dots \d+ .*bars \d+/)
    check('and stays so', await state('view.outcomesBy'), 'world')
    const sum = await state('session.tally.reduce((sum, one) => sum + one.trials, 0)')
    check('every trial is in it', [sum, await state('session.status.trials')].join() === [sum, sum].join(), true)
    await later(20)
    check('also those that end now', await state('session.tally.reduce((sum, one) => sum + one.trials, 0) === session.status.trials'), true)
    await press(word('trials', 1))
    await wait(200)
    check('the chart says which shape is which', await text('[data-key="outcomes"]'), /^rewarded \d+ % wrongPlace \d+ % missed \d+ %$/)
    await press(word('trials', 2))
    await wait(300)
    check('so do the small plans', await many('.frame .mark'), n => n > 5)
  },
  async 'trials that do not count, and water that did not come as it should' (it) {
    const { open, press, text, check, state, key, wait } = it
    await open('v1-void')
    const [counted, without, trials] = await state('[session.tally.reduce((sum, one) => sum + one.trials, 0), session.tally.reduce((sum, one) => sum + (one.void ?? 0), 0), session.status.trials]')
    check('there are some, and every trial is one or the other', [without > 1, counted + without === trials].join(), 'true,true')
    check('the cell says how many', await text(cell('trials')), new RegExp(`${without} do not count, of 130`))
    check('the table has the others', await text(TABLE), new RegExp(`All ${counted} `))
    const [block, done] = await state('[session.status.block, session.trials.filter(one => one.block === session.status.block).length]')
    check('the task goes on by all of them', [block, await state(`session.tally.some(one => one.block === '${block}' && one.void > 0)`), new RegExp(`${block} ${done} of 40 done`).test(await text('[data-key="module settings"]'))].join(), `${block},true,true`)
    check('a pulse that was cut short is none of the rewards', await text(cell('rewards')), /2 cut short, 1 more by hand/)
    await press('[data-key="module events"] .module__aside .word:nth-child(2)')
    check('and the events say which', (await text('[data-key="events"]')).match(/A reward was cut short/g)?.length, 2)
    await key('e', ['control'])
    await wait(500)
    await key('e', ['control', 'shift'])
    await wait(1500)
    check('so does the summary', [await text(cell('trials')), await text(cell('rewards'))].join(' | '), /do not count, .* % correct.* \| .*2 cut short, 1 more by hand/)
    check('and of a block that is over nothing is missing there', await text(TABLE), /delay2 39 \d.* delay10 \d+ of 40 /)
  },
  async 'its end, and what is left of it' (it) {
    const { open, key, press, text, check, wait, has, state, run } = it
    await open('v1-running')
    const from = await count(it), trials = await state('session.status.trials')
    await key('e', CTRL)
    check('it asks, and says where the data are', await text('.voice__why'), new RegExp(`^${trials} trials are in its folder\\. The stimulus closes and COM3 is released\\.$`))
    await wait(500)
    await key('Enter')
    check('Enter keeps it', await text(STATE), 'Running')
    await wait(600)
    await key('e', CTRL)
    await wait(500)
    await key('e', ['control', 'shift'])
    await wait(1500)
    check('it was asked to end once', await asked(it, from), 'endSession {} done')
    check('it has ended', await text(STATE), 'Ended')
    check('the outcomes stand there first', await text('.tabs [aria-selected="true"], .tabs .is-on'), /^Outcomes/)
    check('with all blocks', await text(TABLE), /shaping 10 .*delay2 40 .*delay5 40 /)
    const folder = await state('session.status.dataFile')
    await press('[data-key="copy-path"]')
    const isWithout = !await has('[data-key="seed"]')
    check('its path is taken along', [await run('window.copied'), await text(MESSAGE)].join(), `${folder},Path copied`)
    await press('[data-key="copy-replay"]')
    check('or the command that runs it again', [await run('window.copied'), await text(MESSAGE)].join(), `npm run replay -- "${folder}",Command copied`)
    await press('[data-key="show-file"]')
    check('its folder is shown', await state('JSON.stringify(world.asked.filter(([what]) => what === "showSessionFile").at(-1))'), JSON.stringify(['showSessionFile', folder]))
    const before = await state('session.status.trials')
    await press('[data-key="close-session"]')
    check('it goes', await has(TABLE), false)
    check('and is the first of the sessions', await state('world.records[0].trials'), before)
    check('with how its trials ended', await state('world.records[0].v1.tally.reduce((sum, one) => sum + one.trials, 0)'), before)
    check('its trials were the same as in every session, and nothing is said of a seed', isWithout, true)
    await open('v1-three-outcomes')
    await key('e', CTRL)
    await wait(500)
    await key('e', ['control', 'shift'])
    await wait(1500)
    check('one with trials of its own says their seed', await text('[data-key="seed"]'), '23100871')
  },
  async 'one that ends by itself' (it) {
    const { open, text, check, press, state } = it
    await open('v1-ended-picture')
    check('it says so and when', await text(STATE), /^Ended by itself at 21:54$/)
    check('and why, and what to do', await text('.voice__why'), /^The window of the stimulus has crashed\. Run it again\. If it crashes once more, start three-maze anew\. What was recorded until then is there\.$/)
    await press('[data-key="close-session"]')
    await press('[data-key="tab sessions"]').catch(() => {})
    check('the list of sessions has it', await state('world.records[0].mark.text'), 'stimulus crashed')
    await open('v1-past')
    check('an earlier one has the same words', await text(STATE), 'Ended, 8 rewards refused')
    check('and its outcomes', await text(TABLE), /shaping 10 .*All 107/)
  }
}
