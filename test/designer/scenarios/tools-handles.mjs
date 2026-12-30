// Every handle of every kind of thing, dragged with the real mouse, in perspective and from above, and
// what it changed in the file. The pictures show the handles at rest, one that is pointed at and what a
// drag shows: are they where a person expects them, readable, and out of each other's way?
import { add, by, handles, node, open, same, select, setup, view, world } from './tools-select.mjs'

export const options = { timeout: '110' }

const THINGS = [
  { type: 'box', id: 'block', size: [14, 12, 8], position: [28, 6, 50], yaw: 20 }, { type: 'cylinder', id: 'pillar', radius: 4, height: 14, position: [28, 7, 75] },
  { type: 'sphere', id: 'ball', radius: 5, position: [50, 5, 60] }, { type: 'box', id: 'crumb', size: [3, 3, 3], position: [50, 1.5, 85] },
  { type: 'plane', id: 'cue', size: [8, 8], position: [-20, 5, -4.95] }
]
const KINDS = [['wall', 'object:stemLeft'], ['floor', 'object:stemFloor'], ['box', 'object:block'], ['cylinder', 'object:pillar'], ['ball', 'object:ball'], ['small', 'object:crumb'],
  ['panel', 'object:cue'], ['zone', 'zone:goalLeft'], ['spawn', 'spawn:start'], ['light', 'light:0'], ['sun', 'light:1'], ['several', 'object:stemLeft', 'object:stemRight'], ['group', 'object:rightArm']]

export default async ({ page, shot, check }) => {
  await open(page)
  await add(page, THINGS)
  await page.evaluate(() => {
    window.lab.model.doc.edit('Lights', ({ world }) => {
      world.lights = [{ type: 'point', position: [-25, 22, 50], intensity: 1000 }, { type: 'directional', position: [-45, 30, 60], target: [-30, 0, 70] }]
    })
  })
  /** Drags a handle by some pixels, looks, lets go, reads what came of it, and takes it back. */
  const pull = async (name, refs, id, dx, dy, read, type) => {
    await select(page, ...refs)
    const { [id]: handle, ...others } = await handles(page)
    if (!check(`${name}: there is a handle ${id}`, !!handle, Object.keys(others))) return null
    await page.drag(handle, by(handle, dx, dy), { hold: true, steps: 8 })
    if (type) await page.type(type)
    await shot(name)
    await page.release()
    const result = await read()
    await page.press('Control+z')
    return result
  }
  const near = (value, wanted, off = 1e-6) => Math.abs(value - wanted) <= off
  const get = id => () => node(page, id)

  // ---- at rest ----
  for (const [name, ...refs] of KINDS) {
    await select(page, ...refs)
    const all = Object.entries(await handles(page))
    const close = all.flatMap(([a, p], i) => all.slice(i + 1).filter(([, q]) => Math.hypot(p.x - q.x, p.y - q.y) < 15).map(([b]) => `${a} ${b}`))
    check(`${name}: no two handles closer than 16 pixels`, close.length === 0, close)
    if (['wall', 'box', 'zone', 'spawn', 'small', 'several'].includes(name)) await shot(`rest-${name}`)
  }
  await select(page, 'object:block')
  await page.move((await handles(page))['face:2:1'])
  await shot('pointed-at')

  // ---- in perspective ----
  let wall = await pull('wall-height', ['object:stemLeft'], 'face:1:1', 0, -50, get('stemLeft'))
  check('a wall grows by its upper edge', wall?.height > 12 && wall.base === undefined && Number.isInteger(wall.height), wall)
  wall = await pull('wall-thickness', ['object:stemLeft'], 'face:2:1', 22, 13, get('stemLeft'))
  check('and thicker by its side, the other side stays', wall?.thickness > 1 && near(wall.from[0] - wall.thickness / 2, -6), wall)
  const corner = await pull('wall-corner', ['object:stemLeft'], 'end:from', 45, 45, async () => [await node(page, 'stemLeft'), await node(page, 'stemEnd')])
  check('the corner stays a corner', corner && near(corner[0].from[0] - corner[1].to[0], 0.5) && near(corner[0].from[1] - corner[1].to[1], -0.5) && corner[0].from[1] !== 105, corner)
  const box = await pull('box-side', ['object:block'], 'face:2:1', -30, 60, get('block'), '14')
  check('a face goes as far as was typed', box?.size[2] === 14 && box.size[0] === 14 && box.yaw === 20, box)
  const lifted = await pull('box-lift', ['object:block'], 'lift', 0, -70, get('block'))
  check('the pill lifts', lifted?.position[1] > 6 && lifted.position[0] === 28 && lifted.position[2] === 50, lifted)
  const turned = await pull('box-turn', ['object:block'], 'turn', 95, 5, get('block'))
  check('turns stop at steps of 15 degrees', turned && turned.yaw % 15 === 0 && turned.yaw !== 20, turned)
  const pillar = await pull('cylinder-radius', ['object:pillar'], 'radius', 30, 0, get('pillar'))
  check('a cylinder keeps its middle', pillar?.radius > 4 && same(pillar.position, [28, 7, 75]), pillar)
  const ball = await pull('ball-radius', ['object:ball'], 'radius', 30, 0, get('ball'), '7.5')
  check('a ball takes an exact radius', ball?.radius === 7.5, ball)
  const cue = await pull('panel-edge', ['object:cue'], 'face:0:1', 40, 13, get('cue'))
  check('a panel grows by its edge', cue?.size[0] > 8 && near(cue.position[0] - cue.size[0] / 2, -24), cue)
  const zone = await pull('zone-side', ['zone:goalLeft'], 'face:0:1', 60, 18, async () => (await world(page)).zones.goalLeft)
  check('a zone, too', zone?.size[0] > 10 && near(zone.position[0] - zone.size[0] / 2, -45), zone)
  const spawn = await pull('spawn-heading', ['spawn:start'], 'heading', -90, -20, async () => (await world(page)).spawns.start)
  check('a spawn looks where its knob goes', spawn && spawn.heading > 0 && spawn.heading % 15 === 0, spawn)
  const light = await pull('light-height', ['light:0'], 'lift', 0, -80, async () => (await world(page)).lights[0])
  check('a light rises', light?.position[1] > 22 && light.position[0] === -25, light)
  const sun = await pull('sun-aim', ['light:1'], 'aim', 60, 30, async () => (await world(page)).lights[1])
  check('a directional light points elsewhere', sun && !same(sun.target, [-30, 0, 70]) && same(sun.position, [-45, 30, 60]), sun)
  const arm = await pull('group-turn', ['object:rightArm'], 'turn', 70, 30, get('rightArm'))
  check('a group turns as a whole', arm && arm.yaw % 15 === 0 && arm.yaw !== 0, arm)
  const both = await pull('several-move', ['object:stemLeft', 'object:stemRight'], 'move', 70, 60, async () => [await node(page, 'stemLeft'), await node(page, 'stemRight')])
  check('several things keep their distance', both && near(both[1].from[0] - both[0].from[0], 11) && both[0].from[0] !== -5.5, both)

  // ---- from above, in the dark ----
  await setup(page, { theme: 'dark' })
  await view(page, 'top')
  await select(page, 'zone:goalLeft')
  await shot('top-rest-zone')
  const side = await pull('top-zone', ['zone:goalLeft'], 'face:2:1', 0, 30, async () => (await world(page)).zones.goalLeft)
  check('from above a zone has all four sides', side?.size[2] > 10 && near(side.position[2] - side.size[2] / 2, -5), side)
  const run = await pull('top-wall', ['object:stemLeft'], 'end:from', 2, 70, get('stemLeft'))
  check('a wall runs on along its line', run?.from[0] === -5.5 && run.from[1] > 105, run)
  const round = await pull('top-turn', ['object:block'], 'turn', 40, -40, get('block'))
  check('and turns', round && round.yaw % 15 === 0, round)
  await view(page, 'front')
  const up = await pull('front-move', ['object:ball'], 'move', 60, -90, get('ball'))
  check('in the front view a move goes up, too', up?.position[1] > 5 && up.position[0] > 50 && up.position[2] === 60, up)
}
