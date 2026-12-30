// Draws the handles that ./handles.ts laid out: squares, the disc, the pill, the knob with its stem and
// arc, all the same size at every zoom, in the colour of the plate with a blue edge. The one under the
// pointer is lit. While one is dragged it is drawn alone, where the drag has taken it, and a turn as a
// dial: from the middle to where it began and to where it is now.
import type { Vec3 } from '../../../experiment/types.ts'
import type { Stage } from '../stage.ts'
import type { Dial } from './drag.ts'
import type { Handle, HandleRole } from './handles.ts'
import { createSigns, polyline } from './signs.ts'
import type { Sign, SignShape } from './signs.ts'
import { along, pictureAngle, subtract, unit, UP } from './vectors.ts'

export interface Gizmo {
  /** Shows these handles, in place of what was shown before, with one of them lit or none. */
  show(handles: readonly Handle[], lit: string | null): void
  /** One handle alone, at another place. */
  hold(handle: Handle, at: Vec3): void
  dial(dial: Dial): void
  hide(): void
  /** The end. */
  clear(): void
}

const SIGNS: Record<HandleRole, SignShape> = {
  move: 'move',
  lift: 'lift',
  turn: 'knob',
  heading: 'knob',
  end: 'square',
  face: 'square',
  radius: 'square',
  aim: 'knob',
}

export function createGizmo(stage: Stage): Gizmo {
  const signs = createSigns(stage)
  /** Made when a handle of this name is first drawn. */
  const drawn = new Map<string, Sign>()
  const tips = [signs.sign('tip'), signs.sign('tip')] as const
  const knob = signs.sign('knob')

  function hide(): void {
    signs.hide()
    stage.request()
  }
  function draw({ id, role, shift }: Handle, at: Vec3, lit: boolean): void {
    let sign = drawn.get(id)
    if (!sign) drawn.set(id, (sign = signs.sign(SIGNS[role])))
    let angle = 0
    if (role === 'lift') {
      // The pill stands as the vertical does in the picture
      const above = along(at, UP, 10 * stage.pixelSize(at))
      angle = (pictureAngle(stage, at, above) ?? 0) - Math.PI / 2
    }
    sign.show(at, { shift, angle, lit })
  }
  /** An arrow head just beyond the end of a line, so that the line does not show at its point. */
  function head(tip: Sign, end: Readonly<Vec3>, from: Readonly<Vec3>): void {
    tip.show(along(end, unit(subtract(end, from)), 5 * stage.pixelSize(end)), {
      angle: pictureAngle(stage, from, end) ?? 0,
    })
  }

  return {
    show(handles, lit) {
      hide()
      for (const handle of handles) {
        draw(handle, handle.at, handle.id === lit)
        const { stem, arc } = handle
        if (!stem || !arc) continue
        signs.setLines([stem, ...polyline(arc)])
        head(tips[0], arc[0]!, arc[2]!)
        head(tips[1], arc.at(-1)!, arc.at(-3)!)
      }
    },
    hold(handle, at) {
      hide()
      draw(handle, at, true)
    },
    dial({ center, radius, from, to, clear = 0 }) {
      hide()
      const at = (angle: number, r = radius): Vec3 => [
        center[0] + r * Math.cos(angle),
        center[1],
        center[2] + r * Math.sin(angle),
      ]
      const sweep = to - from
      const steps = Math.max(2, Math.ceil(Math.abs(sweep) / 0.05))
      const arc =
        sweep === 0 ? [] : polyline(Array.from({ length: steps + 1 }, (_, i) => at(from + (sweep * i) / steps)))
      signs.setLines([[at(to, clear), at(to)], ...arc], [[center, at(from, 1.04 * radius)]])
      knob.show(at(to), { lit: true })
    },
    hide,
    clear() {
      signs.clear()
      stage.request()
    },
  }
}
