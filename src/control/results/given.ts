// What the window of the results is given of a session that is over, as text (openResults.ts), beside what can change of it meanwhile (Told).
import type { Maze } from '../../console/entries.ts'
import type { Packed } from '../../console/results.ts'
import type { Drawing } from '../rest/pictures.ts'

/** For the still picture (../rest/MazePicture.vue): a maze, or an experiment of v1 with one of its worlds, and how high the eye is above its floor, cm */
export interface Still { maze: Maze | null, design: Drawing | null, world: string, eyeHeight: number | undefined }
export interface Results {
  /** As the list calls its experiment */
  name: string
  /** The name of the maze that it ran in; null if nobody knows it, and in v1 */
  maze: string | null
  /** What the control window has seen of it; null of one of which only the record is left */
  seen: Packed | null
  /** What its stimulus window was given (ShownScene), as text, for its map; null if nobody knows it. Then the maze is seen as it is in the list now */
  scene: string | null
  still: Still | null
}
