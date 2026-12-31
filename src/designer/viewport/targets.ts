// What there is to be picked at the moment: the shapes as they are drawn (of a cut wall its stump), and
// the zones, spawns and lights that the overlays show; nothing that is hidden, and nothing locked unless
// that is asked for.
import type { Overlays } from '../app/workbench.ts'
import type { Ref } from '../core/refs.ts'
import type { Drawn } from './drawn.ts'
import type { Targets } from './picking.ts'
import type { SceneState } from './scene.ts'
import type { SpawnFigure } from './spawns.ts'

export function targetsOf(
  scene: SceneState, drawn: readonly Drawn[], spawns: readonly SpawnFigure[], overlays: Overlays,
  withLocked: boolean,
): Targets {
  const open = <T extends { ref: Ref }>(list: readonly T[]): T[] =>
    list.filter(({ ref }) => !scene.isHidden(ref) && (withLocked || !scene.isLocked(ref)))
  return {
    objects: open(drawn.filter(({ cut }) => cut !== 'gone').map(({ id, body }) => ({ ref: `object:${id}`, body }))),
    zones: open(overlays.zones ? scene.zones.map(body => ({ ref: `zone:${body.id}`, body })) : []),
    spawns: open(spawns.map(({ id, ...figure }) => ({ ref: `spawn:${id}`, ...figure }))),
    lights: open(overlays.lights
      ? scene.lights.map(({ id, light }) => ({ ref: `light:${id}`, at: light.position })) : []),
  }
}
