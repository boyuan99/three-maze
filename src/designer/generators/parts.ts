// Parts to put into a scene: a corridor, a wall with a doorway, a row of pillars, steps and a row of
// cue panels. A part is one group around the origin, standing on height 0, so that it can be dragged
// and turned as a whole. What it stands on when it is shown on its own is its `stage`, which is not
// inserted with it.
//
// Limits from docs/movement-and-collision-limits.md: the agent climbs steps of up to 0.28 cm, passes
// under nothing lower than its eye height + 0.47 (4.17 cm at the standard 3.7), and cylinders are at
// most 40 cm across and high.
import type { SceneNode, Vec2 } from '../../experiment/types.ts'
import { uniqueIds } from './ids.ts'
import {
  BARS, corridorFields, DOTS, FLOOR, FLOOR_HELP, LEVEL_STRIPES, PLAIN_WALL, SKY_COLORS, SQUARES, wallFields,
} from './looks.ts'
import { choice, defineGenerator, integer, is, length, look, segments, toggle } from './parameters.ts'
import {
  createPalette, dimension, floorBox, floorLines, group, phaseNote, rect, spawnAt, tidy, tidyDown, tidyUp,
  wallBehind, wallOn,
} from './scene.ts'
import type { Palette } from './scene.ts'
import type { GeneratedScene } from './types.ts'

/** Lowest free height the agent can pass under on a standard rig, with a little to spare. */
const LEAST_HEADROOM = 4.2
/** Highest step it climbs. */
const HIGHEST_STEP = 0.28

/** Where a part shown on its own is seen from, and how far the ground reaches to each side of its middle. */
interface Stage { start: Vec2, reach: Vec2 }

function partScene(
  id: string, palette: Palette, children: SceneNode[], { start, reach }: Stage,
  rest: Partial<Pick<GeneratedScene, 'dimensions' | 'notes' | 'stage'>> = {},
): GeneratedScene {
  const ground = rect(-reach[0], -reach[1], reach[0], Math.max(reach[1], start[1] + 10))
  return {
    objects: [group(id, children)], zones: {}, spawns: { start: spawnAt(...start) }, ...palette.looks,
    lights: [], environment: { background: SKY_COLORS.dark }, fall: 'none', task: null,
    dimensions: [], notes: [],
    stage: {
      objects: [floorBox('stageFloor', ground, 'stageFloor')],
      materials: { stageFloor: { color: '#565656' } },
    },
    ...rest,
  }
}

export const corridor = defineGenerator({
  id: 'corridor',
  title: 'Corridor',
  summary: 'A straight stretch of corridor with its floor, open or closed at the ends.',
  kind: 'part',
  parameters: {
    corridorLength: length('Length', 'Free length between the ends.', 40, 2, 1000, { step: 5 }),
    ...corridorFields(),
    ends: choice('Ends', 'Which ends a wall closes. An open end must meet another corridor.',
      { open: 'Both open', far: 'Far end closed', both: 'Both closed' }, 'far'),
    floors: toggle('Floor', 'Leave it out where there is a floor already: two in one plane flicker.', true),
    ...wallFields(),
    wallLook: look('Side walls', 'The two long walls.', BARS),
    endLook: look('End walls', 'The walls at the closed ends.', PLAIN_WALL,
      { when: [is('ends', 'far', 'both')] }),
    floor: look('Floor', FLOOR_HELP, FLOOR,
      { when: [is('floors', true)] }),
  },

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const far = v.ends !== 'open', near = v.ends === 'both'
    // The free length reaches from -z to z; behind a closed end the side walls and the floor go on
    const z = v.corridorLength / 2, zFar = far ? -z - t : -z, zNear = near ? z + t : z
    const side = palette.material('corridorWalls', v.wallLook)
    const end = far ? palette.material('corridorEnds', v.endLook) : side
    const children: SceneNode[] = [
      wallBehind('corridorLeft', [-w, z], [-w, zFar], size, side),
      wallBehind('corridorRight', [w, -z], [w, zNear], size, side),
    ]
    if (far) children.push(wallBehind('corridorFarEnd', [-w, -z], [w + t, -z], size, end))
    if (near) children.push(wallBehind('corridorNearEnd', [w, z], [-w - t, z], size, end))
    const half = floorLines(v.floor, w + t, z).outX(w + t)
    if (v.floors) {
      const floor = palette.material('corridorFloor', v.floor)
      children.unshift(floorBox('corridorFloor', rect(-half, zFar, half, zNear), floor))
    }
    const gap = Math.max(4, z / 8)
    const stage: Stage = { start: [0, z - Math.min(5, z / 2)], reach: [half + 5, z + 5] }
    return partScene('corridor', palette, children, stage, {
      dimensions: [dimension([w + t, z], [w + t, -z], gap), dimension([-w, z], [w, z], gap)],
      notes: phaseNote('the corridor', v.corridorLength, v.wallLook),
      ...(v.floors ? { stage: { objects: [], materials: {} } } : {}),
    })
  },
})

export const doorway = defineGenerator({
  id: 'doorway',
  title: 'Wall with doorway',
  summary: 'A straight wall with an opening, up to the top or under a lintel.',
  kind: 'part',
  parameters: {
    wallLength: length('Wall length', 'Outer length, opening included.', 40, 4, 1000, { step: 5 }),
    opening: length('Opening', 'Free width. The animal needs at least 1.04 cm.', 10, 1.5, 500),
    offset: length('Opening off centre', 'To the right of the middle; negative to the left.', 0, -500, 500),
    ...wallFields(),
    lintel: toggle('Lintel', 'Closes the opening above head height.', false),
    openingHeight: length('Opening height', 'Free height under the lintel. The animal needs its eye height '
      + '+ 0.47 cm, 4.17 on a standard rig.', 6, LEAST_HEADROOM, 40,
      { step: 0.5, when: [is('lintel', true)] }),
    wallLook: look('Wall', 'The wall on both sides of the opening.', PLAIN_WALL),
  },

  constrain(v, say) {
    const widest = tidyDown(v.wallLength - 2)
    if (v.opening > widest) {
      v.opening = widest
      say('opening', `At least 1 cm of wall must stay on either side; ${widest} cm is used.`)
    }
    const farthest = tidyDown((v.wallLength - v.opening) / 2 - 1)
    if (Math.abs(v.offset) > farthest) {
      v.offset = Math.sign(v.offset) * farthest + 0
      say('offset', `At least 1 cm of wall must stay on either side; ${v.offset} cm is used.`)
    }
  },

  build(v) {
    const palette = createPalette()
    const x = v.wallLength / 2, left = v.offset - v.opening / 2, right = v.offset + v.opening / 2
    const size = { height: v.wallHeight, thickness: v.wallThickness }
    const material = palette.material('doorwayWalls', v.wallLook)
    const children = [
      wallOn('doorwayLeft', [-x, 0], [left, 0], size, material),
      wallOn('doorwayRight', [right, 0], [x, 0], size, material),
    ]
    const above = v.wallHeight - v.openingHeight
    if (v.lintel && above > 0) {
      const lintel = wallOn('lintel', [left, 0], [right, 0], { ...size, height: above }, material)
      children.push({ ...lintel, base: tidy(v.openingHeight) })
    }
    return partScene('doorway', palette, children, { start: [v.offset, 20], reach: [x + 10, 10] }, {
      dimensions: [dimension([left, 0], [right, 0], 4), dimension([-x, 0], [x, 0], 8)],
      notes: v.lintel && above <= 0 ? ['The opening is as high as the wall, so there is no lintel.'] : [],
    })
  },
})

export const pillars = defineGenerator({
  id: 'pillars',
  title: 'Row of pillars',
  summary: 'Round pillars in a line, as landmarks or as a palisade.',
  kind: 'part',
  parameters: {
    count: integer('Pillars', 'How many stand in the row.', 4, 1, 60),
    diameter: length('Diameter', 'At most 40 cm, the largest cylinder a collider can be.',
      4, 0.2, 40, { step: 0.5 }),
    pillarHeight: length('Height', 'At most 40 cm.', 12, 0.5, 40),
    spacing: length('Spacing', 'From the middle of one to the middle of the next.', 15, 0.5, 500),
    pillarLook: look('Pillars', 'The look of every pillar.', LEVEL_STRIPES),
  },

  constrain(v, say) {
    const least = tidyUp(v.diameter + 0.1)
    if (v.count === 1 || v.spacing >= least) return
    v.spacing = least
    say('spacing', `The pillars would stand in one another; ${least} cm is used.`)
  },

  build(v) {
    const palette = createPalette()
    const material = palette.material('pillars', v.pillarLook)
    const radius = v.diameter / 2, x = ((v.count - 1) * v.spacing) / 2, y = tidy(v.pillarHeight / 2)
    const children = Array.from({ length: v.count }, (_, i): SceneNode => ({
      type: 'cylinder', id: `pillar${i + 1}`, radius: tidy(radius), height: v.pillarHeight,
      position: [tidy(i * v.spacing - x), y, 0], material,
    }))
    const stage: Stage = { start: [0, 20 + radius], reach: [x + radius + 10, radius + 10] }
    return partScene('pillars', palette, children, stage, {
      dimensions: v.count > 1 ? [dimension([-x, 0], [v.spacing - x, 0], radius + 4)] : [],
    })
  },
})

export const steps = defineGenerator({
  id: 'steps',
  title: 'Steps',
  summary: 'A few low steps up to a platform and, if you like, down again.',
  kind: 'part',
  parameters: {
    count: integer('Steps', 'How many lead up, the platform included.', 4, 1, 40),
    rise: length('Step height', 'The animal climbs up to 0.28 cm; anything higher is a wall to it.',
      0.25, 0.05, HIGHEST_STEP, { step: 0.01 }),
    tread: length('Step depth', 'Along the way.', 3, 1, 40, { step: 0.5 }),
    platform: length('Platform', 'Length of the level part at the top.', 12, 1, 500),
    down: toggle('Down again', 'Steps on the far side as well; without them the platform ends in a drop.',
      true),
    stepWidth: length('Width', 'As wide as the corridor they stand in, so that the animal cannot step off '
      + 'sideways.', 10, 1, 500),
    stepLook: look('Steps', 'The look of the platform and of every second step.',
      { kind: 'plain', color: '#9c9c9c' }),
    betweenLook: look('Steps between', 'The look of the others. Two looks make the edges visible.',
      { kind: 'plain', color: '#7e7e7e' }),
  },

  build(v) {
    const palette = createPalette()
    const material = palette.material('steps', v.stepLook)
    const between = v.count > 1 ? palette.material('stepsBetween', v.betweenLook) : material
    /** A block from the ground to the height of step `n`, over a stretch of the way. */
    const block = (id: string, n: number, near: number, far: number): SceneNode => ({
      type: 'box', id, size: [v.stepWidth, tidy(n * v.rise), tidy(near - far)],
      position: [0, tidy((n * v.rise) / 2), tidy((near + far) / 2)],
      material: (v.count - n) % 2 === 0 ? material : between,
    })
    const flight = (v.count - 1) * v.tread, start = (v.platform + (v.down ? 2 : 1) * flight) / 2
    const top = start - flight, back = top - v.platform
    const treads = Array.from({ length: v.count - 1 }, (_, i) => i)
    const up = treads.map(i => block(`stepUp${i + 1}`, i + 1, start - i * v.tread, start - (i + 1) * v.tread))
    const down = treads.map(i =>
      block(`stepDown${i + 1}`, v.count - 1 - i, back - i * v.tread, back - (i + 1) * v.tread))
    const children = [...up, block('platform', v.count, top, back), ...(v.down ? down : [])]
    const x = v.stepWidth / 2
    return partScene('steps', palette, children, { start: [0, start + 10], reach: [x + 10, start + 10] }, {
      dimensions: [dimension([x, start], [x, -start], 4), dimension([-x, start], [x, start], 4)],
      notes: [`The platform is ${tidy(v.count * v.rise)} cm high.`],
    })
  },
})

export const cuePanels = defineGenerator({
  id: 'cuePanels',
  title: 'Cue panels',
  summary: 'Flat panels in a row, each with its own picture, to hang on a wall.',
  kind: 'part',
  parameters: {
    panels: segments('Panels', 'From left to right as you look at them.', [
      { name: 'panel1', length: 8, look: BARS },
      { name: 'panel2', length: 8, look: LEVEL_STRIPES },
      { name: 'panel3', length: 8, look: { ...SQUARES, period: 4 } },
      { name: 'panel4', length: 8, look: { ...DOTS, period: 8, diameter: 2 } },
    ], { item: 'panel', minLength: 0.5, maxLength: 200 }),
    panelHeight: length('Height', 'Of every panel.', 8, 0.5, 60),
    gap: length('Gap', 'Between two panels.', 4, 0, 200),
    base: length('Above the floor', 'Lower edge of the panels.', 1, 0, 60, { step: 0.5 }),
    offset: length('Off the wall', 'Put the group on the face of a wall: the panels stand this far before '
      + 'it, so that they do not flicker.', 0.1, 0.05, 5, { step: 0.05 }),
  },

  build(v) {
    const palette = createPalette(), id = uniqueIds()
    id('cuePanels') // the group's own
    const widths = v.panels.reduce((sum, p) => sum + p.length, 0)
    const x = (widths + (v.panels.length - 1) * v.gap) / 2, y = tidy(v.base + v.panelHeight / 2)
    let left = -x
    const children = v.panels.map((panel): SceneNode => {
      const name = id(panel.name), middle = tidy(left + panel.length / 2)
      left += panel.length + v.gap
      return {
        type: 'plane', id: name, size: [panel.length, v.panelHeight], position: [middle, y, v.offset],
        material: palette.material(name, panel.look),
      }
    })
    const scene = partScene('cuePanels', palette, children, { start: [0, 20], reach: [x + 10, 10] }, {
      dimensions: [dimension([-x, v.offset], [x, v.offset], 4)],
    })
    const wall = { height: Math.max(10, v.base + v.panelHeight + 2), thickness: 1 }
    scene.stage!.objects.push(wallBehind('stageWall', [-x - 5, 0], [x + 5, 0], wall, 'stageWall'))
    scene.stage!.materials.stageWall = { color: PLAIN_WALL.color }
    return scene
  },
})
