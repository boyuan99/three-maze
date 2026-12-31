// The animal's body in a maze of v0.3, for the stimulus window: a ball of 1 cm that the physics engine rolls over the
// floors and pushes out of the walls.
//
//   const body = await createBody(maze)   // the maze as the stimulus window gets it (JSON); stands at the start
//   body.run({ x, y, z })                 // what a sample gives it, cm/s. Without y it falls as it does
//   body.step()                           // 1/60 s, once a frame
//   body.place                            // the middle of the ball, cm
//   body.put({ x, y, z })                 // somewhere else, at rest
//   body.free()                           // gives the engine's memory back
//   await standsAt(maze)                  // where it stands at the start, once it has come to rest
//
// What stands in the way comes from src/compat/v0/physics.ts, turned as its picture is.
//
// Why the engine alone does not hold the animal. It moves the ball by a whole step and looks only then what the ball
// has got into; that it pushes out by the shortest way. At 60 cm/s a step is 1 cm long, as long as many walls are
// thick: so the shortest way can lead out behind a wall, under it, or into the wall next to it, where the animal
// stays. In corners and where two walls meet that begins at about 35 cm/s. The engine's own remedy, continuous
// collision detection, does not hold it in corners either, and would change how an animal touches a wall from 20 cm/s on.
//
// So after each step a core of the ball, small enough to stay out of whatever the engine deals with, is led from where
// it was last free to where the ball is now. If nothing is in the way, all is well. If something is, the ball is in a
// wall, behind it or past a corner, and pushedOut() works out where the engine will push it. If the core gets there from
// where it was free, the engine is left to do it, as it always was. If not, or if it takes the engine too long, the ball
// is put to where the core first touched something. Where two pieces of a wall meet, nobody can tell which way it will be
// pushed; there the engine has a few steps to find one. The core itself gets through nothing, however fast the animal is
// and however thin a wall. And because a fast ball climbs what it runs against, at 100 cm/s by up to 3 cm, the core stays
// below it, at the height of a step: so the animal gets over no wall of 1.5 cm or more.
import RAPIER from '@dimforge/rapier3d-compat'
import type { Vector } from '@dimforge/rapier3d-compat'
import { Euler, Quaternion, Vector3 } from 'three'
import { v0Physics } from '../compat/v0/index.ts'
import type { V0SceneConfig } from '../compat/v0/index.ts'
import { createSolids } from './solids.ts'

/** Radius of the core, cm. A gap of twice as much holds a slow animal, too (REACH in src/scenes/mazeCheck.ts) */
const CORE = 0.3
/** A step of up to this height does not stop a running animal, cm. In a hop the core is no higher than on such a step */
const STEP = 0.5
/** The engine leaves the ball in peace with everything that is farther from its middle than this, cm: 0.5 less a little */
const APART = 0.45
/** Steps that the ball may be caught (isCaught). Below 100 cm/s the engine needs no more where it gets it out at all */
const PATIENCE = 12
/** Of these, while it cannot be told which way the engine will push it. Below 45 cm/s it needs no more then */
const DOUBT = 3

export interface AnimalBody {
  readonly place: Vector
  run(velocity: { x?: number, y?: number | null, z?: number }): void
  step(): void
  put(place: Vector): void
  free(): void
}

/** `_ccd`: the engine looks for walls between its steps as well (src/services/mazeText.ts, for the scene designer's mazes) */
export async function createBody(maze: V0SceneConfig & { _ccd?: boolean }): Promise<AnimalBody> {
  await RAPIER.init()
  const { gravity: [gx, gy, gz], solids, player } = v0Physics(maze)
  const world = new RAPIER.World({ x: gx, y: gy, z: gz })
  for (const { body, shape, position, meshRotation, friction, restitution } of solids) {
    const held = body === 'dynamic' ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed()
    held.setTranslation(...position)
    if (meshRotation.some(Boolean)) held.setRotation(new Quaternion().setFromEuler(new Euler(...meshRotation)))
    const collider = shape.kind === 'cuboid' ? RAPIER.ColliderDesc.cuboid(...shape.halfExtents)
      : shape.kind === 'ball' ? RAPIER.ColliderDesc.ball(shape.radius)
        : RAPIER.ColliderDesc.cylinder(shape.halfHeight, shape.radius)
    world.createCollider(collider.setRestitution(restitution).setFriction(friction), world.createRigidBody(held))
  }
  const { shape: { radius }, linearDamping, angularDamping } = player
  const animal = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(...player.position).setLinearDamping(linearDamping).setAngularDamping(angularDamping)
    .setCcdEnabled(maze._ccd === true))
  world.createCollider(RAPIER.ColliderDesc.ball(radius).setRestitution(player.restitution).setFriction(player.friction), animal)

  const { near, stops } = createSolids(solids)
  /** Where the core was last free */
  let wasFree = new Vector3().copy(animal.translation())
  /** The height of what the animal last stood on */
  let ground = wasFree.y - radius
  /** For how many steps the ball has been caught */
  let caughtFor = 0

  /** The core is free here */
  function remember(place: Vector3): void {
    wasFree = place
    const under = world.castRay(new RAPIER.Ray(place, { x: 0, y: -1, z: 0 }), 2 * radius, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC)
    if (under?.timeOfImpact) ground = place.y - under.timeOfImpact
  }

  /** Whether a ball that is here may stay for good: its middle is in something, or between two things that push it to each other */
  function isCaught(place: Vector3): boolean {
    const around = near(place, CORE)
    return around.some(({ apart, out }) => apart < 0 || around.some(other => other.out.dot(out) < -0.5))
  }

  /** Where the engine pushes a ball that is here, out of everything that it is in; null if it gets out nowhere */
  function pushedOut(place: Vector3): Vector3 | null {
    for (let tries = 0; tries < 4; tries++) {
      const touched = near(place, APART)
      if (!touched.length) return place
      place = touched.reduce((moved, { apart, out }) => moved.addScaledVector(out, radius - apart), place.clone())
    }
    return null
  }

  /** Whether the core gets from one place to another, round a corner if need be */
  function gets(start: Vector3, end: Vector3): boolean {
    if (stops(start, end, CORE) === null) return true
    const between = pushedOut(start.clone().lerp(end, 0.5))
    return between !== null && stops(start, between, CORE) === null && stops(between, end, CORE) === null
  }

  return {
    get place() { return animal.translation() },
    run({ x, y, z }) {
      animal.setLinvel({ x: x || 0, y: y ?? animal.linvel().y, z: z || 0 }, true)
    },
    step() {
      world.step()
      const now = new Vector3().copy(animal.translation())
      now.y = Math.min(now.y, ground + radius + STEP)
      if (stops(wasFree, now, CORE) === null) {
        remember(now)
        caughtFor = 0
        return
      }
      caughtFor = isCaught(now) ? caughtFor + 1 : 0
      const out = pushedOut(now)
      if (out && caughtFor <= PATIENCE && gets(wasFree, out)) {
        remember(out)
        return
      }
      if (!out && caughtFor && caughtFor <= DOUBT) return
      const start = pushedOut(wasFree) ?? wasFree
      remember(start.clone().lerp(now, stops(start, now, CORE) ?? 1))
      caughtFor = 0
      animal.setTranslation(wasFree, true)
    },
    put(place) {
      animal.setTranslation(place, true)
      animal.setLinvel({ x: 0, y: 0, z: 0 }, true)
      wasFree = new Vector3().copy(place)
      ground = place.y - radius
      caughtFor = 0
    },
    free: () => world.free()
  }
}

/** Where the animal stands at the start of a session, once it has come to rest; without a floor, where it begins to fall */
export async function standsAt(maze: V0SceneConfig): Promise<Vector> {
  const body = await createBody(maze), start = body.place
  for (let step = 0; step < 60; step++) body.step()
  const { place } = body
  body.free()
  return place.y > 0 ? place : start
}
