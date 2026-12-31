// The mazes of the states: those of public/mazes as they are, and four that are made up (../mazes), one of them with two
// mistakes for the check. Two of the made-up ones are what the file dialog brings.
import type { V0SceneConfig } from '../../../src/compat/v0/config.ts'
import hallway06 from '../mazes/Hallway06.json'
import squareArena from '../mazes/SquareArena.json'
import tMaze from '../mazes/TMaze.json'
import zigzag from '../mazes/Zigzag.json'

export interface Maze {
  name: string
  config: V0SceneConfig
  /** Where its images lie, as src/utils/resolveAssetPath.js takes it */
  basePath: string
  /** The file that a person has imported; '' for one that lies in public/mazes */
  path: string
}

/** The images of the made-up ones are those of a shipped one */
const IMAGES = 'mazes/Hallway04/'
const madeUp = (config: unknown, path = ''): Maze => ({ name: (config as { name: string }).name, config: config as V0SceneConfig, basePath: IMAGES, path })

async function shipped(name: string, folder = `mazes/${name}/`): Promise<Maze> {
  return { name, config: await fetch(`/${folder}${name}.json`).then(answer => answer.json()), basePath: folder, path: '' }
}

export async function loadMazes(): Promise<{ mazes: Maze[], outside: Maze[] }> {
  const [hallway04, hallway01, hallway02, corridor, serial, fog, example] = await Promise.all([
    ...['Hallway04', 'Hallway01', 'Hallway02', 'LCorridor', 'HallwaySerialMigrated', 'Hallway_fog'].map(name => shipped(name)), shipped('Example01', 'mazes/'),
  ])
  return {
    mazes: [hallway04!, hallway01!, hallway02!, corridor!, madeUp(zigzag), madeUp(squareArena, 'D:\\mazes\\SquareArena\\SquareArena.json'), serial!, fog!, example!],
    outside: [madeUp(tMaze, 'D:\\mazes\\TMaze\\TMaze.json'), madeUp(hallway06, 'D:\\mazes\\Hallway06\\Hallway06.json')],
  }
}
