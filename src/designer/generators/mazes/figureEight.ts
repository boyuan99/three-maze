// The figure-eight maze for continuous alternation: a T-maze whose arms lead back to the foot of the
// stem, so that the agent runs lap after lap and is never moved. Two blocks stand in a rectangular
// room; the stem runs between them and the ways back around them.
import {
  BARS, corridorFields, DOTS, LEVEL_STRIPES, PLAIN_WALL, REWARD, SKY_COLORS, surroundFields, wallFields,
} from '../looks.ts'
import { defineGenerator, length, look } from '../parameters.ts'
import {
  createPalette, dimension, floorUnder, group, grown, mazeScene, phaseNote, pick, rect, spawnAt, START_GAP,
  stretch, tidyUp, wallsAlong, zoneOver,
} from '../scene.ts'
import type { Rect, Stretch } from '../scene.ts'
import { alternateByLap, alternationFields, taskFields } from '../tasks.ts'

export const figureEight = defineGenerator({
  id: 'figureEight',
  title: 'Figure-eight maze',
  summary: 'A central stem with a way back on either side, for continuous alternation without a break.',
  kind: 'maze',
  parameters: {
    stemLength: length('Stem length', 'Free length of the stem between the two crossways.',
      80, 15, 1000, { step: 5 }),
    armLength: length('Arm length', 'From the stem to the outer wall of the way back.',
      40, 5, 500, { step: 5 }),
    ...corridorFields(),
    ...wallFields(),
    stemLook: look('Stem', 'The two walls of the stem.', BARS),
    leftLook: look('Left loop', 'The walls of the way back on the left.', DOTS),
    rightLook: look('Right loop', 'The walls of the way back on the right.', LEVEL_STRIPES),
    rewardLook: look('Reward corners', 'The outer walls of the far corners, where the reward is.', REWARD),
    plainLook: look('Other walls', 'Ahead of the stem and behind it.', PLAIN_WALL),
    ...surroundFields(),
    ...taskFields('Continuous alternation: reward in the far corner on the side not chosen last. A lap leads up '
      + 'the stem and round by a way back; the next one begins at the foot of the stem. It is no test of memory: '
      + 'the swing of its run alone can make an animal alternate.'),
    ...alternationFields(),
  },

  constrain(v, say) {
    // A block between the stem and a way back has a wall on each side
    const least = tidyUp(v.width + 2 * v.wallThickness + 1)
    if (v.armLength >= least) return
    v.armLength = least
    say('armLength', `The arms must be longer than the corridor is wide; ${least} cm is used.`)
  },

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const x = w + v.armLength, stem = v.stemLength / 2, z = stem + v.width
    const stemWalls = palette.material('stemWalls', v.stemLook)
    const reward = palette.material('rewardWalls', v.rewardLook)
    const leftWalls = palette.material('leftLoopWalls', v.leftLook)
    const rightWalls = palette.material('rightLoopWalls', v.rightLook)
    const plain = palette.material('plainWalls', v.plainLook), floor = palette.material('floor', v.floor)

    const beyond = v.armLength - v.width // of an arm, up to the corner with the reward
    const outer = wallsAlong([[-x, -z], [x, -z], [x, z], [-x, z]], [
      [
        stretch('leftRewardFar', reward, v.width), stretch('leftArmFar', leftWalls, beyond),
        stretch('junctionWall', plain),
        stretch('rightArmFar', rightWalls, beyond), stretch('rightRewardFar', reward, v.width),
      ],
      [stretch('rightRewardSide', reward, v.width), stretch('rightReturnOuter', rightWalls)],
      [
        stretch('rightBaseNear', rightWalls, v.armLength), stretch('stemEnd', plain),
        stretch('leftBaseNear', leftWalls, v.armLength),
      ],
      [stretch('leftReturnOuter', leftWalls), stretch('leftRewardSide', reward, v.width)],
    ], size)
    /** The walls of a block: the one that faces right, then round by the far side to the near one. */
    const block = ({ x0, x1, z0, z1 }: Rect, faces: Stretch[]) =>
      wallsAlong([[x1, z1], [x1, z0], [x0, z0], [x0, z1]], faces.map(face => [face]), size)
    const left = block(rect(-x + v.width, -stem, -w, stem), [
      stretch('stemLeft', stemWalls), stretch('leftArmNear', leftWalls),
      stretch('leftReturnInner', leftWalls), stretch('leftBaseFar', leftWalls),
    ])
    const right = block(rect(w, -stem, x - v.width, stem), [
      stretch('rightReturnInner', rightWalls), stretch('rightArmNear', rightWalls),
      stretch('stemRight', stemWalls), stretch('rightBaseFar', rightWalls),
    ])
    const loop = (side: 'left' | 'right') => {
      const names = (...parts: string[]) => parts.map(part => side + part)
      return group(`${side}Loop`, [
        ...pick(outer, ...names('ArmFar', 'RewardFar', 'RewardSide', 'ReturnOuter', 'BaseNear')),
        ...pick(side === 'left' ? left : right, ...names('ArmNear', 'ReturnInner', 'BaseFar')),
      ])
    }

    /** Length of the zones that a lap leads through: at both ends of the stem, half way down the ways back. */
    const part = Math.min(10, v.stemLength / 2), gap = Math.max(5, z / 10)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, stem - Math.min(START_GAP, part / 2)), {
      objects: [
        floorUnder('floor', grown(rect(-x, -z, x, z), t), v.floor, floor),
        group('stem', [
          ...pick(left, 'stemLeft'), ...pick(right, 'stemRight'), ...pick(outer, 'stemEnd', 'junctionWall'),
        ]),
        loop('left'),
        loop('right'),
      ],
      zones: {
        rewardLeft: zoneOver(rect(-x, -z, -x + v.width, -stem), v.wallHeight),
        rewardRight: zoneOver(rect(x - v.width, -z, x, -stem), v.wallHeight),
        stemFoot: zoneOver(rect(-w, stem - part, w, stem), v.wallHeight),
        stemTop: zoneOver(rect(-w, -stem, w, part - stem), v.wallHeight),
        returnLeft: zoneOver(rect(-x, -part / 2, -x + v.width, part / 2), v.wallHeight),
        returnRight: zoneOver(rect(x - v.width, -part / 2, x, part / 2), v.wallHeight),
      },
      task: !v.task ? null : alternateByLap({
        left: 'rewardLeft', right: 'rewardRight', foot: 'stemFoot', top: 'stemTop',
        waysBack: ['returnLeft', 'returnRight'], ...v,
      }),
      dimensions: [
        dimension([x + t, stem], [x + t, -stem], gap),
        dimension([-x, -z - t], [-w, -z - t], -gap),
        dimension([-w, z + t], [w, z + t], gap),
      ],
      notes: [
        ...phaseNote('the stem', v.stemLength, v.stemLook),
        ...phaseNote('the left way back', v.stemLength + v.width, v.leftLook),
        ...phaseNote('the right way back', v.stemLength + v.width, v.rightLook),
      ],
    })
  },
})
