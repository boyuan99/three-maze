// The scene designer's generators (docs/scene-designer.md): mazes and parts from a few parameters, and
// pattern textures with their image files. Whatever is made here is an experiment file of format 1.0
// (ADR-0005) with ordinary PNG files beside it; nothing in it refers back to the generator.
//
// Plain TypeScript without the DOM: the designer's "New experiment" and "Insert" dialogs, the tests
// and scripts in Node call the same functions.
import { EXPERIMENT_FORMAT } from '../../experiment/types.ts'
import type { AssetPath, ExperimentFile, Meta, World } from '../../experiment/types.ts'
import { openField, room } from './mazes/fields.ts'
import { figureEight } from './mazes/figureEight.ts'
import { gridMaze } from './mazes/gridMaze.ts'
import { plusMaze, radialArm, tMaze, yMaze } from './mazes/arms.ts'
import { sTrack } from './mazes/sTrack.ts'
import { linearTrack, serpentine } from './mazes/tracks.ts'
import { corridor, cuePanels, doorway, pillars, steps } from './parts.ts'
import { checkPattern, patternName } from './patterns.ts'
import type { PatternSpec } from './patterns.ts'
import { encodePng, pngText } from './png.ts'
import { renderPattern } from './tiles.ts'
import type { GeneratedScene, Generator, ParameterValues } from './types.ts'

export type * from './types.ts'
export { checkParameters, defaultValues, isVisible } from './parameters.ts'
export {
  checkPattern, contrastOf, cyclesPerDegree, dotsOn, MOST_DOTS, patternColors, patternKind, patternName, patternPeriod, PATTERNS, patternTitle, tileHolding,
} from './patterns.ts'
export type { PatternField, PatternName, PatternSpec } from './patterns.ts'
export { encodePng } from './png.ts'
export { averageColor, renderPattern } from './tiles.ts'
export type { PatternImage } from './tiles.ts'
export { textureName } from './scene.ts'
export {
  gridDistances, gridSize, isOpen, randomMaze, resizeGrid, setGoal, setStart, shortestWay, toggleCell,
} from './grid.ts'

/** Every generator, in the order they are offered: mazes, then parts. */
export const GENERATORS: readonly Generator[] = [
  linearTrack, tMaze, yMaze, plusMaze, radialArm, openField, figureEight, serpentine, sTrack, gridMaze, room,
  corridor, doorway, pillars, steps, cuePanels,
]

const BY_ID = new Map(GENERATORS.map(g => [g.id, g]))

/** The generator with this id; an unknown id is an error in the caller. */
export function generatorById(id: string): Generator {
  const generator = BY_ID.get(id)
  if (!generator) throw new RangeError(`no generator '${id}' (there are ${[...BY_ID.keys()].join(', ')})`)
  return generator
}

/** A generated scene as a world for an experiment's `worlds`; a part stands on its stage. */
export function generatedWorld(scene: GeneratedScene): World {
  const materials = { ...scene.stage?.materials, ...scene.materials }
  return {
    fall: scene.fall,
    environment: scene.environment,
    ...(scene.lights.length ? { lights: scene.lights } : {}),
    ...(Object.keys(scene.textures).length ? { textures: scene.textures } : {}),
    ...(Object.keys(materials).length ? { materials } : {}),
    objects: [...(scene.stage?.objects ?? []), ...scene.objects],
    spawns: scene.spawns,
    ...(Object.keys(scene.zones).length ? { zones: scene.zones } : {}),
  }
}

/** A generated scene as a complete experiment file. */
export function experimentOf(scene: GeneratedScene, meta: Meta): ExperimentFile {
  return {
    format: EXPERIMENT_FORMAT,
    version: '1.0', // one world, and nothing in it that a later version added (ADR-0005 F6)
    meta,
    units: { length: 'cm' },
    // Along a corridor walls and floor are seen at a flat angle, where patterns blur without it
    renderer: { anisotropy: 8 },
    worlds: { maze: generatedWorld(scene) },
    initialWorld: 'maze',
    ...(scene.task ? { task: scene.task } : {}),
  }
}

/** The experiment a generator makes from these values; missing or wrong ones are corrected. */
export function generateExperiment(id: string, values: ParameterValues = {}, meta?: Meta): ExperimentFile {
  const { title, summary, build } = generatorById(id)
  return experimentOf(build(values), meta ?? { title, description: summary })
}

/** Under which keyword a pattern's image file holds the pattern. */
const PATTERN_TEXT = 'three-maze pattern'

/**
 * The image file of a pattern. The pattern itself is noted in the file (a PNG text), so that the
 * designer can open the image again and change it; nothing else reads the note.
 */
export function patternFile(pattern: PatternSpec): { path: AssetPath, bytes: Uint8Array } {
  const { spec } = checkPattern(pattern)
  const note = { [PATTERN_TEXT]: JSON.stringify(spec) }
  return { path: patternName(spec), bytes: encodePng(renderPattern(spec), note) }
}

/** The pattern an image file was made from, or null if it is any other image. */
export function patternOfFile(bytes: Uint8Array): PatternSpec | null {
  const text = pngText(bytes, PATTERN_TEXT)
  if (text === null) return null
  try {
    const { spec, messages } = checkPattern(JSON.parse(text))
    return messages.length === 0 ? spec : null
  } catch {
    return null
  }
}

/** The image files a scene needs, to be written beside the experiment. */
export function generatedAssets(scene: GeneratedScene): Array<{ path: AssetPath, bytes: Uint8Array }> {
  return Object.values(scene.patterns).map(patternFile)
}
