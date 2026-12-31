// The lines of a list under the hand: what is pressed stays where it is, whatever comes to stand above the list then. Each part has a name and works
// a page of its own; what it gets are the helpers of electronHands.cjs.

/** Follows a line, which `code` finds, by what each frame has shown of it, until told() is asked */
const follow = (it, code) => it.run(`(() => {
  const line = ${code}, { port1, port2 } = new MessageChannel(), seen = []
  let isOn = true
  // What comes behind a frame has its paint before it
  const next = () => requestAnimationFrame(() => port2.postMessage(0))
  port1.onmessage = () => { seen.push(line.isConnected ? line.getBoundingClientRect().top : null); if (isOn) next() }
  next()
  globalThis.followed = { end () { isOn = false; return seen } }
})()`)
const told = it => it.run('followed.end()')
/** Of the lines that are seen as a whole one of v1, or of v0.3 if there is one, high or low in the list */
const seen = (isV1, share) => `(() => {
  const all = [...document.querySelectorAll('.lower [role=option]')].filter((one) => {
    const { left, top, bottom } = one.getBoundingClientRect()
    return one.ariaSelected !== 'true' && !one.dataset.key.includes(' tool ') && [top + 1, bottom - 2].every(y => one.contains(document.elementFromPoint(left + 300, y)))
  })
  const those = all.filter(one => one.dataset.key.includes('design:') === ${isV1}), some = those.length ? those : all
  return some[Math.round(${share} * (some.length - 1))]
})()`
/** What stands above the list for these two was as different as it can be: three settings and an animal, and nothing at all */
const V1 = 'design:valve-calibration.experiment.json', V03 = 'serial_custom_experiment_zigzag_experiment.py'

/** From one of v1 to one of v0.3 and back, by both buttons and by the key for the menu, in a list that is scrolled to its middle, its end and its beginning */
const pressing = size => async ({ open, run, window, check, wait, press, key, state }) => {
  const before = window.getContentSize()
  window.setContentSize(...size)
  await open('v1-all')
  const moved = [], away = []
  let presses = 0
  // What ran last is at the top, of both versions; by their names they stand side by side in the middle and at the end
  for (const [share, by] of [[0, 'last'], [0.5, 'name'], [1, 'name']]) {
    await state(`(view.sort = { by: '${by}', down: ${by === 'last'} }, 0)`)
    for (const [i, [how, place]] of [['left', 0], ['right', 0.8], ['left', 0.8], ['right', 0], ['key', 0.2], ['key', 0.7]].entries()) {
      const isV1 = i % 2 === 0
      await state(`(control.choose({ kind: 'experiment', id: '${isV1 ? V03 : V1}' }), 0)`)
      await wait(150)
      await run(`(() => { const box = document.querySelector('.rows'); box.scrollTop = ${share} * (box.scrollHeight - box.clientHeight) })()`)
      await wait(100)
      const line = await run(`(globalThis.pressed = ${seen(isV1, place)}, pressed.dataset.key)`), y = await run('pressed.getBoundingClientRect().top')
      await follow({ run }, 'pressed')
      if (how === 'key') {
        await run('pressed.focus({ preventScroll: true })')
        await key('F10', ['shift'])
      } else await press([300, Math.round(y + 15)], { button: how })
      await wait(150)
      const ys = await told({ run }), what = `${line} by ${how} in the list scrolled by ${share}`
      presses++
      if (await run('pressed.ariaSelected') !== 'true') moved.push(`${what} is not chosen`)
      if (ys.length < 3 || ys.some(one => one !== y)) moved.push(`${what} from ${y} to ${[...new Set(ys)].join(' to ')}`)
      if (how === 'left') continue
      const [top, bottom] = await run('(({ top, bottom }) => [top, bottom])(document.querySelector(".popover").getBoundingClientRect())'), isNear = one => one > y - 2 && one < y + 32
      // One that has no room below the line and above it lies over it
      if (!isNear(top) && !isNear(bottom) && !(top < y && bottom > y + 30)) away.push(`${what} at ${y} has its menu from ${top} to ${bottom}`)
      await key('Escape')
      await wait(50)
    }
  }
  // The test of the valve has another page above the list, and no menu
  await state(`(view.sort = { by: 'last', down: true }, control.choose({ kind: 'experiment', id: '${V03}' }), 0)`)
  await wait(150)
  await run(`document.querySelector('[data-key="row tool valve"]').scrollIntoView({ block: 'center' }), 0`)
  await wait(100)
  const at = await run(`(globalThis.pressed = document.querySelector('[data-key="row tool valve"]')).getBoundingClientRect().top`)
  await press([300, Math.round(at + 15)])
  await wait(150)
  const then = await run('pressed.getBoundingClientRect().top')
  if (Math.abs(then - at) > 0.5) moved.push(`the test of the valve from ${at} to ${then}`)
  check(`no line moves in a window of ${size.join(' by ')}`, moved.join('; '), '')
  check('and the menu stands at the line', away.join('; '), '')
  check('of so many presses', presses, 18)
  window.setContentSize(...before)
}

export default {
  'a line pressed in a large window': pressing([1440, 900]),
  'a line pressed in a small window': pressing([1024, 768]),
  'a line pressed in a list of eight lines': pressing([1440, 800]),
  'a line pressed in a list of a few lines': pressing([1440, 676]),
  'a line pressed in a window that scrolls': pressing([960, 600]),
  async 'what comes to stand above the list' ({ open, run, window, check, press, wait, state, text }) {
    const [width, height] = window.getContentSize()
    window.setContentSize(1024, 768)
    await open('v1-all')
    await run('document.querySelector(".rows").scrollTop = 300')
    await wait(200)
    const high = () => run('document.querySelector(".line.is-animal").offsetHeight'), before = await high()
    const under = async (what) => {
      await run(`globalThis.pressed = ${seen(true, 0.5)}, 0`)
      const y = await run('pressed.getBoundingClientRect().top')
      await follow({ run }, 'pressed')
      await what()
      await wait(200)
      const ys = await told({ run })
      return ys.length > 3 && ys.every(one => one === y) || `from ${y} to ${[...new Set(ys)].join(' to ')}`
    }
    check('an animal whose fields take a second line moves none of the others', await under(() => press('[data-key="animal is M0417"]')), true)
    check('they do take one', await high() - before, 31)
    check('nor does it when it goes', await under(() => press('[data-key="animal other"]')), true)
    check('nor a word over the list', await under(() => state('(control.rest.news.change = "hallway02 runs in Hallway_fog", 0)')), true)
    check('nor its end', await under(() => press('[data-key="close-change"]')), true)
    // What is chosen is not to be lost under it, and a list that nobody has scrolled shows its first line
    const isSeen = () => run('(() => { const line = document.querySelector("[role=option][aria-selected=true]"), { left, top } = line.getBoundingClientRect(); return line.contains(document.elementFromPoint(left + 300, top + 2)) })()')
    const scrolled = () => run('document.querySelector(".rows").scrollTop')
    for (const [from, to] of [[0, 0], [60, 60]]) {
      await run(`document.querySelector(".rows").scrollTop = ${from}`)
      await press(await run(`(({ left, top }) => [left + 300, Math.round(top + 15)])(document.querySelectorAll('.lower [role=option]')[${from / 30}].getBoundingClientRect())`))
      await press('[data-key="animal is M0416"]')
      await wait(200)
      check(`what is chosen stays in sight, in a list that is scrolled by ${from}`, [await isSeen(), await scrolled()].join(), `true,${to}`)
      await press('[data-key="animal other"]')
      await wait(200)
    }

    // The line about the last session stands above the list, too
    window.setContentSize(1440, 900)
    await open('ended')
    await run('globalThis.pressed = document.querySelector(\'[data-key="row experiment serial_custom_experiment_l_corridor_experiment.py"]\'), document.querySelector(".rows").scrollTop = 1000')
    await wait(100)
    const y = await run('pressed.getBoundingClientRect().top')
    await press([300, Math.round(y + 15)], { button: 'right' })
    await wait(200)
    check('a press on a line lets it go, and its menu stands at that line', [await text('.voice__state'), await text('h1.name'), Math.abs(await run('document.querySelector(".popover").getBoundingClientRect().top - pressed.getBoundingClientRect().top - 15')) < 2].join(), 'Which animal?,l_corridor,true')
    window.setContentSize(width, height)
  },
  async 'the new version of an experiment' ({ open, press, text, check, run, state, key, write, has }) {
    const chosen = () => run('document.querySelector("[role=option][aria-selected=true]").dataset.key'), isSeen = () => run(`(() => {
      const line = document.querySelector('[role=option][aria-selected=true]'), { left, top, bottom } = line.getBoundingClientRect()
      return [top + 1, bottom - 2].every(y => line.contains(document.elementFromPoint(left + 300, y)))
    })()`)
    await open('new-version')
    check('is told quietly', await text('[data-key="newer"]'), 'There is a new version')
    await press('[data-key="newer"]')
    check('a press chooses it, and it is seen', [await chosen(), await isSeen(), await text('[data-key="newer"]')].join(), 'row experiment design:l-corridor.experiment.json,true,')
    check('directly below the old one', await run('document.querySelector("[role=option][aria-selected=true]").previousElementSibling.dataset.key'), 'row experiment serial_custom_experiment_l_corridor_experiment.py')
    // A search that finds only the old one is over then
    await press('[data-key="row experiment serial_custom_experiment_l_corridor_experiment.py"]')
    await key('f', ['control'])
    await write('LCorridor')
    check('a search that hides it', [await run('document.querySelectorAll("[role=option]").length > 0'), await has('[data-key="row experiment design:l-corridor.experiment.json"]')].join(), 'true,false')
    await press('[data-key="newer"]')
    check('is over then', [await chosen(), await isSeen(), await state('view.query')].join(), 'row experiment design:l-corridor.experiment.json,true,')
    await press('[data-key="row experiment serial_custom_experiment_zigzag_experiment.py"]')
    check('an experiment of one\u2019s own has none', await text('[data-key="newer"]'), null)
  }
}
