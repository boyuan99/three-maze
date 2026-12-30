// A ready-made design (src/designer/gallery/index.ts) as it is written: a module in ./designs whose
// default export builds the experiment file and its images. tools/gallery/build.ts writes them to
// public/experiments/<id>/ and tools/gallery/pictures.mjs photographs them; both are run by hand
// after a design has changed, and test/frontend/designer/gallery/designs.test.ts checks that what is
// shipped is what the modules build. The file of a module is named after its id; one whose name begins
// with _ is no design but something that several designs share.
import type { AssetPath, ExperimentFile, Id, Vec2, Vec3 } from '../../src/experiment/types.ts'
import type { GalleryEntry } from '../../src/designer/gallery/index.ts'

export interface Design extends Pick<GalleryEntry, 'id' | 'title' | 'lead' | 'about' | 'family' | 'words'> {
  /** Its place within the family, the plainest first; designs without one come last, by their ids. */
  order?: number
  /** For several worlds: what makes them change, in a few words ('after 10 trials'). */
  switching?: string
  /** The same result every time: no clock, no Math.random. */
  build(): Built
  /** How it is photographed, where the usual way does not show it well. */
  picture?: PictureOptions
  /** Where the animal's view is taken; by default at the start of the first world. */
  view?: ViewOptions
  /**
   * Width and depth that the list gives, cm; default: those of the largest world, measured from wall to wall.
   * For a design with parts that are there only to be looked at, and where the animal never goes.
   */
  size?: Vec2
}

/** What a design is made of. */
export interface Built {
  file: ExperimentFile
  /** By the paths the file names them by. */
  images: Record<AssetPath, Uint8Array>
}

/** The model as it is photographed: without a sky, on nothing, its near walls cut low. */
export interface PictureOptions {
  /** Default: the world a session starts in. */
  world?: Id
  /**
   * Where it is seen from and what is looked at; only the direction between the two counts, since the
   * camera always goes as near as the whole model allows. Default: from the front right and above.
   */
  from?: Vec3
  to?: Vec3
  /**
   * The camera's vertical field of view, degrees; default 22, a long lens under which parallel walls look
   * parallel. A corridor many times as long as wide needs a wide one, that shows it from one end.
   */
  fov?: number
  /** Shapes and groups that are not part of the model, such as the ground around a track. */
  without?: Id[]
  /** The height at which walls that stand in the way are cut, cm; default: by how much they would hide. */
  cut?: number
  /** Walls that are never cut, by their ids or those of their groups. */
  keep?: Id[]
}

export interface ViewOptions {
  /** Default: the world a session starts in. */
  world?: Id
  /** Where the animal stands, [x, z]; default: the spawn `start`. */
  at?: Vec2
  /** Which way it looks, degrees, 0 down -Z and positive to the left; default: the spawn's. */
  heading?: number
}
