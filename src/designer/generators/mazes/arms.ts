// Mazes of straight arms around a junction, which stands on the origin: T, Y, plus and radial arm
// maze. An arm's length is measured from where it has its full width to its end wall. What is left or
// right about an arm is so for an agent that runs out from the junction.
//
// The T and the plus maze follow the axes, so their floors are slabs along the arms and their walls
// close all corners themselves (../scene.ts). The Y maze and the radial maze have arms at other
// angles: each is a group built along -Z and turned, on one rectangular floor under everything, since
// format 1.0 has no polygon floors (ADR-0005 F10) and slabs that cross at an angle would overlap. A
// post stands in every corner of theirs that is not square.
import type { SceneNode, Vec2 } from '../../../experiment/types.ts'
import {
  BARS, corridorFields, DOTS, LEVEL_STRIPES, PLAIN_WALL, REWARD, SKY_COLORS, SQUARES, surroundFields,
  wallFields,
} from '../looks.ts'
import { angle, choice, defineGenerator, integer, is, length, look } from '../parameters.ts'
import type { PatternSpec } from '../patterns.ts'
import {
  backedCorner, cosSin, createPalette, dimension, floorBox, floorLines, floorUnder, group, grown, mazeScene,
  outward, phaseNote, pick, rect, roundedCorner, spawnAt, START_GAP, stretch, tidy, turnedGroup, wallBehind,
  wallsAlong, zoneInArm, zoneOver,
} from '../scene.ts'
import {
  alternateByTrial, alternationFields, intervalField, rewardOncePerArm, taskFields, trialsField,
} from '../tasks.ts'

const armLengthField = (value: number) => ({
  armLength: length('Arm length', 'Free length of an arm, from the junction to its end wall.',
    value, 10, 1000, { step: 5 }),
})

const goalField = () => ({
  goalLength: length('Goal zone length', 'How far a goal zone reaches from the end of its arm. At full speed '
    + 'an animal moves up to 7 cm from one sample to the next.', 10, 3, 500, { section: 'Task' }),
})

type Arms = { armLength: number, goalLength: number }

/** A goal zone must not reach out of its arm. */
function fitGoal(v: Arms, say: (key: 'goalLength', message: string) => void): void {
  if (v.goalLength <= v.armLength) return
  v.goalLength = v.armLength
  say('goalLength', `A goal zone cannot be longer than its arm; ${v.armLength} cm is used.`)
}

const choiceLooks = () => ({
  stemLook: look('Stem', 'The two long walls of the stem.', BARS),
  leftLook: look('Left arm', 'The side walls of the left arm.', DOTS),
  rightLook: look('Right arm', 'The side walls of the right arm.', LEVEL_STRIPES),
  goalLook: look('Arm ends', 'The end walls of the two arms, where the reward is.', REWARD),
  plainLook: look('Other walls', 'The wall behind the start, and what else has no look of its own.',
    PLAIN_WALL),
})

const choiceTask = () => ({
  ...goalField(),
  ...taskFields('Rewarded alternation: after some trials rewarded on either side, only the side not '
    + 'chosen last is rewarded.'),
  ...intervalField(),
  ...alternationFields(),
})

interface ChoiceLooks { stemLook: PatternSpec, leftLook: PatternSpec, rightLook: PatternSpec }

/** `left` and `right`: how far from their end walls the left-hand walls of the two arms begin. */
const choiceNotes = (v: ChoiceLooks & { stemLength: number }, left: number, right: number) => [
  ...phaseNote('the stem', v.stemLength, v.stemLook),
  ...phaseNote('the left arm', left, v.leftLook),
  ...phaseNote('the right arm', right, v.rightLook),
]

export const tMaze = defineGenerator({
  id: 'tMaze',
  title: 'T-maze',
  summary: 'A stem that ends in a crossbar: one choice between left and right.',
  kind: 'maze',
  parameters: {
    stemLength: length('Stem length', 'Free length of the stem, from the wall behind the start to the '
      + 'crossbar.', 100, 15, 1000, { step: 5 }),
    ...armLengthField(40),
    ...corridorFields(),
    ...wallFields(),
    ...choiceLooks(),
    ...surroundFields(),
    ...choiceTask(),
  },
  constrain: fitGoal,

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness
    const armEnd = w + v.armLength, stemEnd = w + v.stemLength
    const stem = palette.material('stemWalls', v.stemLook)
    const left = palette.material('leftArmWalls', v.leftLook)
    const right = palette.material('rightArmWalls', v.rightLook)
    const goal = palette.material('goalWalls', v.goalLook)
    const plain = palette.material('plainWalls', v.plainLook), floor = palette.material('floor', v.floor)
    const walls = wallsAlong([
      [-armEnd, -w], [armEnd, -w], [armEnd, w], [w, w], [w, stemEnd], [-w, stemEnd], [-w, w], [-armEnd, w],
    ], [
      [
        stretch('leftArmFar', left, v.armLength), stretch('junctionWall', plain),
        stretch('rightArmFar', right, v.armLength),
      ],
      [stretch('rightArmEnd', goal)], [stretch('rightArmNear', right)],
      [stretch('stemRight', stem)], [stretch('stemEnd', plain)], [stretch('stemLeft', stem)],
      [stretch('leftArmNear', left)], [stretch('leftArmEnd', goal)],
    ], { height: v.wallHeight, thickness: t })

    const lines = floorLines(v.floor, w + t, w + t)
    const crossbar = lines.fit(grown(rect(-armEnd, -w, armEnd, w), t))
    const stemFloor = { ...lines.fit(rect(-w - t, w, w + t, stemEnd + t)), z0: crossbar.z1 }
    const gap = Math.max(5, stemEnd / 20)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, stemEnd - START_GAP), {
      objects: [
        group('floors', [floorBox('stemFloor', stemFloor, floor), floorBox('armsFloor', crossbar, floor)]),
        group('stem', pick(walls, 'stemLeft', 'stemRight', 'stemEnd')),
        group('leftArm', pick(walls, 'leftArmNear', 'leftArmFar', 'leftArmEnd')),
        group('rightArm', pick(walls, 'rightArmFar', 'rightArmNear', 'rightArmEnd')),
        ...pick(walls, 'junctionWall'),
      ],
      zones: {
        goalLeft: zoneOver(rect(-armEnd, -w, -armEnd + v.goalLength, w), v.wallHeight),
        goalRight: zoneOver(rect(armEnd - v.goalLength, -w, armEnd, w), v.wallHeight),
      },
      task: v.task ? alternateByTrial({ left: 'goalLeft', right: 'goalRight', ...v }) : null,
      dimensions: [
        dimension([w + t, stemEnd], [w + t, w], gap),
        dimension([-armEnd, -w - t], [-w, -w - t], -gap),
        dimension([w, -w - t], [armEnd, -w - t], -gap),
        dimension([-w, stemEnd + t], [w, stemEnd + t], gap),
      ],
      notes: choiceNotes(v, v.armLength, v.armLength),
    })
  },
})

export const yMaze = defineGenerator({
  id: 'yMaze',
  title: 'Y-maze',
  summary: 'A stem that forks into two arms at an angle: one choice between left and right.',
  kind: 'maze',
  parameters: {
    stemLength: length('Stem length', 'Free length of the stem, from the wall behind the start to the fork.',
      80, 15, 1000, { step: 5 }),
    ...armLengthField(60),
    armAngle: angle('Angle between the arms',
      'With 120 all three corridors are alike; with less the arms point more ahead.', 120, 60, 160),
    ...corridorFields(),
    ...wallFields(),
    ...choiceLooks(),
    ...surroundFields(),
    ...choiceTask(),
  },
  constrain: fitGoal,

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const stem = palette.material('stemWalls', v.stemLook), goal = palette.material('goalWalls', v.goalLook)
    const plain = palette.material('plainWalls', v.plainLook), floor = palette.material('floor', v.floor)
    // The middle lines of the three corridors meet at the origin. Two walls that share a corner begin
    // where their outer faces cross, this far from the origin along their corridors
    const yaw = v.armAngle / 2, [cos, sin] = cosSin(yaw)
    const fork = tidy((w + t) * sin / (1 + cos)), tip = tidy((w + t) * cos / sin)
    const stemEnd = fork + v.stemLength, armEnd = Math.max(fork, tip) + v.armLength

    /**
     * An arm, built along -Z: its outer wall begins at the fork from the stem, its inner one at the tip
     * between the arms.
     */
    const arm = (name: 'left' | 'right', heading: number, pattern: PatternSpec) => {
      const material = palette.material(`${name}ArmWalls`, pattern)
      const outer = { id: `${name}ArmOuter`, from: fork }, inner = { id: `${name}ArmInner`, from: tip }
      const [onLeft, onRight] = name === 'left' ? [outer, inner] : [inner, outer]
      return turnedGroup(`${name}Arm`, heading, [
        wallBehind(onLeft.id, [-w, -onLeft.from], [-w, -armEnd - t], size, material),
        wallBehind(onRight.id, [w, -armEnd], [w, -onRight.from], size, material),
        wallBehind(`${name}ArmEnd`, [-w, -armEnd], [w + t, -armEnd], size, goal),
      ])
    }
    // The floor reaches 2 cm past the outermost corners: the arms' ends, the stem's, and the post
    // between the arms
    const middle = (w + t) / sin
    const ends = [outward(-yaw, armEnd + t, w + t), outward(-yaw, armEnd + t, -w - t)]
    const xs = ends.map(([x]) => x), zs = [...ends.map(([, z]) => z), stemEnd + t, -middle - t]
    const slab = grown(rect(-Math.max(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)), 2)
    const gap = Math.max(5, armEnd / 15)
    const beside = (heading: number, aside: number): [Vec2, Vec2] =>
      [outward(heading, armEnd - v.armLength, aside), outward(heading, armEnd, aside)]
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, stemEnd - START_GAP), {
      objects: [
        floorUnder('floor', slab, v.floor, floor),
        group('stem', [
          wallBehind('stemLeft', [-w, stemEnd], [-w, fork], size, stem),
          wallBehind('stemRight', [w, fork], [w, stemEnd + t], size, stem),
          wallBehind('stemEnd', [w, stemEnd], [-w - t, stemEnd], size, plain),
        ]),
        arm('left', yaw, v.leftLook),
        arm('right', -yaw, v.rightLook),
        group('posts', [
          roundedCorner('postLeft', [-w - t, fork], size, plain),
          roundedCorner('postRight', [w + t, fork], size, plain),
          roundedCorner('postMiddle', [0, -middle], size, plain),
        ]),
      ],
      zones: {
        goalLeft: zoneInArm(yaw, v.width, armEnd - v.goalLength, armEnd, v.wallHeight),
        goalRight: zoneInArm(-yaw, v.width, armEnd - v.goalLength, armEnd, v.wallHeight),
      },
      task: v.task ? alternateByTrial({ left: 'goalLeft', right: 'goalRight', ...v }) : null,
      dimensions: [
        dimension([w + t, stemEnd], [w + t, fork], gap),
        dimension(...beside(yaw, -w - t), -gap),
        dimension(...beside(-yaw, w + t), gap),
        dimension([-w, stemEnd + t], [w, stemEnd + t], gap),
      ],
      notes: choiceNotes(v, armEnd - fork, armEnd - tip),
    })
  },
})

const onceTask = () => ({
  ...goalField(),
  ...taskFields('Every arm holds one reward per round; when all have been visited, a blank interval '
    + 'and back to the middle. An animal that always takes the next arm needs no memory for it: the '
    + 'ready-made radial maze is one that asks for memory.'),
  ...intervalField(),
  ...trialsField('Rounds', 'The session ends after this many.', 20),
})

export const plusMaze = defineGenerator({
  id: 'plusMaze',
  title: 'Plus maze',
  summary: 'Four arms at right angles around a square, each with its own look.',
  kind: 'maze',
  parameters: {
    ...armLengthField(40),
    ...corridorFields(),
    ...wallFields(),
    northLook: look('Far arm', 'The side walls of the arm ahead of the animal at the start.', BARS),
    eastLook: look('Right arm', 'The side walls of the arm on its right.', LEVEL_STRIPES),
    southLook: look('Near arm', 'The side walls of the arm behind it.', SQUARES),
    westLook: look('Left arm', 'The side walls of the arm on its left.', DOTS),
    goalLook: look('Arm ends', 'The end walls of the four arms.', REWARD),
    ...surroundFields(),
    ...onceTask(),
  },
  constrain: fitGoal,

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness, end = w + v.armLength, g = v.goalLength
    const goal = palette.material('goalWalls', v.goalLook), floor = palette.material('floor', v.floor)
    const arms = (['north', 'east', 'south', 'west'] as const).map((name) => {
      const pattern = v[`${name}Look`]
      return { name, pattern, material: palette.material(`${name}Walls`, pattern) }
    })
    // Clockwise from the far arm's right wall: an arm's right wall, then the next arm's left wall and end
    const walls = wallsAlong([
      [w, -end], [w, -w], [end, -w], [end, w], [w, w], [w, end],
      [-w, end], [-w, w], [-end, w], [-end, -w], [-w, -w], [-w, -end],
    ], arms.flatMap(({ name, material }, i) => {
      const next = arms[(i + 1) % 4]!
      return [
        [stretch(`${name}Right`, material)],
        [stretch(`${next.name}Left`, next.material)], [stretch(`${next.name}End`, goal)],
      ]
    }), { height: v.wallHeight, thickness: t })

    const lines = floorLines(v.floor, w + t, w + t)
    const farToNear = lines.fit(grown(rect(-w, -end, w, end), t))
    const across = lines.fit(grown(rect(-end, -w, end, w), t))
    const gap = Math.max(5, end / 10)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, 0), {
      objects: [
        group('floors', [
          floorBox('northSouthFloor', farToNear, floor),
          floorBox('eastFloor', { ...across, x0: farToNear.x1 }, floor),
          floorBox('westFloor', { ...across, x1: farToNear.x0 }, floor),
        ]),
        ...arms.map(({ name }) =>
          group(`${name}Arm`, pick(walls, `${name}Left`, `${name}Right`, `${name}End`))),
      ],
      zones: {
        northEnd: zoneOver(rect(-w, -end, w, -end + g), v.wallHeight),
        eastEnd: zoneOver(rect(end - g, -w, end, w), v.wallHeight),
        southEnd: zoneOver(rect(-w, end - g, w, end), v.wallHeight),
        westEnd: zoneOver(rect(-end, -w, -end + g, w), v.wallHeight),
      },
      task: !v.task ? null
        : rewardOncePerArm({ northEnd: 'North', eastEnd: 'East', southEnd: 'South', westEnd: 'West' }, v),
      dimensions: [
        dimension([w + t, -w], [w + t, -end], gap),
        dimension([w, -w - t], [end, -w - t], -gap),
        dimension([-w, end + t], [w, end + t], gap),
      ],
      notes: arms.flatMap(({ name, pattern }) => phaseNote(`the ${name} arm`, v.armLength, pattern)),
    })
  },
})

/** Looks for as many arms as there can be, all different, neighbours least alike. */
const ARM_LOOKS: readonly PatternSpec[] = [
  BARS, DOTS, LEVEL_STRIPES, SQUARES,
  { kind: 'grating', period: 5, orientation: 45 },
  { kind: 'rings', period: 10, rings: 2 },
  { kind: 'grating', period: 5, orientation: 135 },
  { kind: 'triangles', period: 10 },
  { kind: 'noise', period: 20, grain: 2, seed: 1 },
  { kind: 'grating', period: 10, orientation: 90 },
  { kind: 'dots', period: 20, diameter: 1.5, coverage: 0.3, seed: 2 },
  { kind: 'plain', color: '#f2f2f2' },
]

/** The smallest hub whose sides have room for the arms with their walls, to a tenth of a millimetre. */
const smallestHub = (arms: number, width: number, thickness: number): number =>
  Math.ceil(((width + 2 * thickness) / Math.tan(Math.PI / arms)) * 100 - 1e-6) / 100

export const radialArm = defineGenerator({
  id: 'radialArm',
  title: 'Radial arm maze',
  summary: 'Three to twelve arms around a hub, for foraging and for tasks of spatial memory.',
  kind: 'maze',
  parameters: {
    arms: integer('Arms', 'Evenly spread around the hub, the first one ahead of the animal at the start.',
      8, 3, 12),
    ...armLengthField(40),
    ...corridorFields(),
    hubSize: length('Hub', 'Twice the way from the middle to the mouth of an arm: the width of the hub if '
      + 'the number of arms is even. The hub has a side for every arm.', 40, 5, 500),
    ...wallFields(),
    armLooks: choice('Arm walls', 'Different patterns tell the arms apart; without them, only their '
      + 'direction.', { different: 'All different', same: 'All alike' }, 'different', { section: 'Look' }),
    armLook: look('Arms', 'The side walls of all arms.', BARS, { when: [is('armLooks', 'same')] }),
    hubLook: look('Hub walls', 'Between the arms.', PLAIN_WALL),
    goalLook: look('Arm ends', 'The end walls of the arms.', REWARD),
    ...surroundFields(),
    ...onceTask(),
  },
  constrain(v, say) {
    fitGoal(v, say)
    const smallest = smallestHub(v.arms, v.width, v.wallThickness)
    if (v.hubSize >= smallest) return
    v.hubSize = smallest
    say('hubSize', `${v.arms} arms of ${v.width} cm do not fit around a smaller hub; ${smallest} cm is used.`)
  },

  build(v) {
    const palette = createPalette()
    const w = v.width / 2, t = v.wallThickness, size = { height: v.wallHeight, thickness: t }
    const mouth = v.hubSize / 2, end = mouth + v.armLength
    // The hub is a polygon with an arm in the middle of every side. Half a side, and what the arm with
    // its walls leaves of it, a shoulder on either hand; and how far the corners are from the middle
    const halfSide = mouth * Math.tan(Math.PI / v.arms), corner = mouth / Math.cos(Math.PI / v.arms)
    const hasShoulders = halfSide - w - t > 0.05
    const hub = palette.material('hubWalls', v.hubLook), goal = palette.material('goalWalls', v.goalLook)

    const arms = Array.from({ length: v.arms }, (_, i) => {
      const name = `arm${i + 1}`
      return {
        name, end: `${name}End`,
        /** Clockwise from the arm ahead, as an angle from -180 to 180. */
        yaw: (2 * i < v.arms ? 0 : 360) - (360 * i) / v.arms,
        /** The way from the middle to the hub's corner after this arm. */
        cornerYaw: -(360 * (i + 0.5)) / v.arms,
        material: v.armLooks === 'same' ? palette.material('armWalls', v.armLook)
          : palette.material(`${name}Walls`, ARM_LOOKS[i]!),
      }
    })
    const reach = Math.max(Math.hypot(end + t, w + t), corner + t) + 2
    const gap = Math.max(5, end / 12)
    return mazeScene(palette, SKY_COLORS[v.sky], spawnAt(0, 0), {
      objects: [
        floorUnder('floor', rect(-reach, -reach, reach, reach), v.floor, palette.material('floor', v.floor)),
        ...arms.map(({ name, yaw, material }): SceneNode => turnedGroup(name, yaw, [
          wallBehind(`${name}Left`, [-w, -mouth], [-w, -end - t], size, material),
          wallBehind(`${name}Right`, [w, -end], [w, -mouth], size, material),
          wallBehind(`${name}End`, [-w, -end], [w + t, -end], size, goal),
          ...(hasShoulders ? [
            wallBehind(`${name}HubLeft`, [-halfSide, -mouth], [-w - t, -mouth], size, hub),
            wallBehind(`${name}HubRight`, [w + t, -mouth], [halfSide, -mouth], size, hub),
          ] : []),
        ])),
        group('posts', arms.map(({ cornerYaw }, i) =>
          backedCorner(`post${i + 1}`, outward(cornerYaw, corner), outward(cornerYaw, 1), size, hub))),
      ],
      zones: Object.fromEntries(arms.map(arm =>
        [arm.end, zoneInArm(arm.yaw, v.width, end - v.goalLength, end, v.wallHeight)])),
      task: v.task
        ? rewardOncePerArm(Object.fromEntries(arms.map((arm, i) => [arm.end, String(i + 1)])), v) : null,
      dimensions: [
        dimension([w + t, -mouth], [w + t, -end], gap),
        dimension([-w, -end - t], [w, -end - t], -gap),
        dimension([0, -mouth], [0, v.arms % 2 === 0 ? mouth : 0], 0),
      ],
      notes: v.armLooks === 'same' ? phaseNote('the arms', v.armLength, v.armLook) : [],
    })
  },
})
