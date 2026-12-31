import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import * as commands from '../../../../src/designer/core/commands.ts'
import { matrixEuler, eulerMatrix, multiply, wrapDegrees, yawMatrix } from '../../../../src/designer/core/geometry.ts'
import type { Ref } from '../../../../src/designer/core/refs.ts'
import { pointerOf, refAtPointer, refExists } from '../../../../src/designer/core/refs.ts'
import { findNode, freeId, nodeIds, toId, scopeOf, walkNodes } from '../../../../src/designer/core/tree.ts'
import { valueAt } from '../../../../src/experiment/diagnostics.ts'
import type { SceneNode, Vec3 } from '../../../../src/experiment/types.ts'
import { middleOf, thingOf } from '../../../../src/designer/ui/world/things.ts'
import { fixture } from './fixture.ts'
import { difference, worldPoses } from './worldPoses.ts'

const node = <T extends SceneNode['type']>(file: ReturnType<typeof fixture>, id: string) =>
  findNode(scopeOf(file).world, id)!.node as Extract<SceneNode, { type: T }>
const EPS = 2e-6 // commands round to 1e-6

/** A deterministic random number in [low, high). */
function random(seed: number) {
  let state = seed >>> 0
  return (low: number, high: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return low + (high - low) * state / 2 ** 32
  }
}

describe('moving, turning and mirroring', () => {
  const refs: Ref[] = ['object:leftWall', 'object:armFloor', 'object:armWall', 'object:panel', 'object:pillar', 'object:ball']

  it.each(refs)('moves %s by the offset in the world and turns nothing', (target) => {
    const file = fixture()
    const before = worldPoses(file)
    commands.move(scopeOf(file), [target], [3, 1.5, -7])
    const after = worldPoses(file)
    for (const [id, pose] of before) {
      const moved = `object:${id}` === target
      const expected = moved ? new THREE.Matrix4().makeTranslation(3, 1.5, -7).multiply(pose) : pose
      expect(difference(after.get(id)!, expected), id).toBeLessThan(EPS)
    }
  })

  it('turns any selection about a vertical axis as one rigid body', () => {
    const next = random(7)
    for (let run = 0; run < 60; run++) {
      const file = fixture()
      const chosen = refs.filter(() => next(0, 1) < 0.6)
      if (!chosen.length) continue
      const degrees = run % 3 === 0 ? 90 * Math.round(next(-3, 3)) : next(-360, 360)
      const pivot: Vec3 = [next(-20, 20), next(-5, 5), next(-60, 20)]
      const before = worldPoses(file)
      commands.rotate(scopeOf(file), chosen, degrees, pivot)
      const after = worldPoses(file)
      const turn = new THREE.Matrix4().makeTranslation(...pivot)
        .multiply(new THREE.Matrix4().makeRotationY(degrees * Math.PI / 180)).multiply(new THREE.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2]))
      for (const [id, pose] of before) {
        const expected = chosen.includes(`object:${id}`) ? turn.clone().multiply(pose) : pose
        expect(difference(after.get(id)!, expected), `${id}, ${degrees} degrees`).toBeLessThan(1e-5)
      }
    }
  })

  it('turns back to where things stood: the middle does not move with the turn', () => {
    const selections: Ref[][] = [['object:arm'], ['object:cues'], ['object:leftWall', 'object:ball', 'zone:goalLeft'], ['zone:goalRight', 'spawn:second'], ['object:panel']]
    for (const refs of selections) {
      const file = fixture()
      const before = worldPoses(file)
      const middle = commands.pivotOf(scopeOf(file), refs)!
      commands.rotate(scopeOf(file), refs, 37)
      expect(Math.hypot(...commands.pivotOf(scopeOf(file), refs)!.map((v, i) => v - middle[i]!)), refs.join()).toBeLessThan(1e-5)
      commands.rotate(scopeOf(file), refs, -37)
      for (const [id, pose] of worldPoses(file)) expect(difference(pose, before.get(id)!), `${refs.join()}: ${id}`).toBeLessThan(1e-5)
    }
    // What stands along the axes is turned about the middle of its bounds
    const { min, max } = commands.selectionBounds(scopeOf(fixture()), ['object:leftWall', 'object:rightWall'])!
    const pivot = commands.pivotOf(scopeOf(fixture()), ['object:leftWall', 'object:rightWall'])!
    pivot.forEach((v, i) => expect(v).toBeCloseTo((min[i]! + max[i]!) / 2, 6))
  })

  it('turn a leaning group about the same point as its data sheet does, and an empty one where it is', () => {
    const file = fixture()
    const cues = findNode(file.worlds.maze!, 'cues')!.node
    Object.assign(cues, { rotation: [25, 40, 10] })
    delete (cues as { yaw?: number }).yaw
    file.worlds.maze!.objects.push({ type: 'group', id: 'nothing', position: [7, 0, -9], children: [] })
    const scope = scopeOf(file)
    const [x, z] = middleOf([thingOf(scope, 'object:cues')!])!
    const pivot = commands.pivotOf(scope, ['object:cues'])!
    expect([pivot[0], pivot[2]]).toEqual([expect.closeTo(x, 5), expect.closeTo(z, 5)])
    commands.rotate(scope, ['object:nothing'], 90)
    expect(findNode(scope.world, 'nothing')!.node).toMatchObject({ position: [7, 0, -9], yaw: 90 })
  })

  it('keeps quarter turns exact: four of them give back the file', () => {
    const file = fixture()
    const before = structuredClone(file)
    for (let i = 0; i < 4; i++) commands.rotate(scopeOf(file), ['object:arm', 'object:leftWall', 'zone:goalLeft', 'spawn:second'], 90, [0, 0, 0])
    expect(file).toEqual(before)
    commands.rotate(scopeOf(file), ['object:floor'], 90)
    expect(node<'box'>(file, 'floor')).toMatchObject({ yaw: 90, position: [0, -0.5, 0] })
  })

  it('turns zones, spawns and lights with the rest', () => {
    const file = fixture()
    commands.rotate(scopeOf(file), ['zone:goalLeft', 'zone:goalRight', 'spawn:second', 'light:1'], 90, [0, 0, 0])
    const { world } = scopeOf(file)
    // Counter-clockwise from above: -z goes to -x
    expect(world.zones!.goalLeft).toEqual({ position: [-90, 5, 10], size: [10, 10, 12], yaw: 90 })
    expect(world.zones!.goalRight!.yaw).toBe(120)
    expect(world.spawns.second).toEqual({ position: [-30, 0, -3], heading: 180 })
    expect(world.lights![1]).toMatchObject({ position: [-10, 20, 0] })
  })

  it.each(['x', 'z'] as const)('mirrors a copy of shapes across the plane %s = 0', (axis) => {
    const file = fixture()
    const before = worldPoses(file)
    // The copies come in the order of the tree, and what is in a group in the order it has there
    const originals: Ref[] = ['object:leftWall', 'object:arm', 'object:ball'], made = commands.mirror(scopeOf(file), originals, axis)
    const allIn = (refs: readonly Ref[]) => refs.flatMap(r => [...walkNodes([node(file, r.slice(7))])].map(visit => visit.node.id))
    const copies = new Map(allIn(originals).map((id, i) => [id, allIn(made)[i]!]))
    const after = worldPoses(file)
    for (const [id, pose] of before) expect(difference(after.get(id)!, pose), id).toBe(0)
    const flip = new THREE.Matrix4().makeScale(axis === 'x' ? -1 : 1, 1, axis === 'z' ? -1 : 1)
    const corners = (m: THREE.Matrix4, size: Vec3) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(
      (i & 1 ? 0.5 : -0.5) * size[0], (i & 2 ? 0.5 : -0.5) * size[1], (i & 4 ? 0.5 : -0.5) * size[2]).applyMatrix4(m))
    // The mirrored body fills the mirrored space: every corner has a partner
    for (const [id, size] of [['armFloor', [10, 1, 20]], ['armWall', [10, 10, 1]], ['pillar', [4, 12, 4]], ['leftWall', [100, 10, 1]], ['ball', [6, 6, 6]]] as Array<[string, Vec3]>) {
      const expected = corners(flip.clone().multiply(before.get(id)!), size)
      const found = corners(after.get(copies.get(id)!)!, size)
      for (const corner of expected) expect(Math.min(...found.map(f => f.distanceTo(corner))), id).toBeLessThan(1e-5)
    }
    // A panel faces where its mirror image faces
    const facing = (m: THREE.Matrix4) => new THREE.Vector3(0, 0, 1).transformDirection(m)
    expect(facing(after.get(copies.get('panel')!)!).distanceTo(facing(before.get('panel')!).applyMatrix4(flip))).toBeLessThan(1e-5)
  })

  it('names mirrored copies after the other side', () => {
    const file = fixture()
    const made = commands.mirror(scopeOf(file), ['zone:goalLeft', 'object:ball'], 'x')
    expect(made).toEqual(['object:ball2', 'zone:goalRight2'])
    const { world } = scopeOf(file)
    expect(world.zones!.goalRight2!.position).toEqual([10, 5, -90])
    expect(commands.mirroredName('leftArmWall')).toBe('rightArmWall')
    expect(commands.mirroredName('armRight')).toBe('armLeft')
    expect(commands.mirroredName('pillar')).toBe('pillar')
  })

  it('mirrors headings: left turns become right turns', () => {
    const file = fixture()
    commands.mirror(scopeOf(file), ['spawn:second'], 'x')
    expect(scopeOf(file).world.spawns.second2).toEqual({ position: [-3, 0, -30], heading: -90 })
    commands.mirror(scopeOf(file), ['spawn:start'], 'z')
    expect(scopeOf(file).world.spawns.spawn).toEqual({ position: [0, 0, 5], heading: 180 })
  })

  it('goes between Euler angles and matrices', () => {
    const next = random(3)
    for (let i = 0; i < 200; i++) {
      const angles: Vec3 = [next(-180, 180), next(-89, 89), next(-180, 180)]
      const back = eulerMatrix(matrixEuler(eulerMatrix(angles)))
      expect(Math.max(...back.map((v, k) => Math.abs(v - eulerMatrix(angles)[k]!)))).toBeLessThan(1e-6)
      const three = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...angles.map(a => a * Math.PI / 180) as Vec3, 'XYZ')).elements
      const mine = eulerMatrix(angles)
      expect(Math.max(...mine.map((v, k) => Math.abs(v - three[(k % 3) * 4 + Math.floor(k / 3)]!)))).toBeLessThan(1e-12)
    }
    expect(multiply(yawMatrix(90), yawMatrix(-90))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
    expect([wrapDegrees(270), wrapDegrees(-180), wrapDegrees(540), wrapDegrees(-90), wrapDegrees(360)]).toEqual([-90, 180, 180, -90, 0])
  })
})

describe('stretching', () => {
  it('keeps the opposite face of a box, also inside turned groups', () => {
    for (const [target, axis, side] of [['armFloor', 0, 1], ['armFloor', 2, -1], ['pillar', 1, 1], ['floor', 2, 1], ['panel', 0, -1]] as const) {
      const file = fixture()
      const size = (): Vec3 => {
        const n = node(file, target)
        return n.type === 'box' ? n.size : n.type === 'plane' ? [...n.size, 0] : n.type === 'cylinder' ? [2 * n.radius, n.height, 2 * n.radius] : [0, 0, 0]
      }
      const face = () => {
        const p: Vec3 = [0, 0, 0]
        p[axis] = -side * size()[axis]! / 2
        return new THREE.Vector3(...p).applyMatrix4(worldPoses(file).get(target)!)
      }
      const before = face()
      const wanted = size()[axis]! + 7.5
      expect(commands.resize(scopeOf(file), `object:${target}`, axis, side, wanted)).toBe(true)
      expect(size()[axis]).toBeCloseTo(wanted, 6)
      expect(face().distanceTo(before), target).toBeLessThan(EPS)
    }
  })

  it('stretches walls by their ends, height, base and thickness', () => {
    const file = fixture()
    commands.resize(scopeOf(file), 'object:leftWall', 0, 1, 80)
    expect(node<'wall'>(file, 'leftWall')).toMatchObject({ from: [-5.5, 0], to: [-5.5, -80] })
    commands.resize(scopeOf(file), 'object:leftWall', 0, -1, 60)
    expect(node<'wall'>(file, 'leftWall')).toMatchObject({ from: [-5.5, -20], to: [-5.5, -80] })
    commands.resize(scopeOf(file), 'object:leftWall', 1, 1, 15)
    expect(node<'wall'>(file, 'leftWall')).toMatchObject({ height: 15 })
    expect(node<'wall'>(file, 'leftWall').base).toBeUndefined()
    commands.resize(scopeOf(file), 'object:rightWall', 1, -1, 12)
    expect(node<'wall'>(file, 'rightWall')).toMatchObject({ height: 12 })
    expect(node<'wall'>(file, 'rightWall').base).toBeUndefined() // 2 - 2 = 0 is the default
    // Along -z the wall's own +z points to +x... the far face stays, the wall thickens to one side
    commands.resize(scopeOf(file), 'object:leftWall', 2, 1, 3)
    const wall = node<'wall'>(file, 'leftWall')
    expect(wall.thickness).toBe(3)
    expect(Math.abs(wall.from[0] + 5.5)).toBeCloseTo(1, 6)
    expect(wall.from[0]).toBe(wall.to[0])
  })

  it('stretches zones and never below the smallest extent', () => {
    const file = fixture()
    commands.resize(scopeOf(file), 'zone:goalLeft', 2, 1, 20)
    expect(scopeOf(file).world.zones!.goalLeft).toEqual({ position: [-10, 5, -86], size: [10, 10, 20] })
    commands.resize(scopeOf(file), 'zone:goalLeft', 0, 0, -5)
    expect(scopeOf(file).world.zones!.goalLeft!.size[0]).toBe(0.1)
    expect(commands.resize(scopeOf(file), 'object:arm', 0, 1, 5)).toBe(false)
    expect(commands.resize(scopeOf(file), 'object:panel', 2, 1, 5)).toBe(false)
  })
})

describe('the tree', () => {
  it('groups, moves between groups and ungroups without moving anything in the world', () => {
    const file = fixture()
    const before = worldPoses(file)
    const same = (step: string) => {
      const after = worldPoses(file)
      for (const [id, pose] of before) if (after.has(id)) expect(difference(after.get(id)!, pose), `${step}: ${id}`).toBeLessThan(1e-5)
    }
    const [made] = commands.group(scopeOf(file), ['object:ball', 'object:pillar', 'object:leftWall'], 'things')
    expect(made).toBe('object:things')
    expect(node<'group'>(file, 'things').children.map(c => c.id)).toEqual(['leftWall', 'pillar', 'ball'])
    same('group')
    expect(commands.reparent(scopeOf(file), 'things', 'arm', 0)).toBe(true)
    same('into a turned group')
    expect(commands.reparent(scopeOf(file), 'cues', null, 0)).toBe(true)
    expect(scopeOf(file).world.objects[0]!.id).toBe('cues')
    same('out to the top')
    const loose = commands.ungroup(scopeOf(file), ['object:arm'])
    expect(loose).toEqual(['object:things', 'object:armFloor', 'object:armWall'])
    same('ungroup')
    expect(findNode(scopeOf(file).world, 'arm')).toBe(null)
  })

  it('refuses to put a group into itself or a wall into a tilted group', () => {
    const file = fixture()
    const before = structuredClone(file)
    expect(commands.reparent(scopeOf(file), 'arm', 'cues')).toBe(false)
    expect(commands.reparent(scopeOf(file), 'arm', 'arm')).toBe(false)
    expect(commands.reparent(scopeOf(file), 'floor', 'ball')).toBe(false)
    expect(file).toEqual(before)
    node<'group'>(file, 'cues').rotation = [20, 0, 0]
    delete node<'group'>(file, 'cues').yaw
    expect(commands.reparent(scopeOf(file), 'leftWall', 'cues')).toBe(false)
    expect(commands.reparent(scopeOf(file), 'ball', 'cues')).toBe(true)
  })

  it('reorders within one list', () => {
    const file = fixture()
    const order = () => scopeOf(file).world.objects.map(n => n.id)
    commands.reparent(scopeOf(file), 'floor', null, 3)
    expect(order()).toEqual(['leftWall', 'rightWall', 'floor', 'arm', 'ball'])
    commands.reparent(scopeOf(file), 'ball', null, 0)
    expect(order()).toEqual(['ball', 'leftWall', 'rightWall', 'floor', 'arm'])
  })

  it('duplicates under free names, nested ids included', () => {
    const file = fixture()
    const made = commands.duplicate(scopeOf(file), ['object:arm', 'object:pillar', 'zone:goalLeft', 'spawn:start', 'light:1'])
    expect(made).toEqual(['object:arm2', 'zone:goalLeft2', 'spawn:spawn', 'light:2'])
    const ids = [...walkNodes(scopeOf(file).world.objects)].map(v => v.node.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(node<'group'>(file, 'arm2').children.map(c => c.id)).toEqual(['armFloor2', 'armWall2', 'cues2'])
  })

  it('repeats in a line and in a ring', () => {
    const file = fixture()
    const line = commands.array(scopeOf(file), ['object:ball'], { kind: 'line', count: 4, offset: [10, 0, 0] })
    expect(line).toEqual(['object:ball', 'object:ball2', 'object:ball3', 'object:ball4'])
    expect(line.map(r => node<'sphere'>(file, r.slice(7)).position![0])).toEqual([0, 10, 20, 30])
    const ring = commands.array(scopeOf(file), ['spawn:second'], { kind: 'ring', count: 4, center: [0, 0, 0], step: 90 })
    expect(ring.map(r => scopeOf(file).world.spawns[r.slice(6)]!.heading ?? 0)).toEqual([90, 180, -90, 0])
  })

  it('puts copies behind their originals in the order they are made', () => {
    const file = fixture()
    commands.array(scopeOf(file), ['object:ball', 'object:floor'], { kind: 'line', count: 4, offset: [10, 0, 0] })
    const ids = file.worlds.maze!.objects.map(o => o.id)
    const [balls, floors] = ['ball', 'floor'].map(name => ids.filter(id => id.startsWith(name)))
    const x = (id: string) => (node<'box'>(file, id).position ?? [0, 0, 0])[0]
    expect(balls!.map(x)).toEqual([0, 10, 20, 30])
    expect(floors!.map(x)).toEqual([0, 10, 20, 30])
    expect(ids.indexOf(balls![0]!) + 3).toBe(ids.indexOf(balls![3]!))
  })

  it('aligns and spreads by world bounds', () => {
    const file = fixture()
    commands.align(scopeOf(file), ['object:ball', 'object:leftWall', 'zone:goalLeft'], 0, 'min')
    const mins = (['object:ball', 'object:leftWall', 'zone:goalLeft'] as Ref[]).map(r => commands.refBounds(scopeOf(file), r)!.min[0])
    for (const m of mins) expect(m).toBeCloseTo(-15, 6)
    const spread = fixture()
    commands.addNode(scopeOf(spread), { type: 'box', id: 'a', size: [2, 2, 2], position: [0, 1, 0] })
    commands.addNode(scopeOf(spread), { type: 'box', id: 'b', size: [4, 2, 2], position: [3, 1, 0] })
    commands.addNode(scopeOf(spread), { type: 'box', id: 'c', size: [2, 2, 2], position: [21, 1, 0] })
    commands.distribute(scopeOf(spread), ['object:c', 'object:a', 'object:b'], 0)
    expect(node<'box'>(spread, 'b').position![0]).toBeCloseTo(10.5, 6) // gaps of 7.5 on both sides
  })

  it('puts things on the floor', () => {
    const file = fixture()
    commands.putOnFloor(scopeOf(file), ['object:pillar', 'object:ball'])
    expect(commands.refBounds(scopeOf(file), 'object:pillar')!.min[1]).toBeCloseTo(0, 6)
    expect(node<'sphere'>(file, 'ball').position).toEqual([0, 3, -50])
  })
})

describe('names and references', () => {
  it('renames a thing with everything that refers to it', () => {
    const file = fixture()
    commands.rename(scopeOf(file), 'material:cue', 'poster')
    expect([node<'wall'>(file, 'leftWall').material, node<'plane'>(file, 'panel').material]).toEqual(['poster', 'poster'])
    commands.rename(scopeOf(file), 'texture:stripes', 'bars')
    expect(scopeOf(file).world.materials!.poster!.texture).toBe('bars')
    commands.rename(scopeOf(file), 'zone:goalLeft', 'reward')
    expect(Object.keys(file.task!.stateMachine.states.run!.on!)).toEqual(['enter:reward', 'exit:reward'])
    commands.rename(scopeOf(file), 'spawn:second', 'middle')
    expect(file.task!.stateMachine.states.iti!.entry![0]).toEqual({ teleport: 'middle' })
    commands.rename(scopeOf(file), 'state:run', 'forage')
    expect(file.task!.stateMachine.initial).toBe('forage')
    expect(file.task!.stateMachine.states.iti!.on!['timer:iti']![0]!.goto).toBe('forage')
    expect(Object.keys(file.task!.stateMachine.states)).toEqual(['forage', 'iti'])
    commands.rename(scopeOf(file), 'world:maze', 'tmaze')
    expect([Object.keys(file.worlds), file.initialWorld]).toEqual([['tmaze'], 'tmaze'])
  })

  it('says why a name cannot be given', () => {
    const file = fixture()
    expect(commands.renameProblem(scopeOf(file), 'object:ball', 'FLOOR')).toBe('There is an object FLOOR already')
    expect(commands.renameProblem(scopeOf(file), 'object:ball', 'Ball')).toBe(null) // only its own case changes
    expect(commands.renameProblem(scopeOf(file), 'spawn:second', 'START')).toBe('There is a spawn point START already')
    expect(() => commands.rename(scopeOf(file), 'object:ball', 'floor')).toThrow(/There is an object floor already/)
  })

  it('removes things together with references that need them', () => {
    const file = fixture()
    commands.remove(scopeOf(file), ['material:cue', 'object:arm', 'zone:goalLeft', 'zone:goalRight', 'spawn:start', 'spawn:second', 'light:0'])
    const { world } = scopeOf(file)
    expect(node<'wall'>(file, 'leftWall').material).toBeUndefined()
    expect(world.zones).toBeUndefined()
    expect(Object.keys(world.spawns)).toEqual(['start'])
    expect(world.lights).toHaveLength(1)
    expect([...nodeIds(world)]).toEqual(['floor', 'leftWall', 'rightWall', 'ball'])
  })

  it('makes valid free ids from what people type', () => {
    expect(['left arm wall', '2nd cue', 'Übergang (final)', '***', 'a_b'].map(t => toId(t))).toEqual(['leftArmWall', 'n2ndCue', 'UbergangFinal', 'item', 'a_b'])
    expect([freeId('wall', ['Wall', 'wall2']), freeId('p3', ['p3']), freeId('x', [])]).toEqual(['wall3', 'p4', 'x'])
  })

  it('leads from references to pointers and back', () => {
    const file = fixture()
    const refs: Ref[] = ['object:floor', 'object:panel', 'object:cues', 'zone:goalRight', 'spawn:second', 'light:1', 'material:cue', 'texture:stripes', 'state:iti', 'world:maze']
    for (const r of refs) {
      const p = pointerOf(scopeOf(file), r)!
      expect(valueAt(file, p), r).toBeDefined()
      expect(refAtPointer(file, p), p).toEqual({ world: r.startsWith('state:') ? null : 'maze', ref: r })
      expect(refAtPointer(file, `${p}/something/0`).ref, p).toBe(r)
    }
    expect(pointerOf(scopeOf(file), 'object:panel')).toBe('/worlds/maze/objects/3/children/2/children/0')
    expect(refAtPointer(file, '/worlds/maze/environment/fog')).toEqual({ world: 'maze', ref: 'world:maze' })
    expect(refAtPointer(file, '/units/length')).toEqual({ world: null, ref: null })
    expect(refExists(scopeOf(file), 'light:2')).toBe(false)
  })
})

describe('converting', () => {
  it('turns walls into the same boxes and back', () => {
    const file = fixture()
    const before = worldPoses(file)
    commands.convert(scopeOf(file), ['object:rightWall', 'object:armWall'], 'box')
    expect(node<'box'>(file, 'rightWall')).toMatchObject({ type: 'box', size: [100, 10, 2], position: [5.5, 7, -50] })
    const after = worldPoses(file)
    for (const id of ['rightWall', 'armWall']) expect(difference(after.get(id)!, before.get(id)!), id).toBeLessThan(EPS)
    commands.convert(scopeOf(file), ['object:rightWall'], 'wall')
    expect(node<'wall'>(file, 'rightWall')).toMatchObject({ type: 'wall', from: [5.5, 0], to: [5.5, -100], height: 10, base: 2, thickness: 2 })
  })
})
