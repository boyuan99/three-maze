// A monkey at the view cube: it presses, drags, turns the wheel, types and goes to another world, another size
// or another look before the camera has come to rest, in any order and as fast as it can. Whenever it stops
// for a moment everything has to agree: the word above the drawing, what the cube says and the camera; the
// camera stands above the floor and sees through the lens it has at rest; and a press that was let come to
// its end has led where the status line said.
//
// It is the same monkey every time: SEEDS and STEPS in the environment ask for others.
import { open } from './tools-select.mjs'
import { cubeOf } from './view-cube.mjs'

export const options = { size: '1600x1000', timeout: 90 }

const DEG = Math.PI / 180
const KEYS = ['1', '2', '3', '4', 'Shift+1', 'Shift+2', 'Shift+3', 'Home', '.']
const ON_THE_CUBE = [
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Shift+ArrowLeft', 'Shift+ArrowRight', 'Enter', 'Home'
]

/** The same numbers for the same seed, 0 to 1. */
function numbers (seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export default async ({ page, shot, check, sleep }) => {
  const { on, motion } = cubeOf(page, shot)
  const seeds = (process.env.SEEDS ?? '1,2,3').split(',').map(Number), steps = Number(process.env.STEPS ?? 50)
  for (const seed of seeds) {
    const random = numbers(seed * 7919), any = list => list[Math.floor(random() * list.length)]
    const between = (a, b) => Math.round(a + (b - a) * random())
    await open(page, 'maze=tMaze')
    await motion('no-preference')
    await page.evaluate(async () => {
      const { doc } = window.lab.model
      window.first = doc.worldId
      const { duplicateWorld } = await import('/src/designer/core/worlds.ts')
      doc.edit('Duplicate the world', ({ file, worldId }) => duplicateWorld(file, worldId), { whole: true })
    })
    let size = [1600, 1000]
    const anywhere = () => ({ x: between(90, size[0] - 60), y: between(60, size[1] - 60) })
    const atCube = () => on(between(-40, 40), between(-40, 40))
    const keys = async (list) => { for (const chord of list) await page.press(chord, { settle: between(5, 90) }) }
    const DEEDS = [
      [10, async () => { await page.click(await atCube(), { count: any([1, 1, 2]), settle: between(5, 200) }) }],
      [5, async () => { await page.drag(await atCube(), anywhere(), { steps: between(2, 6), settle: 5 }) }],
      [5, async () => {
        const [button, modifiers] = any([['right', []], ['middle', []], ['middle', ['shift']], ['right', ['shift']]])
        await page.drag(any([await atCube(), anywhere()]), anywhere(), { button, modifiers, steps: 4, settle: 5 })
      }],
      [5, async () => {
        await page.wheel(any([await atCube(), anywhere()]), any([-240, -120, 120, 240]), { settle: 5 })
      }],
      [6, async () => { await keys([any(KEYS), any(KEYS)]) }],
      [4, async () => {
        await page.evaluate(() => document.querySelector('.vp-cube').focus())
        await keys([any(ON_THE_CUBE), any(ON_THE_CUBE), 'Escape'])
      }],
      [3, async () => {
        const ref = any(['object:stemLeft', 'zone:goalRight', 'spawn:start', 'object:floors', null])
        await page.evaluate(ref => window.lab.model.doc.select(ref ? [ref] : []), ref)
      }],
      [2, async () => {
        await page.evaluate(() => {
          const { doc } = window.lab.model
          doc.enter(Object.keys(doc.file.worlds).find(name => name !== doc.worldId))
        })
      }],
      [1, async () => {
        size = any([[1600, 1000], [900, 620], [460, 400]])
        await page.resize(...size)
      }],
      [1, async () => {
        const change = any([{ theme: 'dark' }, { theme: 'light' }, { shading: 'stimulus' }, { shading: 'studio' }])
        await page.evaluate(change => window.lab.set(change), change)
      }],
    ]
    const all = DEEDS.reduce((sum, [weight]) => sum + weight, 0)
    const wrong = []
    for (let i = 0; i < steps; i++) {
      let left = random() * all
      const [, deed] = DEEDS.find(([weight]) => (left -= weight) < 0)
      await deed()
      if (i % 5 < 4) continue
      await sleep(420)
      const now = await page.evaluate(async () => {
        const { wordsFor } = await import('/src/designer/viewport/cube.ts')
        const { viewport, bench, stage } = window.lab
        const { kind, position: p, target: t, zoom, turn = 0 } = viewport.camera()
        const way = t.map((v, i) => v - p[i]), level = Math.hypot(way[0], way[2])
        const pitch = kind === 'top' ? Math.PI / 2 : Math.atan2(-way[1], level)
        const yaw = kind === 'top' ? turn * Math.PI / 180 : level > 1e-6 ? Math.atan2(-way[0], -way[2]) : 0
        // Straight ahead, and a little to the right of there, as the page draws it
        const right = [Math.cos(yaw), 0, -Math.sin(yaw)], beside = t.map((v, i) => v + right[i])
        const [a, b] = [stage.toScreen(t), stage.toScreen(beside)]
        return {
          kind, bench: bench.view, height: p[1], pitch, zoom, away: Math.hypot(...way), scale: b.x - a.x,
          at: [a.x, a.y], plate: [innerWidth, innerHeight], words: wordsFor({ yaw, pitch }),
          says: document.querySelector('.vp-cube').getAttribute('aria-valuetext')
        }
      })
      const scale = now.kind === 'perspective'
        ? now.plate[1] / (2 * Math.tan(9.5 * DEG) * now.away) : now.zoom
      const faults = [
        now.kind !== now.bench && 'the word is another',
        now.kind === 'perspective' && now.height <= 0 && 'under the floor',
        !now.says.startsWith(`Looks ${now.words},`) && 'the cube says something else',
        now.says.endsWith('flat') !== (now.kind !== 'perspective') && 'flat or not',
        Math.abs(now.scale / scale - 1) > 1e-3 && 'another lens',
        Math.hypot(now.at[0] - now.plate[0] / 2, now.at[1] - now.plate[1] / 2) > 1 && 'the middle is elsewhere',
      ].filter(Boolean)
      if (faults.length) wrong.push({ step: i, faults, ...now })
      if (faults.length && wrong.length === 1) await shot(`wrong-${seed}`)
    }
    check(`after ${steps} deeds of monkey ${seed} everything agrees`, wrong.length === 0, wrong.slice(0, 3))
    // It has moved the camera and nothing else
    check('and nothing in the experiment has changed',
      (await page.evaluate(() => window.lab.model.doc.undoLabel)) === 'Duplicate the world')
    // Whatever it has done, a press leads where it says
    await page.resize(1600, 1000)
    await page.press('Home', { settle: 450 })
    await page.evaluate(() => document.querySelector('.vp-cube').focus())
    await page.press('Home', { settle: 450 })
    await page.click(await on(-14, 12), { settle: 450 })
    const says = await page.evaluate(() => document.querySelector('.vp-cube').getAttribute('aria-valuetext'))
    check('and a press leads where it says', says === 'Looks from the front, flat', says)
    await shot(`monkey-${seed}`)
  }
}
