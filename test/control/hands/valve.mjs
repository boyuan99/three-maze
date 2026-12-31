// Valve test, which stands among the experiments, worked with real keys and presses: when the valve opens, that it opens once, and what closes it. Each part has a name and works a
// page of its own; what it gets are the helpers of electronHands.cjs. What the pretended valve does is in standIn/valve.ts.
const CTRL = ['control'], BARE = { types: false }
const STATE = '.voice__state', MESSAGE = '.message', WHY = '.field__why'
const by = key => `[data-key="${key}"]`, field = name => `${by(`valve ${name}`)} input`, figure = name => `${by(`cell ${name}`)} .cell__value`
const LINE = by('row tool valve'), CLEAR = by('valve clear'), ONE = by('valve one'), SERIES = by('valve series'), STOP = by('valve stop')
/** What was asked of the valve, in order: the pulses of each test, or that it is stopped */
const asked = ({ state }) => state('world.asked.filter(([what]) => /ValveTest|testValve/.test(what) && !/^(get|keep)/.test(what)).map(([what, its]) => its ? [its.valve, its.pulses, its.ms].join(" ") : "stop").join()')
const isOff = ({ run }, key) => run(`document.querySelector('${key}')?.disabled ?? null`)
/** It is chosen in the list */
async function come (it, state = 'idle') {
  await it.open(state)
  await it.press(LINE)
  await it.wait(600)
}
async function clear (it) {
  await it.press(CLEAR)
  await it.wait(600)
}
async function type (it, name, text) {
  await it.run(`(() => { const its = document.querySelector('${field(name)}'); its.focus(); its.select() })()`)
  await it.write(text)
}

export default {
  async 'one pulse, from the question to its end' (it) {
    const { press, text, check, wait, focused, has } = it
    await come(it)
    check('it asks first', [await text(STATE), await isOff(it, ONE), await isOff(it, SERIES), await has(STOP)].join('|'), 'Is the spout free?|true|true|false')
    await press(ONE)
    await press(SERIES)
    check('nothing opens before somebody has said it', await asked(it), '')
    await press(CLEAR, { times: 2 })
    await wait(600)
    check('a double press on that opens nothing', [await text(STATE), await isOff(it, STOP), await asked(it)].join('|'), 'Ready|true|')
    check('and gives the keyboard to no button that does', await focused(), /^(INPUT|BODY)$/)
    await press(ONE, { times: 2, gap: 80 })
    check('a double press opens it once', [await asked(it), await text(STATE)].join('|'), /^rig 1 70\|(Opening the valve|One pulse, 0:0\d left)$/)
    await wait(1600)
    check('it is over by itself', [await text(STATE), await text(figure('valve')), await text(figure('pulses')), await text(figure('pulse'))].join('|'), '1 pulse given|closed|1|70ms')
    check('another one is another press', [await isOff(it, ONE), await asked(it)].join('|'), 'false|rig 1 70')
    await press(ONE)
    check('which counts', await asked(it), 'rig 1 70,rig 1 70')
  },
  async 'no key opens it unasked' (it) {
    const { key, hold, check, focused, run, wait } = it
    await come(it)
    await run(`document.querySelector('${CLEAR}').focus()`)
    await hold('Enter', [], 8)
    await wait(600)
    check('the key that says that no animal is there says no more, however long it is held', [await asked(it), await focused()].join('|'), '|INPUT')
    for (const name of ['ms', 'pulses', 'every']) {
      await run(`document.querySelector('${field(name)}').focus()`)
      await key('Enter', [], BARE)
      await key('Enter', CTRL, BARE)
    }
    check('nor does Enter in a field, nor the key that runs a session', await asked(it), '')
    await run(`document.querySelector('${ONE}').focus()`)
    await hold('Enter', [], 12)
    check('on the button it gives one, however long it is held', await asked(it), 'rig 1 70')
    await wait(1800)
    check('also when that one is over', await asked(it), 'rig 1 70')
  },
  async 'a series is stopped' (it) {
    const { press, key, text, check, wait, run } = it
    await come(it)
    await clear(it)
    await press(SERIES)
    await wait(2300)
    check('it runs, and says how far it is', [await text(STATE), await text(figure('pulses')), await text(`${by('cell pulses')} .cell__more`)].join('|'), /^Pulses, 0:4[789] left\|[34]\|of 100, one every 500 ms$/)
    check('nothing else can be pressed or typed', [await isOff(it, ONE), await isOff(it, SERIES), await isOff(it, field('ms'))].join(), 'true,true,true')
    await press(STOP)
    check('Stop closes it at once', [await text(STATE), await asked(it)].join('|'), 'Stopped|rig 100 70,stop')
    await wait(600)
    await press(SERIES)
    await wait(1500)
    await key('Escape')
    check('Escape as well', [await text(STATE), await asked(it)].join('|'), 'Stopped|rig 100 70,stop,rig 100 70,stop')
    await press(SERIES)
    await wait(1500)
    await press(by('theme-menu'))
    check('a menu lies over the page', await it.has('.menu__item'), true)
    await key('Escape')
    check('then Escape closes the valve first', [await text(STATE), await it.has('.menu__item')].join('|'), 'Stopped|true')
    await key('Escape')
    await run(`document.querySelector('${field('ms')}').focus()`)
    await key('Escape')
    check('and nothing is stopped that is not on', (await asked(it)).split('stop').length - 1, 3)
  },
  async 'whoever chooses something else, or leaves the page, closes the valve' (it) {
    const { press, key, text, check, wait, has } = it
    await come(it)
    await clear(it)
    await press(SERIES)
    await wait(1500)
    await key('2', CTRL)
    check('it is told on the other page', [await asked(it), await text(MESSAGE)].join('|'), 'rig 100 70,stop|The test of the valve was stopped.')
    await key('1', CTRL)
    await wait(600)
    check('at the next visit somebody has to say again that no animal is there', [await text(STATE), await isOff(it, SERIES)].join('|'), 'Is the spout free?|true')
    await clear(it)
    await press(SERIES)
    await wait(1500)
    await press(by('row experiment serial_custom_experiment_hallway04_experiment.py'))
    check('so it is with a press on an experiment', [await asked(it), await has(CLEAR), await has(by('run'))].join('|'), 'rig 100 70,stop,rig 100 70,stop|false|true')
    await press(LINE)
    await key('1', CTRL)
    check('it stops nothing that is not on', [await asked(it), await isOff(it, SERIES)].join('|'), 'rig 100 70,stop,rig 100 70,stop|true')
  },
  async 'what cannot be is said at its field' (it) {
    const { press, key, text, check, value, wait, has } = it
    await come(it)
    await clear(it)
    await type(it, 'ms', '400')
    check('not while somebody is typing', [await has(WHY), await isOff(it, SERIES)].join(), 'false,true')
    await key('Enter')
    check('then with the limit that is in the way', [await text(WHY), await isOff(it, ONE), await isOff(it, SERIES)].join('|'), 'In a series the rig file allows 300 ms at a time (safety.reward.maxPulseMs).|false|true')
    await type(it, 'ms', '2001')
    await key('Enter')
    check('one pulse is a flush then, up to its limit', [await text(WHY), await isOff(it, ONE)].join('|'), 'The rig file allows 2 s at a time (safety.prime.maxPulseMs).|true')
    await type(it, 'ms', '70 ms')
    await key('Enter')
    check('a unit may stand there', [await value(field('ms')), await has(WHY)].join(), '70,false')
    await type(it, 'every', '300')
    await key('Enter')
    check('too near to each other', [await text(WHY), await isOff(it, ONE), await isOff(it, SERIES)].join('|'), /^The rig file keeps the valve closed for 250 ms between two pulses .* every 320 ms\.\|false\|true$/)
    await press(`${by('valve which')} button:nth-child(2)`)
    check('an NI output has only the limits of a test', [await has(WHY), await isOff(it, SERIES), await value(field('output')), await value(field('volts'))].join('|'), 'false|false|Dev1/ao0|5')
    await type(it, 'output', 'the first one')
    await key('Enter')
    check('an output has a name', [await text(WHY), await isOff(it, ONE)].join('|'), 'The card and its output are needed, such as Dev1/ao0.|true')
    await type(it, 'output', 'Dev1/ao0')
    await type(it, 'volts', '12')
    await key('Enter')
    check('and no more than 10 V', [await text(WHY), await isOff(it, ONE)].join('|'), '10 V at most.|true')
    await wait(100)
    check('nothing was opened for all that', await asked(it), '')
  },
  async 'another output, for all experiments' (it) {
    const { press, key, text, check, wait, has, state, value } = it
    await come(it)
    await press(`${by('valve which')} button:nth-child(2)`)
    await clear(it)
    await type(it, 'output', 'Dev2/ao1')
    await key('Enter')
    check('it is not offered before it was tested', [await has(by('valve for all')), await text('.line.is-valve .line__more')].join('|'), 'false|Only this page opens it. The experiments open that of their files, Dev1/ao0 in v0.3.')
    await press(ONE)
    await wait(1700)
    await press(by('valve for all'))
    check('then it holds for all', [await state('world.choice.waterOutput'), await text(MESSAGE), await has(by('valve for all')), await value(field('output'))].join('|'), 'Dev2/ao1|All experiments on this PC open Dev2/ao1 now.|false|Dev2/ao1')
    check('what was typed stays on this PC, and not that no animal was there', await state('JSON.stringify(world.valve.kept)'), '{"valve":"output","texts":{"output":"","volts":"5","ms":"70","pulses":"100","every":"500"},"points":[]}')
  },
  async 'a series is weighed' (it) {
    const { open, press, key, write, text, check, has, count, run, wait, state } = it
    await open('valve-test-done')
    await run(`document.querySelector('${field('weighed')}').focus()`)
    await write('0,562 g')
    check('what a pulse gave', await text('.gives'), /^5\.62\s?\u00b5l a pulse$/)
    await key('Enter')
    check('Enter keeps the point, once', [await count('.point:not(.is-head)'), await has(field('weighed')), await asked(it)].join('|'), '1|false|rig 100 70')
    check('with its day and its weight', await text('.point:not(.is-head)'), /^70 ms 5\.62 \u00b5l \u2013 2026-12-24$/)
    await run('(() => { navigator.clipboard.writeText = async (text) => { globalThis.copied = text } })()')
    await wait(500)
    await press(by('valve copy'))
    check('as the rig file wants it', [await run('globalThis.copied'), await text(MESSAGE)].join('|'), '"valve": {\n  "points": [[70, 5.62]],\n  "date": "2026-12-24",\n  "note": "100 pulses each, weighed with the valve test"\n}|Copied. It belongs into "calibration" of the rig file, beside that of the ball.')
    await press(by('valve remove 0'))
    check('taken away, it can be weighed once more', [await count('.point'), await has(field('weighed')), await state('world.valve.kept.points.length')].join('|'), '0|true|0')
    await open('valve-test-weighed-wrong')
    check('what goes down is marked, and no rig file gets it', [await text('.point.is-wrong:last-of-type .why') ?? await count('.point.is-wrong'), await isOff(it, by('valve copy'))].join('|'), '2|true')
    await press(by('valve remove 3'))
    await press(by('valve remove 2'))
    check('until it is taken away', [await count('.point.is-wrong'), await isOff(it, by('valve copy'))].join('|'), '0|false')
  },
  async 'a real valve behind a simulated one' (it) {
    const { open, press, text, check, has } = it
    await open('valve-test-simulated-done')
    check('what came of a simulated one says so', [await text(STATE), await text(figure('pulses'))].join('|'), 'Simulated: 100 pulses|100')
    await press(`${by('valve which')} button:nth-child(2)`)
    check('and is not told of the real one that is chosen then', [await text(STATE), await text(figure('pulses')), await has('.voice.is-warned')].join('|'), 'Ready|\u2013|false')
    await press(ONE)
    check('which the next press opens', await asked(it), 'simulated 100 70,output 1 70')
  },
  async 'a valve that nobody has closed' (it) {
    const { open, press, text, check, has, wait, key } = it
    await open('valve-test-late')
    check('a pulse that should be over long ago is told', [await text(STATE), await text(figure('valve')), await isOff(it, STOP)].join('|'), 'The valve has not closed|open|false')
    await open('valve-test-closing')
    check('another program closes it', [await text(STATE), await text(figure('valve')), await isOff(it, STOP)].join('|'), 'Closing the valve|open?|true')
    await open('valve-test-may-be-open')
    check('if that fails it is the alarm of the program', [await text(STATE), await isOff(it, ONE)].join('|'), 'The valve may be open|true')
    await key('2', CTRL)
    await wait(500)
    check('on the other page, too', await text('.band__voice'), 'The valve may be open')
    await key('1', CTRL)
    await wait(600)
    await press(by('water-shut'))
    check('with the water shut off it can be tested', await text('.facts'), /^The water was shut off by hand at \d\d:\d\d/)
    await press(`${by('valve water on')} button`)
    check('and somebody says there when it is on again', [await it.state('view.waterShutAt'), await has(by('valve water on'))].join(), ',false')
  },
}
