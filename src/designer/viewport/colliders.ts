// The pieces of the collider manifest (src/motion/manifest.ts) as lines: what the motion core will
// really use, which is not always what is drawn. Walls are split, floors are merged, thin things are
// left out.
import type { ColliderManifest, SolidShape, Vec3 } from '../../motion/manifest.ts'
import { pointOf, quatMatrix } from './bodies.ts'

type Line = readonly [Vec3, Vec3]

/** The twelve edges of a box that reaches so far from its middle. */
export const boxLines = ([x, y, z]: Readonly<Vec3>): Line[] =>
  [-1, 1].flatMap(a => [-1, 1].flatMap((b): Line[] => [
    [[-x, a * y, b * z], [x, a * y, b * z]], [[a * x, -y, b * z], [a * x, y, b * z]],
    [[a * x, b * y, -z], [a * x, b * y, z]],
  ]))

/** A circle as lines; `at` says where a place of the unit circle is. */
export const circleLines = (at: (c: number, s: number) => Vec3, n: number): Line[] =>
  Array.from({ length: n }, (_, i): Line => {
    const [a, b] = [(2 * Math.PI * i) / n, (2 * Math.PI * (i + 1)) / n]
    return [at(Math.cos(a), Math.sin(a)), at(Math.cos(b), Math.sin(b))]
  })

function shapeLines(shape: SolidShape): Line[] {
  switch (shape.kind) {
    case 'cuboid': return boxLines(shape.halfExtents)
    case 'ball': {
      const { radius: r } = shape
      return [
        ...circleLines((c, s) => [r * c, 0, r * s], 32), ...circleLines((c, s) => [r * c, r * s, 0], 32),
        ...circleLines((c, s) => [0, r * c, r * s], 32),
      ]
    }
    case 'cylinder': {
      const { radius: r, halfHeight: h } = shape
      const rims = [-h, h].flatMap(y => circleLines((c, s) => [r * c, y, r * s], 32))
      return [...rims, ...[[1, 0], [0, 1], [-1, 0], [0, -1]].map(([c, s]): Line =>
        [[r * c!, -h, r * s!], [r * c!, h, r * s!]])]
    }
    // The compiler makes none of these (src/compiler/physics/partition.ts)
    case 'trimesh': case 'convexHull': return []
  }
}

/** Every solid of a manifest as lines in the world. */
export const colliderLines = ({ colliders }: ColliderManifest): Line[] =>
  colliders.filter(({ enabled }) => enabled).flatMap(({ shape, translation, rotation }) => {
    const place = { center: translation, matrix: quatMatrix(rotation) }
    return shapeLines(shape).map(([a, b]): Line => [pointOf(place, ...a), pointOf(place, ...b)])
  })
