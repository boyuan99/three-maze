// The port of the ball, the output of the valve and the folder of the data, chosen on the page of an experiment for this PC (src/control/rest/PcChoice.vue).
// Each part has a name and works a page of its own; what it gets are the helpers of electronHands.cjs.
const CTRL = ['control'], SHIFTED = ['control', 'shift'], BARE = { types: false }
const STATE = '.voice__state', MESSAGE = '.message', WHY = '.own__why'
const cell = name => `[data-key="cell ${name}"]`, own = what => `[data-key="own ${what}"]`, row = name => `[data-key="row experiment serial_custom_experiment_${name}_experiment.py"]`
const BALL = own('ballPort'), WATER = own('waterOutput'), DATA = own('dataFolder')
const item = label => `[...document.querySelectorAll('.menu__item')].find(one => one.textContent.trim().startsWith(${JSON.stringify(label)}))`
/** Opens a menu, and presses one of its lines */
async function pick (it, menu, label) {
  await it.press(menu)
  await it.until('.menu__item')
  const place = await it.run(`(() => { const { left, top, width, height } = ${item(label)}?.getBoundingClientRect() ?? {}; return width ? [Math.round(left + width / 2), Math.round(top + height / 2)] : null })()`)
  if (!place) throw new Error(`no menu has ${label}`)
  await it.press(place)
  await it.wait(300)
}
const lines = it => it.run(`[...document.querySelectorAll('.menu__item')].map(one => one.innerText.replace(/\\s+/g, ' ').trim()).join('|')`)
const kept = it => it.state('JSON.stringify(Object.values(world.choice))')
/** Ends the session that runs, and waits until the page is at rest */
async function endIt (it) {
  await it.key('e', CTRL)
  await it.wait(500)
  await it.key('e', SHIFTED)
  await it.wait(1900)
}

export default {
  async 'another port of those that Windows has' (it) {
    const { open, press, key, text, check, has, state } = it
    await open('port-missing')
    check('the page says what is wrong first', await text(STATE), 'COM3 is not there')
    await press(BALL)
    check('the ports of Windows are there with their devices', await lines(it), 'COM4 USB Serial Device|COM1 Communications Port|Another port')
    await key('Escape')
    check('Escape chooses nothing', [await kept(it), await text(STATE)].join('|'), '[null,null,null]|COM3 is not there')
    await pick(it, BALL, 'COM4')
    check('it holds, is marked, and the page is ready', [await text(STATE), await text(cell('Ball'))].join('|'), 'Ready|Ball COM4 chosen here Windows has it: USB Serial Device. Open the serial monitor')
    await press(row('hallway01'))
    await it.wait(300)
    check('for every experiment', await text(cell('Ball')), /^Ball COM4 chosen here/)
    await press(BALL)
    check('the way back names what the file has', await lines(it), 'COM4 USB Serial Device|COM1 Communications Port|Another port|As in the file (COM3)')
    await key('Escape')
    // The serial monitor goes with it
    await press('[data-key="act monitor"]')
    check('the serial monitor has it, too', await text(STATE), 'COM4 is closed')
    await key('1', CTRL)
    await pick(it, BALL, 'As in the file')
    check('and back', [await text(STATE), await has('.own__mark'), await kept(it)].join('|'), 'COM3 is not there|false|[null,null,null]')
    check('nothing has been started', await state('world.count("openScene")'), 0)
  },
  async 'a port that is typed' (it) {
    const { open, press, key, write, text, check, has, focused, value, state } = it
    await open('idle')
    await pick(it, BALL, 'Another port')
    check('the field stands in its place, with what holds', [await focused(), await value(`input${BALL}`)].join('|'), 'own ballPort|COM3')
    await write('COM 12')
    await key('Enter')
    check('what is no port is refused where it stands, and can be mended', [await text(WHY), await focused(), await kept(it)].join('|'), 'This is no name of a port, such as COM12 or /dev/ttyUSB0.|own ballPort|[null,null,null]')
    await key('a', CTRL)
    await write('com12')
    check('the reason goes with the next letter', await has(WHY), false)
    await key('Enter')
    await it.wait(300)
    check('and what is one holds, as Windows writes it', [await text(STATE), await text(`${cell('Ball')} .own`)].join('|'), 'COM12 is not there|COM12 is not there chosen here')
    check('no key goes into a field any more', await has(`input${BALL}`), false)
    await pick(it, BALL, 'Another port')
    await write('x')
    await key('Escape')
    check('Escape lets it be', [await kept(it), await has(`input${BALL}`), await focused()].join('|'), '[null,"COM12",null]|false|own ballPort')
    await pick(it, BALL, 'Another port')
    await write('COM1')
    await it.run(`document.querySelector('input${BALL}').dispatchEvent(new FocusEvent('blur')), 0`)
    await it.wait(100)
    check('a look at another program takes nothing', [await kept(it), await value(`input${BALL}`)].join('|'), '[null,"COM12",null]|COM1')
    await key('a', CTRL)
    await write('nothing')
    await press(STATE)
    await it.wait(300)
    check('whoever goes elsewhere is told that it was not taken, and finds it there', [await text(MESSAGE), await text(WHY), await value(`input${BALL}`), await kept(it)].join('|'), 'This is no name of a port, such as COM12 or /dev/ttyUSB0.|This is no name of a port, such as COM12 or /dev/ttyUSB0.|nothing|[null,"COM12",null]')
    await press(row('hallway01'))
    await it.wait(300)
    check('on the page of another experiment stands what holds', await text(`${cell('Ball')} .own`), /^COM12 is not there/)
    await press('[data-key="animal none"]')
    await key('Enter', CTRL)
    await it.later(4)
    check('and nothing is in the way of a start', await state('world.count("openScene")'), 1)
  },
  async 'Run while a port is typed' (it) {
    const { open, press, key, write, text, check, focused, state } = it, opened = () => state('world.count("openScene")')
    await open('port-missing')
    await pick(it, BALL, 'Another port')
    for (const [how, run] of [['the key', () => key('Enter', CTRL)], ['a press', () => press('[data-key="run"]')]]) {
      await key('a', CTRL)
      await write('COM 4')
      await run()
      await it.later(4)
      check(`${how} starts nothing with the port of the file while another one is meant`, [await opened(), await text(WHY), await focused()].join('|'), '0|This is no name of a port, such as COM12 or /dev/ttyUSB0.|own ballPort')
    }
    await key('a', CTRL)
    await write('com4')
    await key('Enter', CTRL)
    await it.later(4)
    check('with a port it is taken, and the session opens that', [await text(STATE), await state('session.status.port'), await kept(it)].join('|'), 'Running|COM4|[null,"COM4",null]')
  },
  async 'the folder of a PC without that drive' (it) {
    const { open, press, key, text, check, state, has } = it
    await open('disk-missing')
    check('first the page says it', [await text(STATE), await text(cell('Data'))].join('|'), 'No data can be written|Data D:\\three-maze-data It cannot be written to. Is the disk there, and not full? Choose another folder')
    await press('[data-key="act choose-folder"]')
    await it.wait(300)
    check('without a choice in the dialog all is as it was', [await text(STATE), await kept(it), await has(MESSAGE)].join('|'), 'No data can be written|[null,null,null]|false')
    await state('world.folderDialog.push("E:\\\\mice")')
    await press('[data-key="act choose-folder"]')
    await it.wait(300)
    check('with one the page is ready at once', [await text(STATE), await text(cell('Data'))].join('|'), 'Ready|Data E:\\mice chosen here 512 GB free there is no file of a session in it yet')
    await key('Enter', CTRL)
    await it.later(4)
    check('the session writes into it', [await text(STATE), await state('session.status.dataFile')].join('|'), /^Running\|E:\\mice\\hallway04_experiment-/)
    await endIt(it)
    check('and it holds for the next one', await text(cell('Data')), /^Data E:\\mice chosen here/)
    await state('world.folderDialog.push("F:\\\\other")')
    await pick(it, DATA, 'Choose another folder')
    check('the menu chooses, too', await text(cell('Data')), /^Data F:\\other chosen here /)
    await state('world.folderDialog.push("C:\\\\Users\\\\somebody\\\\Documents\\\\hallway cohort 3\\\\behaviour")')
    await pick(it, DATA, 'Choose another folder')
    const [x, y] = await it.at(`${cell('Data')} .mark`)
    check('a long path does not push the mark away', await it.run(`document.elementFromPoint(${x}, ${y}).innerText`), 'chosen here')
    await pick(it, DATA, 'As in the file (D:\\three-maze-data)')
    check('and leads back', await text(STATE), 'No data can be written')
  },
  async 'the output of the valve' (it) {
    const { open, key, write, text, check } = it
    await open('idle')
    check('it stands beside the water', await text(WATER), 'Dev1/ao0')
    await pick(it, WATER, 'Another output')
    await write('Dev2')
    await key('Enter')
    check('it needs a card and a channel', await text(WHY), 'An output has the name of its card and that of its channel, such as Dev1/ao0.')
    await key('a', CTRL)
    await write('Dev2/ao1')
    await key('Enter')
    await it.wait(300)
    check('then it holds', [await text(`${cell('Water')} .own`), await kept(it)].join('|'), /Dev2\/ao1.*\|\[null,null,"Dev2\/ao1"\]$/)
    await pick(it, WATER, 'As in the file (Dev1/ao0)')
    check('and back', await text(`${cell('Water')} .own`), 'Dev1/ao0')
  },
  async 'no flush while another output is typed' (it) {
    const { open, press, key, write, text, check, focused, has, state } = it, flushes = () => state('world.asked.filter(([what]) => what === "flushLine").length')
    await open('v1-rest')
    await pick(it, WATER, 'Another output')
    await write('Dev2')
    await press('[data-key="flush"]')
    await it.wait(600)
    await press('[data-key="flush start"]')
    await it.wait(300)
    check('the valve of the last output stays closed', [await flushes(), await has('.popover'), await text(WHY), await focused()].join('|'), '0|false|An output has the name of its card and that of its channel, such as Dev1/ao0.|own waterOutput')
    await key('a', CTRL)
    await write('Dev2/ao1')
    await press('[data-key="flush"]')
    await it.wait(600)
    await press('[data-key="flush start"]')
    check('with one it is that which opens', [await flushes(), await kept(it)].join('|'), '1|[null,null,"Dev2/ao1"]')
  },
  async 'by the keys alone' (it) {
    const { open, key, text, check, run, focused } = it
    await open('port-missing')
    await run('document.querySelector(\'[data-key="own ballPort"]\').focus(), 0')
    await key('Enter', [], BARE)
    await it.until('.menu__item')
    await key('Enter')
    await it.wait(300)
    check('Enter opens it, and takes the first', await text(STATE), 'Ready')
    check('the keyboard stays there', await focused(), 'own ballPort')
  },
  async 'an experiment that does not ask for what is chosen' (it) {
    const { open, text, check, has } = it
    await open('own-passed-by')
    check('its own port stands there, and why it is not the chosen one', await text(cell('Ball')), /^Ball COM3 is not there COM4, chosen for this PC, does not count here\./)
    check('nothing is offered that would change nothing', [await has(BALL), await has(WATER), await has(DATA)].join(), 'false,false,false')
    check('the page is not simply ready', await has('.voice.is-warned'), true)
  },
  async 'a start that fails leads to the choice' (it) {
    const { open, press, text, check, focused, state } = it
    await open('failed-missing')
    check('it says where', await text('.voice'), /choose it on the page of the experiment, beside Ball/)
    await press('[data-key="choose port"]')
    await it.wait(500)
    check('the failed start gives its place, and the keyboard is there', [await text(STATE), await focused(), await state('world.shown')].join('|'), 'COM3 is not there|own ballPort|')
    await pick(it, BALL, 'COM4')
    check('it can run now', await text(STATE), 'Ready')
    await open('v1-failed-card')
    check('so does one of v1 whose card has another name', await text('.voice'), /^Dev1\/ao0 cannot be used .* choose the output beside Water on the page of the experiment\./)
    await press('[data-key="choose output"]')
    await it.wait(500)
    check('the keyboard is at the output', await focused(), 'own waterOutput')
  },
  async 'of an experiment of v1' (it) {
    const { open, press, key, write, text, check, focused, state } = it
    await open('v1-rig-elsewhere')
    check('the rig file is that of another PC', await text(STATE), 'COM7 is not there')
    await pick(it, BALL, 'COM3')
    check('its port is chosen, and the folder is what is missing next', [await text(STATE), await text(cell('Ball'))].join('|'), /^No data can be written\|Ball COM3 chosen here setup-2 Windows has it/)
    await state('world.folderDialog.push("E:\\\\mice")')
    await press('[data-key="act choose-folder"]')
    await it.wait(300)
    check('then it asks for the animal', [await text(STATE), await text(cell('Data'))].join('|'), /^Which animal\?\|Data E:\\mice chosen here/)
    // The valve is on a port of its own, and the ball gets the same
    await open('v1-ports-shared')
    check('two devices on one port are told before the start', await text(STATE), 'Two devices on one port')
    await key('Enter', CTRL)
    check('Run says what to do, and brings the keyboard there', [await text(MESSAGE), await focused(), await state('world.count("openScene")')].join('|'), 'Two devices on one port. First choose another one for the ball.|own ballPort|0')
    await pick(it, BALL, 'As in the file (COM3)')
    check('and the ball is well again', await text(cell('Ball')), /^Ball COM3 rig-c Windows has it/)
    // One without a ball has no port to choose
    await open('v1-rest-simulated')
    check('a simulated rig has a folder alone', [await it.has(BALL), await it.has(WATER), await it.has(DATA)].join(), 'false,false,true')
    await write('')
  },
  async 'a port of the serial monitor that Windows does not list' (it) {
    const { open, key, write, text, value, check } = it
    await open('serial-closed')
    await pick(it, '[data-key="port"]', 'Another port')
    check('it is typed in the place of the list', await value('[data-key="port"] input'), 'COM3')
    await write('com12')
    await key('Enter')
    await it.wait(100)
    check('and stands there as Windows writes it', await text(STATE), 'COM12 is closed')
  }
}
