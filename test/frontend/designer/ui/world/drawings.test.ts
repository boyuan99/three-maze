// The drawings of the data sheets, the key plan, and what the sheets of lights and of the world write
// (src/designer/ui/world).
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../../src/compiler/compileExperiment.ts'
import type { Light, World } from '../../../../../src/experiment/types.ts'
import { createDocument } from '../../../../../src/designer/core/document.ts'
import { setWorldParameter } from '../../../../../src/designer/task/edit.ts'
import { ballDrawing, boxDrawing, cylinderDrawing, panelDrawing, planOf, wallDrawing } from '../../../../../src/designer/ui/world/drawing.ts'
import type { Drawing, Item } from '../../../../../src/designer/ui/world/drawing.ts'
import { footprintsAmong, footprintsOf, isSpeck, keyPlan } from '../../../../../src/designer/ui/world/footprints.ts'
import { fullIntensity, intensityStep, intensityWords, lightAs, writeLight } from '../../../../../src/designer/ui/world/lights.ts'
import { ownValues } from '../../../../../src/designer/ui/world/ownValues.ts'
import { fogAs, pictureName, sightIn, tidyEnvironment } from '../../../../../src/designer/ui/world/surroundings.ts'
import { fixture } from '../../core/fixture.ts'

const WIDTH = 272
const figures = ({ items }: Drawing) => items.flatMap(item => item.kind === 'text' && item.look === 'figure' ? [item.text] : [])
/** The rightmost pixel of everything, texts by their width in Geist Mono. */
const rightEdge = ({ items }: Drawing) => Math.max(...items.map((item: Item) => {
  switch (item.kind) {
    case 'rect': case 'face': return item.x + item.width
    case 'circle': return item.x + item.r
    case 'line': return Math.max(item.x1, item.x2)
    case 'text': return item.x + (item.anchor === 'start' ? 6.9 : 3.45) * item.text.length
    case 'path': return 0
  }
}))

describe('drawings', () => {
  const SIZES: Array<[number, number, number]> = [
    [100, 10, 1], [11, 10, 1], [0.4, 0.2, 0.1], [420, 6, 0.4], [3000, 5, 1], [12, 400, 2], [132.93, 10.125, 1], [1000, 100, 10], [40, 3, 40], [2, 2, 90], [6, 6, 6],
    [0.1, 31, 0.1],
  ]
  it.each(SIZES)('of %d x %d x %d say the lengths and stay on the page', (a, b, c) => {
    const wall = wallDrawing({ length: a, height: b, thickness: c }, WIDTH, 'cm'), box = boxDrawing([a, b, c], WIDTH, 'cm')
    const panel = panelDrawing([a, b], WIDTH, 'cm'), pillar = cylinderDrawing(a, b, WIDTH, 'cm')
    expect(figures(wall)).toEqual(expect.arrayContaining([a, b].map(v => String(Number(v.toFixed(2))))))
    expect(figures(box)).toEqual(expect.arrayContaining([a, b, c].map(v => String(Number(v.toFixed(2))))))
    for (const drawing of [wall, box, panel, pillar, ballDrawing(a, WIDTH, 'cm')]) {
      expect(rightEdge(drawing)).toBeLessThanOrEqual(WIDTH + 1)
      expect(drawing.height).toBeGreaterThan(20)
      // The room that WorldSheet.vue keeps for it, so that the numbers under it stay where they are
      expect(drawing.height).toBeLessThanOrEqual(148)
      for (const item of drawing.items) if (item.kind === 'rect') expect(Math.min(item.width, item.height)).toBeGreaterThan(0)
    }
  })

  it('leaves out the middle of something far too long, and keeps its pattern in place', () => {
    const faces = wallDrawing({ length: 1000, height: 5, thickness: 1 }, WIDTH, 'cm').items.filter(item => item.kind === 'face')
    expect(faces.length).toBe(2)
    expect(faces[0]!.left).toBe(0)
    // The second half ends where the wall ends
    expect(faces[1]!.left + faces[1]!.width).toBeCloseTo(1000 * faces[1]!.scale, 6)
    expect(wallDrawing({ length: 100, height: 10, thickness: 1 }, WIDTH, 'cm').items.filter(item => item.kind === 'face').length).toBe(1)
  })

  it('draws the same size whatever unit the lengths are in', () => {
    const cm = wallDrawing({ length: 99, height: 10, thickness: 1 }, WIDTH, 'cm'), m = wallDrawing({ length: 0.99, height: 0.1, thickness: 0.01 }, WIDTH, 'm')
    const face = ({ items }: Drawing) => items.find(item => item.kind === 'face')!
    // But for the room its figures take beside it: '0.1' is longer than '10'
    expect(Math.abs(face(m).height - face(cm).height)).toBeLessThan(3)
    expect(Math.abs(face(m).width - face(cm).width)).toBeLessThan(20)
    expect(ballDrawing(80, WIDTH, 'mm').items.find(item => item.kind === 'face')).toMatchObject({ width: 64 })
  })

  it('says a millimetre in every unit, also in metres', () => {
    expect(figures(wallDrawing({ length: 0.4125, height: 0.1, thickness: 0.005 }, WIDTH, 'm'))).toEqual(['0.4125', '0.1', '0.005'])
    expect(figures(boxDrawing([0.001, 0.025, 0.002], WIDTH, 'm'))).toEqual(expect.arrayContaining(['0.001', '0.025', '0.002']))
    expect(figures(cylinderDrawing(0.035, 0.125, WIDTH, 'm'))).toEqual(['0.035', '0.125'])
    expect(figures(panelDrawing([0.125, 0.0625], WIDTH, 'm'))).toEqual(['0.125', '0.0625'])
    expect(figures(ballDrawing(0.0125, WIDTH, 'm'))).toEqual(['0.0125'])
  })

  it('lays down what is long along z, with the image of its top turned with it', () => {
    const [face] = boxDrawing([12, 1, 100], WIDTH, 'cm').items.filter(item => item.kind === 'face')
    expect(face).toMatchObject({ upright: true, face: [12, 100] })
    expect(face!.width).toBeGreaterThan(5 * face!.height)
    // A zone has no surface to put one on
    expect(boxDrawing([12, 1, 100], WIDTH, 'cm', 'zone').items.some(item => item.kind === 'face')).toBe(false)
  })
})

describe('footprints', () => {
  const compiled = compileExperiment(fixture(), { rapierVersion: '0.14.0' }).worlds.maze!.ir!.world
  it('has everything that stands somewhere', () => {
    const list = footprintsOf(compiled)
    expect(list.map(f => f.ref)).toEqual(expect.arrayContaining(['object:floor', 'object:pillar', 'zone:goalLeft', 'spawn:start', 'light:1']))
    expect(list.some(f => f.ref === 'light:0')).toBe(false)
    expect(list.filter(f => f.kind === 'floor').map(f => f.ref)).toEqual(['object:floor', 'object:armFloor'])
    expect(list.find(f => f.ref === 'object:leftWall')!.bounds).toEqual({ x0: -6, x1: -5, z0: -100, z1: 0 })
  })
  it('finds what is in a group, all levels down', () => {
    expect(footprintsAmong(compiled, ['object:arm']).map(f => f.ref).sort()).toEqual(['object:armFloor', 'object:armWall', 'object:panel', 'object:pillar'])
    expect(footprintsAmong(compiled, ['object:ball', 'zone:goalLeft', 'material:grey']).length).toBe(2)
  })
  it('draws the world small', () => {
    const plan = keyPlan(compiled)!
    expect(plan.width).toBeLessThanOrEqual(76)
    expect(plan.height).toBeLessThanOrEqual(48)
    const [x, y] = plan.at([0, -5])
    expect(x).toBeGreaterThan(0)
    expect(y).toBeLessThan(plan.height)
    expect(keyPlan({ ...compiled, primitives: [], zones: {}, spawns: {}, lights: [] })).toBe(null)
  })
  it('knows what is too small to be seen on it', () => {
    const { at } = keyPlan(compiled)!, all = footprintsOf(compiled)
    const small = (ref: string) => isSpeck(all.find(f => f.ref === ref)!, at)
    expect(['spawn:start', 'object:pillar', 'object:leftWall', 'object:floor'].map(small)).toEqual([true, true, false, false])
  })
  it('draws several things where they stand, lying if they are long', () => {
    const drawing = planOf(footprintsAmong(compiled, ['object:leftWall', 'object:rightWall']), WIDTH, 'cm')!
    expect(figures(drawing)).toEqual(['100', '12.5'])
    expect(figures(planOf(footprintsAmong(compiled, ['object:leftWall', 'object:rightWall']), WIDTH, 'm')!)).toEqual(['1', '0.125'])
    expect(planOf([], WIDTH, 'cm')).toBe(null)
  })
})

describe('lights', () => {
  const lamp: Light = { type: 'point', position: [1, 20, 3], color: '#ff0000', intensity: 1300, distance: 40 }
  it('changes the kind and keeps what the new kind can have, as bright as before', () => {
    // 1300 lights a floor 20 cm below a little more than fully, which is pi for the others
    expect(lightAs(lamp, 'directional', 'cm')).toEqual({ type: 'directional', position: [1, 20, 3], color: '#ff0000', intensity: 3.25 })
    expect(lightAs(lamp, 'ambient', 'cm')).toEqual({ type: 'ambient', color: '#ff0000', intensity: 3.25 })
    expect(lightAs(lightAs(lamp, 'directional', 'cm'), 'point', 'cm')).toEqual({ type: 'point', position: [1, 20, 3], color: '#ff0000', intensity: 1300 })
    expect(lightAs({ type: 'ambient' }, 'point', 'm')).toEqual({ type: 'point', position: [0, 1, 0], intensity: 10000 })
    expect(lightAs({ type: 'point', position: [0, 100, 0], intensity: 10000 }, 'ambient', 'cm')).toEqual({ type: 'ambient' })
    expect(lightAs(lamp, 'point', 'cm')).toBe(lamp)
  })
  it('says what an intensity does, and steps by a share of it', () => {
    expect(fullIntensity(lamp, 'cm')).toBeCloseTo(Math.PI * 400, 9)
    expect(fullIntensity({ ...lamp, position: [0, 0.2, 0] }, 'm')).toBeCloseTo(Math.PI * 400, 9)
    expect(fullIntensity({ ...lamp, decay: 1 }, 'cm')).toBeCloseTo(Math.PI * 20, 9)
    // One that lies on the floor or under it still has a strength
    expect(fullIntensity({ ...lamp, position: [0, -3, 0] }, 'cm')).toBeCloseTo(Math.PI, 9)
    expect([intensityStep(lamp, 'cm'), intensityStep({ ...lamp, position: [0, 480, 0] }, 'cm'), intensityStep({ type: 'ambient' }, 'cm')]).toEqual([20, 20000, 0.1])
    expect(intensityWords(lamp, 'cm')).toBe('1260 lights a white matt floor 20 cm below it fully; from twice the height it takes four times as much')
    expect(intensityWords({ ...lamp, position: [0, 0.125, 0], decay: 1 }, 'm')).toBe('39.3 lights a white matt floor 0.125 m below it fully')
    expect(intensityWords({ type: 'ambient' }, 'cm')).toBe('3.14 lights white matt surfaces fully')
  })
  it('leaves defaults out of the file', () => {
    const doc = createDocument(fixture())
    doc.edit('light', d => writeLight(d, 'light:0', (light) => { light.intensity = 1; light.color = '#ffffff' }))
    expect(doc.world.lights![0]).toEqual({ type: 'ambient' })
    expect(doc.edit('nobody', d => writeLight(d, 'light:9', () => ({ type: 'ambient' })))).toBe(false)
  })
})

describe('surroundings', () => {
  it('makes fog that hides the far end, in the unit of the file', () => {
    expect(fogAs(undefined, 'linear', '#a0a0a0', 110, 'cm')).toEqual({ type: 'linear', color: '#a0a0a0', near: 11, far: 110 })
    const thick = fogAs({ type: 'linear', color: '#ffffff', near: 1, far: 2 }, 'exp2', '#000000', 100, 'm')
    expect(thick).toMatchObject({ type: 'exp2', color: '#ffffff' })
    // 100 cm away, a twentieth of a thing is left
    expect(Math.exp(-(((thick as { density: number }).density * 1) ** 2))).toBeCloseTo(0.05, 1)
    expect(Number(sightIn((thick as { density: number }).density))).toBeCloseTo(1, 1)
    expect(fogAs(undefined, 'off', '#000000', 100, 'cm')).toBe(undefined)
  })
  it('takes empty surroundings out again, and knows a picture by its name', () => {
    const world = { environment: {} } as World
    tidyEnvironment(world)
    expect(world).toEqual({})
    expect(['assets/evening_road-2.exr', 'sky.EXR'].map(pictureName)).toEqual(['Evening road 2', 'Sky'])
    // One drawn here has its colours in its name
    expect(['assets/even-sky-b9bab6-dcdbd5.exr', 'haze-aabbcc-ffffff.exr', 'dusk-2f3437.exr', 'old-facade.exr'].map(pictureName))
      .toEqual(['Even sky', 'Haze', 'Dusk', 'Old facade'])
  })
})

describe('the values a world gives the task', () => {
  it('are the same rows in every world, without the name the rules for switching give each world', () => {
    const file = structuredClone(fixture()) as ReturnType<typeof fixture>
    const [id] = Object.keys(file.worlds) as [string]
    expect(ownValues(file, id)).toEqual([])
    file.worlds.dim = { ...structuredClone(file.worlds[id]!), taskParams: { world: 'dim', rewardMs: 40, quiet: true } }
    file.worlds[id]!.taskParams = { world: id, rewardMs: 70 }
    expect(ownValues(file, id)).toEqual([{ id: 'quiet', value: undefined, first: true }, { id: 'rewardMs', value: 70, first: 70 }])
    expect(ownValues(file, 'dim')).toEqual([{ id: 'quiet', value: true, first: true }, { id: 'rewardMs', value: 40, first: 70 }])

    // Only the world being edited changes, in a gesture too
    const doc = createDocument(file)
    const drag = doc.begin('Change rewardMs')
    drag.update(draft => setWorldParameter(draft, draft.worldId, 'rewardMs', 90))
    drag.commit()
    expect([doc.file.worlds[doc.worldId]!.taskParams!.rewardMs, doc.file.worlds.dim!.taskParams!.rewardMs, doc.file.version]).toEqual([90, 40, '1.1'])
  })
})
