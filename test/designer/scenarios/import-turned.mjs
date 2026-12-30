// Walls that stand at an angle, in the stimulus window: the animal glides along them where they are drawn. A corridor
// goes off to the right at 45 degrees, and the animal runs straight ahead, against its left wall. Then a whole
// S-shaped track of the scene designer, whose bends are made of short turned pieces, from the start to the goal.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hands } from './import-experiment.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const options = { size: '1000x640', files: path.join(ROOT, 'public', 'mazes', 'Hallway02'), timeout: 90 }

/** A place so far along the corridor and so far to the right of its middle, [x, z]. */
const at = (along, right) => [(along + right) * Math.SQRT1_2, (right - along) * Math.SQRT1_2]
const wall = (id, right, color) => ({ type: 'wall', id, from: at(-20, right), to: at(120, right), height: 6, thickness: 1, material: color })
const CORRIDOR = {
  format: 'three-maze-experiment', version: '1.0', meta: { title: 'Askew' }, units: { length: 'cm' }, initialWorld: 'corridor',
  worlds: {
    corridor: {
      fall: 'none', environment: { background: '#dfe4ea' }, materials: { left: { color: '#8a5a44' }, right: { color: '#5b7a99' }, floor: { color: '#a8a59c' } },
      objects: [
        { type: 'box', id: 'floor', size: [260, 1, 260], position: [0, -0.5, 0], material: 'floor' },
        wall('leftWall', -5.5, 'left'), wall('rightWall', 5.5, 'right')
      ],
      spawns: { start: { position: [0, 0, 0] } }
    }
  }
}

/** In the page: an S-shaped track with its images, and the places along its middle from the start on, a centimetre apart. */
async function makeTrack () {
  const [{ experimentOf, generatedAssets, generatorById }, { placeOn, wayLength }, { START_GAP }] = await Promise.all([
    import('/src/designer/generators/index.ts'), import('/src/designer/generators/bends.ts'), import('/src/designer/generators/scene.ts')
  ])
  const lane = 60, radius = 15, bend = turn => ({ turn, radius })
  const scene = generatorById('sTrack').build({ form: 'folded', bends: 2, firstBend: 'left', radius, laneLength: lane, width: 10 })
  const { position: [x, , z], heading = 0 } = scene.spawns.start
  const way = { start: [x, z], heading, legs: [{ straight: lane - START_GAP }, bend(180), { straight: lane }, bend(-180), { straight: lane }] }
  return {
    text: JSON.stringify(experimentOf(scene, { title: 'S-shaped track' })), heading: heading * Math.PI / 180,
    images: generatedAssets(scene).map(({ path, bytes }) => ({ path, bytes: [...bytes] })),
    way: Array.from({ length: Math.floor(wayLength(way)) }, (_, i) => placeOn(way, i).at)
  }
}

export default async ({ page, shot, check }) => {
  const { visit, load, open, see } = hands(page)
  fs.writeFileSync(path.join(page.filesDir, 'askew.experiment.json'), JSON.stringify(CORRIDOR))
  await visit()
  const { mazes: [corridor] } = await load('askew.experiment.json')
  await open(corridor)
  await see({ x: 0, y: 0.5, z: 0, theta: 0 })
  await shot('start')

  /**
   * Tells the scene for some seconds, 20 times a second, how fast the animal runs; gives the places it answers with. The
   * samples of an experiment are numbered in one row: with a number that it has had, a scene hears another experiment
   */
  const run = (velocity, seconds) => page.evaluate(async (velocity, seconds) => {
    const socket = window.sockets.at(-1), places = [], send = socket.send
    socket.send = (text) => {
      const { type, data } = JSON.parse(text)
      if (type === 'position_update') places.push([data.x, data.z])
      send.call(socket, text)
    }
    for (let n = 0; n < 20 * seconds; n++) {
      socket.hear({ type: 'serial_data', data: { seq: socket.seq = (socket.seq ?? 0) + 1, velocity, deltaTheta: 0 } })
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    socket.send = send
    return places
  }, velocity, seconds)

  const places = await run({ x: 0, z: -60 }, 2)
  const along = places.map(([x, z]) => (x - z) * Math.SQRT1_2), right = places.map(([x, z]) => (x + z) * Math.SQRT1_2)
  const seen = { along: along.at(-1), left: Math.min(...right), right: Math.max(...right), places: places.length }
  // Its body has a radius of its own, so it never comes nearer to the face of the wall, 5 from the middle
  check('the animal glides along the turned wall', seen.along > 60 && seen.along < 110, seen)
  check('and stays between the walls', seen.left > -5 && seen.right < 5, seen)
  await shot('further on')

  const { text, images, way, heading } = await page.evaluate(makeTrack)
  for (const { path: name, bytes } of [{ path: 's-track.experiment.json', bytes: Buffer.from(text) }, ...images]) {
    fs.mkdirSync(path.dirname(path.join(page.filesDir, name)), { recursive: true })
    fs.writeFileSync(path.join(page.filesDir, name), Buffer.from(bytes))
  }
  await visit()
  const { mazes: [winding] } = await load('s-track.experiment.json')
  await open(winding)
  const [[x, z]] = way
  await see({ x, y: 0.5, z, theta: heading })

  // It steers for a place a little ahead on the middle line, and looks where it goes
  const track = await page.evaluate(async (way, heading) => {
    const socket = window.sockets.at(-1), places = [way[0]], send = socket.send
    socket.send = (text) => {
      const { type, data } = JSON.parse(text)
      if (type === 'position_update') places.push([data.x, data.z])
      send.call(socket, text)
    }
    const off = ([x, z], [px, pz]) => Math.hypot(px - x, pz - z)
    let theta = heading, at = 0, farthest = 0
    for (let n = 0; n < 400 && at < way.length - 1; n++) {
      const here = places.at(-1), near = way.slice(at, at + 15).map(place => off(here, place))
      at += near.indexOf(Math.min(...near))
      farthest = Math.max(farthest, Math.min(...near))
      const [tx, tz] = way[Math.min(way.length - 1, at + 6)], far = off(here, [tx, tz]) || 1
      const wanted = Math.atan2(here[0] - tx, here[1] - tz), turn = Math.atan2(Math.sin(wanted - theta), Math.cos(wanted - theta))
      theta += turn
      const velocity = { x: 70 * (tx - here[0]) / far, z: 70 * (tz - here[1]) / far }
      socket.hear({ type: 'serial_data', data: { seq: socket.seq = (socket.seq ?? 0) + 1, velocity, deltaTheta: turn } })
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return { end: places.at(-1), at, of: way.length, farthest }
  }, way, heading)
  check('it runs the whole S', track.at === track.of - 1, track)
  check('and never leaves the corridor', track.farthest < 5, track)
  await shot('at the goal')

  // Straight into the end wall, which is less than a centimetre behind the last place, from different places and as fast as
  // a rig can report: between two steps of the physics engine the animal may be before the wall and behind it
  const [[ax, az], [bx, bz]] = [way.at(-2), way.at(-1)], beyond = ([x, z]) => (x - bx) * (bx - ax) + (z - bz) * (bz - az)
  const ends = []
  for (const speed of [60, 80, 100, 141]) {
    for (const away of [12, 12.7, 13.4]) {
      await page.evaluate(data => window.sockets.at(-1).hear({ type: 'position_confirm', data }),
        { action: 'set', x: bx - away * (bx - ax), y: 0.5, z: bz - away * (bz - az), theta: heading })
      await page.sleep(40)
      ends.push([speed, away, +Math.max(...(await run({ x: speed * (bx - ax), z: speed * (bz - az) }, 0.4)).map(beyond)).toFixed(2)])
    }
  }
  check('and gets through no wall, however fast', ends.every(([, , end]) => end < 1), ends)
}
