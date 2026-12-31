// The window of Look (src/control/look/LookWindow.vue), as the control window has opened it: where one stands, which world it is, something else in
// the same window, and how it ends. That it is a window of its own, and goes with a session, is in test/e2e/look.
const CANVAS = '.look canvas', WORLD = '[data-key="world"]'
const name = it => it.text('.look__name'), seen = it => it.text('.look .is-on')
/** The width of the picture by its height */
const shape = it => it.run(`(({ clientWidth, clientHeight }) => (clientWidth / clientHeight).toFixed(2))(document.querySelector("${CANVAS}"))`)
/** A sum over the picture as it stands on the page: another one as soon as it has changed */
async function picture (it) {
  await it.wait(120)
  const bitmap = (await it.window.webContents.capturePage()).toBitmap(), foot = 4 * bitmap.length / 5
  let sum = 0
  for (let i = 0; i < foot; i += 4) sum = (31 * sum + bitmap[i] + 3 * bitmap[i + 1] + 7 * bitmap[i + 2]) | 0
  return sum
}
const isOpen = it => it.state('world.looked !== null')
/** What somebody looks at next, by a press in the control window */
const showNext = (it, change) => it.run(`(() => { const { world } = globalThis.hands, next = structuredClone(world.looked); (${change})(next, world); void world.electron.openLook(next) })()`)

export default {
  async 'looking round a maze' (it) {
    const { open, press, key, text, check, wait, until } = it
    await open('look')
    await until(CANVAS)
    check('it says what it is, and how large', [await name(it), await text('.look__size'), await it.run('document.title')].join(), /^Hallway04,40.×.200 cm,Hallway04 - Look$/)
    check('from outside at first, all over the window', [await seen(it), await shape(it) === '1.78'].join(), 'From outside,false')
    const outside = await picture(it)
    await it.hold('Right', [], 3)
    const turned = await picture(it)
    check('an arrow key turns it', turned !== outside, true)
    await press('.look .word:not(.is-on)')
    await wait(300)
    check('then at the start, in the shape of the screen of the animal', [await seen(it), await shape(it)].join(), 'At the start,1.78')
    const start = await picture(it)
    check('which is another picture', start !== turned, true)
    // The press on the word has not taken the keys away: they would go along the words
    await it.hold('Up', [], 4)
    check('and one walks on with the keys', [await seen(it), await picture(it) !== start].join(), 'At the start,true')
    await key('Escape', [], { types: false })
    check('Escape closes the window', await isOpen(it), false)
  },
  async 'going through the worlds of an experiment' (it) {
    const { open, press, key, text, has, check, wait, until } = it
    await open('v1-look')
    await until(CANVAS)
    check('it begins with the one that was chosen', [await name(it), await text(WORLD), await it.run('document.title')].join(), 'Three rooms,greyRoom,Three rooms - greyRoom - Look')
    const grey = await picture(it)
    await press(WORLD)
    check('the others are in a list', await text('.list__options'), 'greyRoom blueRoom redRoom')
    await it.hold('Escape', [], 3)
    check('from which Escape leads back, and no further, also if it is held', [await has('.list__options'), await isOpen(it)].join(), 'false,true')
    await wait(500)
    await press(WORLD)
    await key('End', [], { types: false })
    await key('Enter')
    await wait(500)
    check('the world that is chosen there is shown', [await text(WORLD), await picture(it) !== grey].join(), 'redRoom,true')
    await press('.look .word:not(.is-on)')
    check('and stays when somebody goes to the start', [await seen(it), await text(WORLD)].join(), 'At the start,redRoom')
    await key('Escape', [], { types: false })
    check('Escape closes the window', await isOpen(it), false)
  },
  async 'something else in the same window' (it) {
    const { open, check, wait, until, count, text } = it
    await open('look-start')
    await until(CANVAS)
    // Whatever draws can be asked whether it still holds the graphics card
    await it.run('globalThis.before = document.querySelector(".look canvas").getContext("webgl2"), 0')
    await showNext(it, `(next, world) => { const { name, config, basePath } = world.mazes.find(one => one.name === 'Hallway04'); Object.assign(next, { name, maze: { ...config, _basePath: basePath } }) }`)
    await until('.look [data-key="view"]:not([aria-busy])')
    check('it takes the place of the first, seen from outside', [await name(it), await seen(it), await count(CANVAS)].join(), 'Hallway04,From outside,1')
    check('of which nothing goes on drawing', await it.run('before.isContextLost()'), true)
    await showNext(it, `(next) => { next.name = 'l_corridor_with_a_cue_on_the_left_and_a_longer_way_back_for_the_second_week' }`)
    await wait(300)
    it.window.setContentSize(624, 401)
    await wait(300)
    check('a long name gives way, and nothing sticks out', await it.run(`(() => {
      const foot = document.querySelector('.look__foot'), { right } = foot.lastElementChild.getBoundingClientRect(), name = document.querySelector('.look__name')
      return [right <= innerWidth, foot.scrollWidth <= foot.clientWidth, name.scrollWidth > name.clientWidth, name.clientWidth > 90].join()
    })()`), 'true,true,true,true')
    check('and its words are there to the last', await text('.look .words'), 'From outside At the start')
    it.window.setContentSize(1024, 768)
  }
}
