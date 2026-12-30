// Tracks: the linear track, a corridor made of segments with their own look, and the serpentine, a
// corridor folded up. The linear track starts out as the lab's own hallway (public/mazes/Hallway04:
// blue ends of 30 cm, 140 cm of black and white squares between them, reward at either end, start in
// the middle), only 10 cm wide instead of 40.
import type { Id, SceneNode, Zone } from '../../../experiment/types.ts'
import { uniqueIds } from '../ids.ts'
import {
  BARS, corridorFields, DOTS, LEVEL_STRIPES, PLAIN_WALL, REWARD, SKY_COLORS, SQUARES, surroundFields,
  wallFields,
} from '../looks.ts'
import { choice, defineGenerator, integer, is, length, look, segments } from '../parameters.ts'
import {
  createPalette, dimension, floorBox, floorLines, floorUnder, group, grown, mazeScene, phaseNote, pick, rect,
  spawnAt, START_GAP, stretch, tidy, tidyDown, wallOn, wallsAlong, zoneOver,
} from '../scene.ts'
import type { Stretch } from '../scene.ts'
import { intervalField, rewardAt, taskFields, trialsField } from '../tasks.ts'

const REWARDED = is('rewards', 'both', 'far')

export const linearTrack = defineGenerator({
  id: 'linearTrack',
  title: 'Linear track',
  summary: 'A straight corridor made of segments with their own look, with reward at one end or at both.',
  kind: 'maze',
  parameters: {
    segments: segments('Segments', 'Stretches of the track from the near end to the far end, which the animal '
      + 'faces at the start.', [
      { name: 'nearEnd', length: 30, look: REWARD },
      { name: 'middle', length: 140, look: SQUARES },
      { name: 'farEnd', length: 30, look: REWARD },
    ], { item: 'segment', minLength: 1, maxLength: 1000 }),
    ...corridorFields(),
    ...wallFields(),
    ...surroundFields(),
    rewards: choice('Reward zones', 'With both ends rewarded the animal starts in the middle, otherwise at '
      + 'the near end.', { both: 'At both ends', far: 'At the far end', none: 'None' }, 'both',
      { section: 'Task' }),
    rewardLength: length('Zone length', 'At full speed an animal moves up to 7 cm from one sample to the '
      + 'next; a longer zone cannot be missed.', 30, 3, 500, { section: 'Task', when: [REWARDED] }),
    ...taskFields('Reward in a reward zone, a blank interval, and back to the start.', [REWARDED]),
    ...intervalField([REWARDED]),
    ...trialsField('Trials', 'The session ends after this many.', 100, [REWARDED]),
  },

  constrain(v, say) {
    const total = () => tidy(v.segments.reduce((sum, s) => sum + s.length, 0))
    if (total() < 20) {
      const last = v.segments[v.segments.length - 1]!
      last.length = tidy(last.length + 20 - total())
      say('segments', `The track must be at least 20 cm long; ${last.length} cm is used for ${last.name}.`)
    }
    // The agent must not start inside a reward zone
    const most = tidyDown(v.rewards === 'both' ? total() / 2 - 2 : total() - START_GAP - 2)
    if (v.rewards !== 'none' && v.rewardLength > most) {
      v.rewardLength = most
      say('rewardLength', `A longer zone would reach the start; ${most} cm is used.`)
    }
  },

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness
    const total = v.segments.reduce((sum, s) => sum + s.length, 0), near = total / 2, far = -near

    // Every segment has a group, a material and walls named after it; the walls' own names come first
    const id = uniqueIds(), materialId = uniqueIds()
    const farWall = id('farWall'), nearWall = id('nearWall'), floorMaterial = materialId('floor')
    let edge = near
    const parts = v.segments.map((segment) => {
      const name = id(segment.name), from = edge
      edge -= segment.length
      return { ...segment, name, material: palette.material(materialId(name), segment.look), from, to: edge }
    }).map(part => ({ ...part, left: id(`${part.name}Left`), right: id(`${part.name}Right`) }))
    const first = parts[0]!, last = parts[parts.length - 1]!
    const stretches = (side: 'left' | 'right') => parts.map(p => stretch(p[side], p.material, p.length))
    const walls = wallsAlong([[-w, far], [w, far], [w, near], [-w, near]], [
      [stretch(farWall, last.material)], stretches('right').reverse(),
      [stretch(nearWall, first.material)], stretches('left'),
    ], { height: v.wallHeight, thickness: t })

    // Segments without a floor of their own share one slab, so that its pattern runs through them
    const side = floorLines(v.floor, w + t, near).outX(w + t)
    const slab = (name: string, from: typeof first, to: typeof first, material: string) => {
      const z0 = to === last ? to.to - t : to.to, z1 = from === first ? from.from + t : from.from
      return floorBox(name, rect(-side, z0, side, z1), material)
    }
    const floors: SceneNode[] = []
    for (let i = 0; i < parts.length; i++) {
      if (parts[i]!.floor) continue
      const start = i
      while (parts[i + 1] && !parts[i + 1]!.floor) i++
      floors.push(slab(id('floor'), parts[start]!, parts[i]!, palette.material(floorMaterial, v.floor)))
    }

    const rewardFar = zoneOver(rect(-w, far, w, far + v.rewardLength), v.wallHeight)
    const rewardNear = zoneOver(rect(-w, near - v.rewardLength, w, near), v.wallHeight)
    const zones: Record<Id, Zone> =
      v.rewards === 'both' ? { rewardFar, rewardNear } : v.rewards === 'far' ? { rewardFar } : {}
    const gap = Math.max(5, total / 25)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, v.rewards === 'both' ? 0 : near - START_GAP), {
      objects: [...floors, ...parts.map(p => group(p.name, [
        ...(p.floor ? [slab(id(`${p.name}Floor`), p, p, p.material)] : []),
        ...pick(walls, p.left, p.right, ...(p === first ? [nearWall] : []), ...(p === last ? [farWall] : [])),
      ]))],
      zones,
      task: v.task && v.rewards !== 'none' ? rewardAt(Object.keys(zones), v) : null,
      dimensions: [
        ...(parts.length > 1 ? parts.map(p => dimension([w + t, p.from], [w + t, p.to], gap)) : []),
        dimension([w + t, near], [w + t, far], parts.length > 1 ? 2 * gap : gap),
        dimension([-w, near], [w, near], gap + t),
      ],
      notes: parts.flatMap(p => phaseNote(`segment ${p.name}`, p.length, p.look)),
    })
  },
})

export const serpentine = defineGenerator({
  id: 'serpentine',
  title: 'Serpentine track',
  summary: 'A long corridor folded into lanes side by side, with a turn at every end and reward at the last.',
  kind: 'maze',
  parameters: {
    lanes: integer('Lanes', 'Straight stretches side by side.', 5, 2, 30),
    laneLength: length('Lane length', 'Free length of a lane from end wall to end wall.',
      60, 15, 1000, { step: 5 }),
    ...corridorFields(),
    ...wallFields(),
    laneLook: look('Lane walls', 'The long walls. Most stand between two lanes.', { ...BARS, period: 5 }),
    farTurnLook: look('Far turns', 'The end wall of every turn at the far side.', DOTS),
    nearTurnLook: look('Near turns', 'The end wall of every turn at the near side.', LEVEL_STRIPES),
    startLook: look('Start', 'The end wall behind the start.', PLAIN_WALL),
    goalLook: look('Goal', 'The end wall of the last lane.', REWARD),
    ...surroundFields(),
    goalLength: length('Goal zone length', 'How far the zone reaches from the end of the last lane.',
      10, 3, 500, { section: 'Task' }),
    ...taskFields('Reward at the end of the last lane, a blank interval, and back to the start.'),
    ...intervalField(),
    ...trialsField('Trials', 'The session ends after this many.', 100),
  },

  constrain(v, say) {
    if (v.laneLength < 2 * v.width) {
      v.laneLength = tidy(2 * v.width)
      say('laneLength', `A lane must be at least twice as long as it is wide; ${v.laneLength} cm is used.`)
    }
    const straight = tidyDown(v.laneLength - v.width)
    if (v.goalLength > straight) {
      v.goalLength = straight
      say('goalLength', `A longer zone would reach into the last turn; ${straight} cm is used.`)
    }
  },

  build(v) {
    const palette = createPalette()
    const { width, lanes } = v, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const x = (lanes * width + (lanes - 1) * t) / 2, z = v.laneLength / 2
    /** The left edge of a lane, counted from 0, and the middle of the divider on its right. */
    const laneX = (i: number) => -x + i * (width + t)
    const divider = (i: number) => laneX(i + 1) - t / 2
    const laneWalls = palette.material('laneWalls', v.laneLook)

    // Lane 0 runs from the near side to the far side, lane 1 comes back, and so on. The divider after a
    // lane that runs out is fastened to the near side, the one after a lane that comes back to the far
    // side; at its other end it leaves the width of a lane free for the turn
    const dividers = Array.from({ length: lanes - 1 }, (_, i) => {
      const [from, to] = i % 2 === 0 ? [z, -z + width] : [-z, z - width]
      return wallOn(`divider${i + 1}`, [divider(i), from], [divider(i), to], size, laneWalls)
    })
    // An end side from left to right, cut where dividers are fastened to it: a piece closes a turn or a lane
    const endSide = (atFarSide: boolean): Stretch[] => {
      const fastened = dividers.map((_, i) => i).filter(i => (i % 2 === 1) === atFarSide)
      const cuts = [-x, ...fastened.map(divider), x]
      const [turns, turnLook] = atFarSide ? ['farTurns', v.farTurnLook] : ['nearTurns', v.nearTurnLook]
      return cuts.slice(1).map((cut, k) => {
        const firstLane = k === 0 ? 0 : fastened[k - 1]! + 1, lastLane = fastened[k] ?? lanes - 1
        const length = cut - cuts[k]!
        const [id, material, pattern] = firstLane !== lastLane ? [`turn${lastLane}`, turns, turnLook]
          : firstLane === 0 ? ['startWall', 'startWall', v.startLook] : ['goalWall', 'goalWall', v.goalLook]
        return stretch(id, palette.material(material, pattern), length)
      })
    }
    const walls = wallsAlong([[-x, -z], [x, -z], [x, z], [-x, z]], [
      endSide(true), [stretch('rightWall', laneWalls)],
      endSide(false).reverse(), [stretch('leftWall', laneWalls)],
    ], size)

    const goalX = laneX(lanes - 1)
    const goal = lanes % 2 === 1 ? rect(goalX, -z, x, -z + v.goalLength) : rect(goalX, z - v.goalLength, x, z)
    const gap = Math.max(5, Math.max(2 * x, v.laneLength) / 20)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(-x + width / 2, z - START_GAP), {
      objects: [
        floorUnder('floor', grown(rect(-x, -z, x, z), t), v.floor, palette.material('floor', v.floor)),
        group('lanes', [...pick(walls, 'leftWall'), ...dividers, ...pick(walls, 'rightWall')]),
        group('ends', Object.values(walls)),
      ],
      zones: { goal: zoneOver(goal, v.wallHeight) },
      task: v.task ? rewardAt(['goal'], v) : null,
      dimensions: [
        dimension([x + t, z], [x + t, -z], gap),
        dimension([-x, z], [-x + width, z], gap + t),
      ],
      notes: [
        ...phaseNote('the outer lanes', v.laneLength - width, v.laneLook),
        ...phaseNote('the inner lanes', v.laneLength, v.laneLook),
      ],
    })
  },
})
