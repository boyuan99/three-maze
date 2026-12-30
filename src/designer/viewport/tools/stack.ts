// Everything under the pointer, front to back: Ctrl-click goes through it, from the thing that is
// selected to the one behind it, and from the last back to the first.
import type { Ref } from '../../core/refs.ts'
import { ref } from '../../core/refs.ts'
import { bodyOf, zoneBody } from '../bodies.ts'
import type { Body } from '../bodies.ts'
import { meet } from '../picking.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import { sightOf } from './vectors.ts'

/** The things a line of sight goes through that are shown and not locked, the nearest first. */
export function thingsUnder(stage: Stage, { clientX, clientY }: ToolPointer): Ref[] {
  const { model, state } = stage
  const world = model.scene.ir?.world
  if (!world) return []
  const line = sightOf(stage.ray(clientX, clientY))
  const bodies: Array<[Ref, Body]> = [
    ...world.primitives.map((primitive): [Ref, Body] => [ref('object', primitive.id), bodyOf(primitive)]),
    ...Object.entries(state.overlays.zones ? world.zones : {}).map(([id, zone]): [Ref, Body] => [
      ref('zone', id),
      zoneBody(id, zone),
    ]),
  ]
  const met = bodies
    .flatMap(([target, body]) => {
      const place = model.isHidden(target) || model.isLocked(target) ? null : meet(body, line)
      return place ? [{ target, distance: place.distance }] : []
    })
    .sort((a, b) => a.distance - b.distance)
    .map(({ target }) => target)
  // What is only a sign or a margin around something thin the stage finds, and it lies in front
  const front = stage.pick(clientX, clientY)?.ref
  return front && !met.includes(front) ? [front, ...met] : met
}

/** The thing behind the selected one under the pointer; without one there, the thing behind the first. */
export function thingBehind(stage: Stage, pointer: ToolPointer): Ref | null {
  const under = thingsUnder(stage, pointer)
  if (!under.length) return null
  const selected = under.filter(target => stage.model.doc.isSelected(target)).at(-1)
  const from = selected ?? stage.pick(pointer.clientX, pointer.clientY)?.ref ?? under[0]!
  return under[(under.indexOf(from) + 1) % under.length]!
}
