// What the lists, the status bar and the data sheets say about a thing: its kind and its size.
import { describe as suite, expect, it } from 'vitest'
import type { ExperimentFile, SceneNode, World } from '../../../../src/experiment/types.ts'
import { describe, place, worldSize } from '../../../../src/designer/app/describe.ts'
import { ref } from '../../../../src/designer/core/refs.ts'
import type { RefKind } from '../../../../src/designer/core/refs.ts'
import { scopeOf } from '../../../../src/designer/core/tree.ts'
import { addWorld, emptyWorld } from '../../../../src/designer/core/worlds.ts'
import { fixture } from '../core/fixture.ts'

const X = '\u00d7'
const figure = (file: ExperimentFile, kind: RefKind, id: string | number) => describe(scopeOf(file), ref(kind, id))?.figure
const world = (objects: SceneNode[], spawns: World['spawns'] = {}): World => ({ fall: 'none', spawns, objects })
const inUnit = (length: 'mm' | 'cm' | 'm', objects: SceneNode[]): ExperimentFile => ({
  ...fixture(), units: { length }, worlds: { maze: world(objects) },
})

suite('what is said of a thing', () => {
  it('names the kind and the size of everything a file has', () => {
    const file = fixture(), about = (kind: RefKind, id: string | number) => {
      const it = describe(scopeOf(file), ref(kind, id))!
      return `${it.kind} ${it.name} ${it.figure}`.trim()
    }
    expect([about('object', 'floor'), about('object', 'leftWall'), about('object', 'pillar'), about('object', 'ball'), about('object', 'panel'), about('object', 'arm')])
      .toEqual([`Floor floor 40${X}100`, 'Wall leftWall 100', `Cylinder pillar \u00f84${X}12`, 'Ball ball \u00f86', `Panel panel 8${X}6`, 'Group arm 3'])
    expect([about('zone', 'goalLeft'), about('spawn', 'second'), about('light', 1), about('material', 'grey'), about('texture', 'stripes'), about('state', 'iti')])
      .toEqual([`Zone goalLeft 10${X}12`, 'Spawn point second 90\u00b0', 'Light Lamp 1', 'Material grey', 'Texture stripes', 'State iti'])
    for (const [kind, id] of [['object', 'gone'], ['zone', 'gone'], ['spawn', 'gone'], ['light', 9], ['material', 'gone'], ['state', 'gone'], ['world', 'gone']] as const) {
      expect(describe(scopeOf(file), ref(kind, id)), `${kind} ${id}`).toBeNull()
    }
  })

  it('says thin things in metres as exactly as in centimetres', () => {
    const file = inUnit('m', [
      { type: 'box', id: 'pane', size: [0.005, 0.4, 1.2], position: [0, 0.2, 0] },
      { type: 'box', id: 'film', size: [0.001, 0.4, 1.2], position: [0, 0.2, 0] },
      { type: 'cylinder', id: 'rod', radius: 0.0025, height: 0.1234, position: [0, 0, 0] },
      { type: 'wall', id: 'edge', from: [0, 0], to: [0.125, 0], height: 0.3 },
    ])
    expect(['pane', 'film', 'rod', 'edge'].map(id => figure(file, 'object', id)))
      .toEqual([`0.005${X}0.4${X}1.2`, `0.001${X}0.4${X}1.2`, `\u00f80.005${X}0.1234`, '0.125'])
    expect([place(12.34, scopeOf(file)), place(-12.34, scopeOf(fixture()))]).toEqual(['0.123', '\u221212.3'])
  })

  it('says the size of a world in the unit of the file, once for each version of the world', () => {
    const strip: SceneNode = { type: 'box', id: 'strip', size: [0.25, 0.01, 0.04], position: [0, 0, 0] }
    const file = inUnit('m', [strip])
    expect([worldSize(file, 'maze'), figure(file, 'world', 'maze')]).toEqual([`0.25${X}0.04`, `0.25${X}0.04`])
    // The same world under another unit, as after a change of the unit in the text of the file: a wall
    // without a thickness of its own is 1 cm thick in every unit
    const wall: SceneNode = { type: 'wall', id: 'wall', from: [0, 0], to: [2, 0], height: 1 }
    const cm = inUnit('cm', [wall])
    expect([worldSize(cm, 'maze'), worldSize({ ...cm, units: { length: 'm' } }, 'maze')]).toEqual([`2${X}1`, `2${X}0.01`])
    // The meadow round a maze and the hills behind it are no part of it; what stands beside it is
    const track: SceneNode[] = [
      { type: 'box', id: 'floor', size: [12, 1, 200], position: [0, -0.5, 0] },
      { type: 'group', id: 'around', position: [0, 0, -50], children: [
        { type: 'box', id: 'meadow', size: [900, 1, 900], position: [0, -2, 0], collider: 'none' },
        { type: 'sphere', id: 'hill', radius: 80, position: [300, 0, 0], collider: 'none' },
        { type: 'plane', id: 'sign', size: [10, 10], position: [12, 5, 0] },
      ] },
    ]
    expect(worldSize(inUnit('cm', track), 'maze')).toBe(`23${X}200`)
    expect(worldSize(inUnit('cm', [(track[1] as { children: SceneNode[] }).children[0]!]), 'maze')).toBe(`900${X}900`)
    const several = fixture()
    addWorld(several, emptyWorld(), 'open')
    expect(worldSize(several, 'open')).toBe(`100${X}100`)
    expect(worldSize({ ...several, worlds: { bare: world([], { a: { position: [0, 0, 0] }, b: { position: [50, 0, 50] } }) } }, 'bare')).toBe('empty')
  })
})
