// A v0 maze from a folder outside the repository, with a name that needs encoding, imported into the list of the
// control window and opened with an experiment: its texture and its EXR sky must show.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { hands } from './import-experiment.mjs'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02')
export const options = { size: '1280x720', files: MAZE }

export default async ({ page, shot, check }) => {
  const { visit, load, open, see } = hands(page)
  const folder = path.join(page.filesDir, '实验室 mazes #1', 'Hallway02'), file = path.join(folder, 'Hallway02.json')
  fs.cpSync(MAZE, folder, { recursive: true })
  // Else it would be the shipped one, which is on the list already
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), name: 'From elsewhere' }))
  const asked = []
  page.webContents.session.webRequest.onCompleted((details) => { if (details.url.startsWith('maze:')) asked.push([details.statusCode, details.url]) })

  await visit()
  const { mazes: [maze], why } = await load(file)
  check('it is on the list', maze?.name === 'From elsewhere', why || maze)
  await open(maze)
  await see({ x: 0, y: 0.5, z: 0, theta: 0 })
  const need = ['Chess_Pattern.jpg', 'evening_road_01_puresky_1k.exr']
  check('the texture and the sky came from its folder', need.every(image => asked.some(([, url]) => url.endsWith(image))) && asked.every(([status]) => status === 200), asked)
  await shot('stimulus', { settle: 700 })
}
