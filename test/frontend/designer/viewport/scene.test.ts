// The world as the view sees it, by way of the model: what references mean, what is hidden, locked and
// can be picked, which names and lengths are written, and where the camera goes to show it all.
import { describe, expect, it } from 'vitest'
import { marksOf } from '../../../../src/designer/app/marks.ts'
import { ANALYSIS_DELAY_MS, createModel } from '../../../../src/designer/app/model.ts'
import { defaultWorkbench } from '../../../../src/designer/app/workbench.ts'
import { move } from '../../../../src/designer/core/commands.ts'
import type { Ref } from '../../../../src/designer/core/refs.ts'
import { outlinePoints } from '../../../../src/designer/viewport/bodies.ts'
import { FIRST } from '../../../../src/designer/viewport/camera.ts'
import type { Rig } from '../../../../src/designer/viewport/camera.ts'
import { createDrawnList } from '../../../../src/designer/viewport/drawn.ts'
import { legendOn, MARGINS } from '../../../../src/designer/viewport/framing.ts'
import type { Middle } from '../../../../src/designer/viewport/framing.ts'
import { frameOf, measuredOf } from '../../../../src/designer/viewport/measured.ts'
import { namesOf } from '../../../../src/designer/viewport/names.ts'
import { createSceneState } from '../../../../src/designer/viewport/scene.ts'
import { spawnFigure } from '../../../../src/designer/viewport/spawns.ts'
import { targetsOf } from '../../../../src/designer/viewport/targets.ts'
import { createTravel } from '../../../../src/designer/viewport/travel.ts'
import { createViews } from '../../../../src/designer/viewport/views.ts'
import type { Vec3 } from '../../../../src/experiment/types.ts'
import { handClock, memoryFiles } from '../app/fakes.ts'
import { fixture } from '../core/fixture.ts'
import { camera } from './shapes.ts'

const { overlays } = defaultWorkbench()

function setUp(file = fixture()) {
  const clock = handClock()
  const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after: clock.after })
  const scene = createSceneState(model)
  scene.sync(false)
  const figures = () =>
    scene.spawns.map(({ id, spawn }) => spawnFigure(id, spawn, model.rig, scene.bodies.list, 1))
  return { model, scene, clock, figures }
}
const sorted = (ids: Iterable<string>) => [...ids].sort()

describe('the scene', () => {
  it('knows what a reference means', () => {
    const { scene } = setUp()
    expect(sorted(scene.mean(['object:arm']).objects)).toEqual(['armFloor', 'armWall', 'panel', 'pillar'])
    expect(sorted(scene.mean(['object:cues', 'object:ball']).objects)).toEqual(['ball', 'panel', 'pillar'])
    for (const ref of ['material:cue', 'texture:stripes'] as Ref[]) {
      const { objects, wearers } = scene.mean([ref])
      expect([objects.size, sorted(wearers)]).toEqual([0, ['leftWall', 'panel']])
    }
    const mixed = scene.mean(['zone:goalLeft', 'spawn:second', 'light:1'])
    expect([sorted(mixed.zones), sorted(mixed.spawns), sorted(mixed.lights)])
      .toEqual([['goalLeft'], ['second'], ['1']])
  })

  it('leaves out what is hidden, by itself or with its group', () => {
    const { model, scene } = setUp()
    const before = scene.bounds!
    expect(before.max[0]).toBeGreaterThan(19)
    model.setHidden(['object:floor', 'object:cues'], true)
    model.setLocked(['object:arm'], true)
    scene.sync(false)
    expect(['object:panel', 'object:floor', 'object:armWall'].map(ref => scene.isHidden(ref as Ref)))
      .toEqual([true, true, false])
    expect(['object:pillar', 'object:armFloor', 'object:ball'].map(ref => scene.isLocked(ref as Ref)))
      .toEqual([true, true, false])
    // The large floor no longer counts for what fills the view
    expect(scene.bounds!.max[2]).toBeLessThan(before.max[2])
  })

  it('has of a zone that reaches far beyond all shapes only what is near them', () => {
    const file = fixture(), { zones } = file.worlds.maze!
    const { scene: before } = setUp()
    zones!.below = { position: [0, -4000, 0], size: [60, 8000, 120] }
    const { scene, model } = setUp(file), drawn = (id: string) => scene.zones.find(zone => zone.id === id)!.bounds
    expect(drawn('below')).toEqual({ min: [-30, before.bounds!.min[1] - 30, -60], max: [30, 0, 60] })
    expect(drawn('goalLeft')).toEqual(before.zones.find(zone => zone.id === 'goalLeft')!.bounds)
    expect(scene.bounds!.min[1]).toBe(before.bounds!.min[1] - 30)
    // One that lies all out there is where it is
    model.doc.edit('Lower it', ({ world }) => { world.zones!.below!.position = [0, -5000, 0] })
    scene.sync(false)
    expect(drawn('below').max[1]).toBe(-1000)
  })

  it('keeps the last good state while the file has errors', () => {
    const { model, scene } = setUp()
    const list = scene.bodies.list.map(b => b.id)
    model.doc.edit('Break it', ({ world }) => { Object.assign(world.objects[0]!, { size: [-1, 1, 1] }) })
    expect(model.scene.ir).toBe(null)
    scene.sync(false)
    expect(scene.bodies.list.map(b => b.id)).toEqual(list)
    expect(scene.ir).not.toBe(null)
  })

  it('is empty when another world does not compile, not the world before', () => {
    const file = fixture()
    file.worlds.other = { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } } }
    const { model, scene } = setUp(file)
    model.doc.edit('Break it', ({ world }) => { Object.assign(world.objects[0]!, { size: [-1, 1, 1] }) })
    model.doc.enter('other')
    scene.forget()
    scene.sync(false)
    expect([scene.ir, scene.manifest, scene.bounds]).toEqual([null, null, null])
    expect([scene.bodies.list, scene.zones, scene.spawns, scene.lights, scene.layout.parts.size])
      .toEqual([[], [], [], [], 0])
    // And whole again as soon as there is something to show
    model.doc.enter('maze')
    model.doc.undo()
    scene.forget()
    scene.sync(false)
    expect(scene.bodies.byId.has('leftWall')).toBe(true)
    expect(scene.layout.parts.get('leftWall')!.kind).toBe('wall')
  })
})

describe('what can be picked', () => {
  it('is what is drawn, not hidden and not locked', () => {
    const { model, scene, figures } = setUp()
    const drawn = createDrawnList()
    const refs = (locked: boolean, shown = overlays) => {
      const { objects, zones, spawns, lights } = targetsOf(scene, drawn.list, figures(), shown, locked)
      return sorted([...objects, ...zones, ...spawns, ...lights].map(t => t.ref))
    }
    const update = () => {
      scene.sync(false)
      drawn.update(
        scene.bodies, new Set(scene.bodies.list.filter(b => scene.isHidden(`object:${b.id}`)).map(b => b.id)),
        new Map(),
      )
    }
    update()
    const all = refs(false, { ...overlays, lights: true })
    expect(all).toContain('light:1')
    expect(all).toContain('zone:goalRight')
    expect(all).toContain('object:pillar')
    expect(refs(false, { ...overlays, zones: false }).filter(ref => ref.startsWith('zone:'))).toEqual([])
    model.setHidden(['object:ball', 'spawn:start'], true)
    model.setLocked(['object:cues', 'zone:goalLeft'], true)
    update()
    const open = refs(false)
    for (const gone of ['object:ball', 'spawn:start', 'object:panel', 'zone:goalLeft']) {
      expect(open).not.toContain(gone)
    }
    // The camera holds on to locked things too
    const forCamera = refs(true)
    expect(forCamera).toContain('object:panel')
    expect(forCamera).not.toContain('object:ball')
  })
})

describe('the names on the plate', () => {
  const written = (
    selection: Ref[], hover: Ref | null = null, change?: (parts: ReturnType<typeof setUp>) => void,
  ) => {
    const parts = setUp()
    change?.(parts)
    const { model, scene, figures } = parts
    model.doc.select(selection)
    scene.sync(false)
    const marks = marksOf(model.problems, 'maze')
    return namesOf({
      scene, figures: figures(), selection, hover, marks, shown: { zones: true, spawns: true, lights: true },
    })
  }

  it('are those of zones and spawns, and of what is selected or pointed at', () => {
    expect(sorted(written([]).map(n => n.key)))
      .toEqual(['spawn:second', 'spawn:start', 'zone:goalLeft', 'zone:goalRight'])
    const items = written(['object:ball', 'zone:goalLeft'], 'object:pillar')
    const rankOf = (key: Ref) => items.find(n => n.key === key)!.rank
    expect(rankOf('object:ball')).toBe(rankOf('zone:goalLeft'))
    expect(rankOf('object:ball')).toBeLessThan(rankOf('object:pillar'))
    expect(rankOf('object:pillar')).toBeLessThan(rankOf('spawn:start'))
    expect(rankOf('spawn:start')).toBeLessThan(rankOf('zone:goalRight'))
    expect(items.find(n => n.key === 'zone:goalLeft')!.tone).toBe('picked')
    // Only a thing itself has a name on the plate, not every member of a group
    expect(written(['object:arm']).some(n => n.key.startsWith('object:'))).toBe(false)
  })

  it('come with the number of a remark, before those of spawns', () => {
    const items = written([], null, ({ model, clock }) => {
      model.doc.edit('Off the floor', d => move(d, ['spawn:second'], [500, 0, 0]))
      clock.pass(ANALYSIS_DELAY_MS)
    })
    const [second, start] = ['spawn:second', 'spawn:start'].map(key => items.find(n => n.key === key)!)
    expect(second!.mark).toMatchObject({ severity: 'error' })
    expect(second!.mark!.number).toBeGreaterThan(0)
    expect(second!.rank).toBeLessThan(start!.rank)
  })

  it('leave out hidden things, and shapes when there are too many selected', () => {
    const items = written([], null, ({ model }) => model.setHidden(['zone:goalLeft'], true))
    expect(items.some(n => n.key === 'zone:goalLeft')).toBe(false)
    const shapes: Ref[] = [
      'object:floor', 'object:leftWall', 'object:rightWall', 'object:armFloor', 'object:armWall',
      'object:pillar', 'object:ball',
    ]
    expect(written(shapes).filter(n => n.kind === 'object')).toEqual([])
    expect(written(shapes.slice(0, 3)).filter(n => n.kind === 'object')).toHaveLength(3)
  })
})

describe('the lengths of the selection', () => {
  const measured = (...refs: Ref[]) => {
    const { model, scene } = setUp()
    model.doc.select(refs)
    scene.sync(false)
    return { it: measuredOf(model, scene.layout), frame: frameOf(model) }
  }

  it('are those of one thing, or of the space several take', () => {
    const wall = measured('object:leftWall')
    expect(wall.frame).toBe(null)
    expect(wall.it).toMatchObject({ key: 'object:leftWall', kind: 'wall', box: { size: [100, 10, 1] } })
    expect(measured('zone:goalRight').it).toMatchObject({ kind: 'zone', box: { size: [10, 10, 12] } })
    expect(measured('object:panel').it).toMatchObject({ kind: 'panel' })
    expect(measured('spawn:second').it).toEqual({ key: 'spawn:second', kind: 'heading', degrees: 90 })
    const several = measured('object:floor', 'zone:goalLeft')
    expect(several.frame).toEqual({ min: [-20, -1, -96], max: [20, 10, 50] })
    expect(several.it).toMatchObject({ key: 'frame', box: { size: [40, 11, 146] } })
    expect(measured('object:arm').it).toMatchObject({ key: 'frame', kind: 'frame' })
    for (const ref of ['material:cue', 'light:0', 'light:1'] as Ref[]) expect(measured(ref).it, ref).toBe(null)
  })
})

describe('where the camera goes', () => {
  const placesOf = (rig: Rig, points: Vec3[]) => {
    const places = points.map(p => rig.project(p)!)
    const [xs, ys] = [places.map(p => p.x), places.map(p => p.y)]
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  }
  const inTheFreePart = ({ x0, x1, y0, y1 }: ReturnType<typeof placesOf>) => {
    expect(x0).toBeGreaterThan(MARGINS.left - 0.01)
    expect(x1).toBeLessThan(1600 - MARGINS.right + 0.01)
    expect(y0).toBeGreaterThan(MARGINS.top - 0.01)
    expect(y1).toBeLessThan(1000 - MARGINS.bottom + 0.01)
  }
  function direct(file = fixture()) {
    const parts = setUp(file), rig = camera(), travel = createTravel(rig, () => false)
    let arrived = 0
    const views = createViews(rig, travel, parts.scene, () => { arrived++ })
    const finish = () => {
      travel.step(0)
      travel.step(1000)
    }
    const everything = parts.scene.bodies.list.flatMap(outlinePoints)
    return { ...parts, rig, travel, views, finish, everything, arrivals: () => arrived }
  }

  it('shows everything from the front right and above at first', () => {
    const { rig, views, everything, arrivals } = direct()
    rig.remember('perspective', { yaw: 2, pitch: 1 })
    views.first('perspective')
    expect(rig.pose).toMatchObject(FIRST.perspective)
    expect([rig.framed, arrivals()]).toEqual([true, 1])
    inTheFreePart(placesOf(rig, everything))
  })

  it('shows some things as large as fits, in 260 ms', () => {
    const { rig, travel, views, finish, arrivals, scene } = direct()
    views.frame(['zone:goalLeft'], true)
    expect([travel.under, arrivals()]).toEqual([true, 0])
    travel.step(0)
    travel.step(100)
    expect(arrivals()).toBe(0)
    finish()
    expect([travel.under, arrivals(), rig.framed]).toEqual([false, 1, false])
    const box = placesOf(rig, outlinePoints(scene.zones.find(z => z.id === 'goalLeft')!))
    inTheFreePart(box)
    expect(Math.min(
      box.x0 - MARGINS.left + (1600 - MARGINS.right - box.x1),
      box.y0 - MARGINS.top + (1000 - MARGINS.bottom - box.y1),
    )).toBeLessThan(1)
  })

  it('keeps showing everything in another view, or else the same place', () => {
    const { rig, views, finish, everything, scene } = direct()
    views.first('perspective')
    for (const view of ['top', 'front', 'back', 'left', 'right', 'perspective'] as const) {
      views.change(view, [0, 0, 0])
      finish()
      expect([rig.view, rig.framed]).toEqual([view, true])
      inTheFreePart(placesOf(rig, everything))
    }
    views.frame(['object:ball'], false)
    const { x, y } = rig.project([0, 3, -50])!
    const { position, axes: { forward } } = rig, t = -position[1] / forward[1]
    views.change('top', position.map((v, i) => v + forward[i]! * t) as Vec3)
    finish()
    // The ball is where it was, not where the floor behind it was
    const now = rig.project([0, 3, -50])!
    expect(Math.hypot(now.x - x, now.y - y)).toBeLessThan(40)
    expect(scene.isHidden('object:ball')).toBe(false)
  })

  it('looks from any side at the same place, as large as it was, and at everything if everything was there', () => {
    const { rig, views, finish, everything } = direct()
    views.first('perspective')
    const middleOfAll = [0, 1, 2].map((i) => {
      const all = everything.map(p => p[i]!)
      return expect.closeTo((Math.min(...all) + Math.max(...all)) / 2, 0)
    })
    const iso = { yaw: Math.PI / 4, pitch: Math.atan(Math.SQRT1_2) }
    views.look(iso, [0, 0, 0])
    finish()
    expect([rig.view, rig.framed, rig.lookOf('perspective')]).toEqual(['perspective', true, iso])
    expect(rig.pose).toMatchObject(iso)
    inTheFreePart(placesOf(rig, everything))
    // Smaller than it could be: it stays so
    rig.zoom([0, 0, -50], 2.2)
    const middle = rig.lookedAt([0, 0, -50]), size = rig.pixelSize(middle)
    expect([rig.framed, views.pivot(middle)]).toEqual([false, middleOfAll])
    views.look({ yaw: -2, pitch: 0.3 }, middle)
    finish()
    const { x, y } = rig.project(middle)!
    expect([x, y, rig.pixelSize(middle) / size]).toEqual([800, 500, 1].map(v => expect.closeTo(v, 3)))
    expect([rig.framed, views.pivot(middle)]).toEqual([false, middleOfAll])
    // So large that from another side it would not fit: then all of it is shown
    views.first('front')
    rig.zoom([0, 0, 0], 1.01)
    expect([rig.framed, views.pivot(middle)]).toEqual([false, middleOfAll])
    views.change('top', [0, 0, 0])
    finish()
    expect([rig.view, rig.framed]).toEqual(['top', true])
    inTheFreePart(placesOf(rig, everything))
    // A part of it: the part, and nothing is fitted
    views.frame(['object:ball'], false)
    expect(views.pivot([0, 3, -50])).toEqual(rig.lookedAt([0, 3, -50]))
    const part = rig.pixelSize([0, 3, -50])
    views.look(iso, rig.lookedAt([0, 3, -50]))
    finish()
    expect([rig.framed, rig.pixelSize([0, 3, -50]) / part]).toEqual([false, expect.closeTo(1, 1)])
  })

  it('shows from every side what one has moved to in a flat view, which does not say how far back it is', () => {
    const { rig, views, finish } = direct(), panel: Vec3 = [10, 5, -90]
    for (const view of ['front', 'back', 'left', 'right', 'top'] as const) {
      views.first(view)
      // With the wheel over it, then into the middle by hand
      for (let i = 0; i < 12; i++) rig.zoom(panel, 0.86)
      const { x, y } = rig.project(panel)!
      rig.pan(panel)(800 - x, 500 - y)
      const depth = rig.pose.point.findIndex((v, i) => Math.abs(v - panel[i]!) > 5)
      expect(depth, view).toBe({ front: 2, back: 2, left: 0, right: 0, top: -1 }[view])
      const size = rig.pixelSize(panel)
      views.look({ yaw: 0.8, pitch: 0.6 }, panel)
      finish()
      const at = rig.project(panel)!
      expect([at.x, at.y, rig.pixelSize(panel) / size], view).toEqual([800, 500, 1].map(v => expect.closeTo(v, 3)))
    }
    // Only then: one that was brought to a place shows that very place, whatever stands before it
    views.first('top')
    views.frame(['object:ball'], false)
    for (const view of ['front', 'left', 'top'] as const) {
      views.change(view, [30, 40, 50])
      finish()
      expect(rig.lookedAt([0, 0, 0]), view).toEqual([0, 3, -50].map(v => expect.closeTo(v, 0)))
    }
  })

  it('does not lose what is selected, and leaves the view alone if it is not lost', () => {
    const { model, scene, rig, views, finish } = direct()
    const wall = () => placesOf(rig, outlinePoints(scene.bodies.byId.get('leftWall')!))
    const select = (...refs: Ref[]) => {
      model.doc.select(refs)
      scene.sync(false)
    }
    select('object:leftWall')
    // 1 m long, seen from its end it fills the plate; from the side it would be far wider than that
    views.frame(['object:leftWall'], false)
    views.look({ yaw: 0, pitch: 0.2 }, [-5.5, 5, 0])
    finish()
    const near = rig.lookedAt([-5.5, 5, 0]), size = 1 / rig.pixelSize(near)
    views.change('left', near)
    finish()
    inTheFreePart(wall())
    expect(rig.pose.scale).toBeLessThan(size)
    // Where there is room it is as large as it was, and only comes into the view
    views.frame(['object:leftWall'], false)
    for (let i = 0; i < 9; i++) rig.zoom([-5.5, 5, -50], 1.2)
    const small = rig.pose.scale
    rig.pan([-5.5, 5, -50])(600, -300)
    expect(wall().x1).toBeLessThan(1600)
    views.look({ yaw: 0.9, pitch: 0.7 }, [-5.5, 5, 60])
    finish()
    inTheFreePart(wall())
    expect(1 / rig.pixelSize(rig.lookedAt([-5.5, 5, -50])) / small).toBeCloseTo(1, 1)
    // Nothing selected, or not in the view: the place in the middle counts
    for (const refs of [[], ['object:armFloor']] as Ref[][]) {
      views.frame(['object:ball'], false)
      select(...refs)
      const look = { yaw: 0.8, pitch: 0.6 }, scale = 1 / rig.pixelSize([0, 3, -50])
      const { position } = rig.standing({ ...look, point: rig.lookedAt([0, 3, -50]), scale, lens: 1 })
      views.look(look, [0, 3, -50])
      finish()
      expect([...rig.position], `${refs}`).toEqual(position.map(v => expect.closeTo(v, 0)))
    }
  })

  it('goes by where it is heading when another side is pressed half-way there', () => {
    const { rig, travel, views, finish, everything } = direct()
    views.first('perspective')
    rig.zoom([0, 0, -50], 1.05)
    expect(rig.framed).toBe(false)
    // All of it is in the view, and is to be so at the end, although it is not on the way
    views.look({ yaw: 1.5, pitch: 0.02 }, [0, 0, -50])
    travel.step(0)
    travel.step(150)
    rig.place({ point: [0, 5, -80], scale: 40 })
    views.change('top', [0, 0, -50])
    finish()
    inTheFreePart(placesOf(rig, everything))
    // A place one had looked at stays that place, through several presses in a row
    views.frame(['object:ball'], false)
    const point = rig.lookedAt([0, 3, -50]), scale = 1 / rig.pixelSize(point)
    views.change('front', point)
    travel.step(3000)
    travel.step(3090)
    views.change('right', [500, 0, 500])
    travel.step(3100)
    travel.step(3190)
    views.change('top', [-500, 0, 0])
    finish()
    expect([rig.view, rig.pose.scale, ...rig.pose.point])
      .toEqual(['top', ...[scale, ...point].map(v => expect.closeTo(v, 6))])
  })

  it('turns in the hand about everything, or what is selected, or what one looks at, if that is in the view', () => {
    const { model, scene, rig, views } = direct()
    views.first('perspective')
    const all = views.pivot([0, 0, 0])
    expect(all).toEqual([0, 6.5, -25].map(v => expect.closeTo(v, 0)))
    model.doc.select(['object:ball'])
    scene.sync(false)
    expect(views.pivot([0, 0, 0])).toEqual(all)
    views.frame(['object:ball'], false)
    expect(views.pivot([0, 0, -50])).toEqual([0, 3, -50])
    views.frame(['zone:goalLeft'], false)
    expect(views.pivot([-10, 5, -90])).toEqual(rig.lookedAt([-10, 5, -90]))
  })

  it('knows what is nearest to the middle where that shows only paper', () => {
    const { model, scene, rig, views } = direct()
    views.first('front')
    rig.place({ point: [-12, 40, 0], scale: 20 })
    // The upper ends of the walls and zones are all as near, but for the pillar; of these one sees the first
    expect(views.nearest()![1]).toBeGreaterThan(3)
    rig.place({ point: [-60, 5, 0], scale: 20 })
    expect(views.nearest()).toEqual([0, -0.5, 0])
    model.setHidden(['object:floor'], true)
    scene.sync(false)
    expect(views.nearest()).toEqual([-10, 5, -90])
    rig.place({ point: [0, 3, 0], scale: 20 })
    expect(views.nearest()).not.toBeNull()
  })

  it('frames the view it is on its way to, not the camera half-way, and keeps the perspective it left', () => {
    const { rig, travel, views, finish, everything } = direct()
    views.first('perspective')
    views.change('top', [0, 0, 0])
    travel.step(0)
    travel.step(60)
    expect([rig.view, travel.turning, travel.goal.view]).toEqual(['perspective', true, 'top'])
    views.frame(['zone:goalLeft'], true)
    travel.step(80)
    views.frame(undefined, true)
    finish()
    expect([rig.view, rig.framed, rig.lookOf('top')]).toEqual(['top', true, { yaw: 0, pitch: Math.PI / 2 }])
    inTheFreePart(placesOf(rig, everything))
    expect(rig.lookOf('perspective')).toEqual(FIRST.perspective)
    // In perspective the side one has pressed for is kept as well
    views.look({ yaw: 2, pitch: 0.5 }, [0, 0, -50])
    travel.step(2000)
    travel.step(2050)
    views.frame(undefined, true)
    travel.step(2060)
    travel.step(4000)
    expect(rig.lookOf('perspective')).toEqual({ yaw: 2, pitch: 0.5 })
    // And with the wheel, which does not wait for the end
    views.look({ yaw: -1, pitch: 1 }, [0, 0, -50])
    travel.step(5000)
    travel.step(5050)
    travel.zoom([0, 0, -50], 0.8, false)
    expect([travel.under, rig.lookOf('perspective')]).toEqual([false, { yaw: -1, pitch: 1 }])
  })

  it('looks the way one left it, also when one is called back half-way to another view', () => {
    const { rig, travel, views, finish } = direct(), { yaw, pitch } = FIRST.perspective
    views.first('perspective')
    views.change('front', [0, 0, 0])
    travel.step(0)
    travel.step(100)
    views.change('perspective', [0, 0, 0])
    finish()
    expect(rig.pose).toMatchObject({ yaw: expect.closeTo(yaw), pitch: expect.closeTo(pitch) })
    // And so does the plan: a quarter turn counts, even if something else is pressed before it is done
    views.turnPlan(1, [0, 0, 0])
    travel.step(0)
    travel.step(100)
    views.change('front', [0, 0, 0])
    finish()
    views.change('top', [0, 0, 0])
    finish()
    expect(rig.pose.yaw).toBeCloseTo(Math.PI / 2)
  })

  it('comes home from anywhere, and looks level along the floor without going under it', () => {
    const { rig, views, finish, arrivals } = direct()
    views.first('perspective')
    const first = rig.save()
    views.frame(['zone:goalLeft'], false)
    views.look({ yaw: 3, pitch: 0 }, [0, 0, -50])
    finish()
    expect(rig.lookOf('perspective').pitch).toBe(0)
    expect(rig.position[1]).toBeGreaterThan(0)
    views.change('back', [0, 0, 0])
    finish()
    const before = arrivals()
    views.home()
    finish()
    expect([rig.view, rig.framed, arrivals()]).toEqual(['perspective', true, before + 1])
    expect(rig.save().position).toEqual(first.position.map(v => expect.closeTo(v, 6)))
  })

  it('turns the plan by quarters, with everything in it, and goes back to it as it lay', () => {
    const { rig, views, finish, everything } = direct()
    views.first('top')
    const upright = rig.pose.scale
    views.turnPlan(1, [0, 0, 0])
    finish()
    expect([rig.view, rig.framed, rig.lookOf('top').yaw]).toEqual(['top', true, expect.closeTo(Math.PI / 2)])
    inTheFreePart(placesOf(rig, everything))
    // The maze is long: it is larger when it lies across the plate
    expect(rig.pose.scale).toBeGreaterThan(1.3 * upright)
    views.change('front', [0, 0, 0])
    finish()
    views.change('top', [0, 0, 0])
    finish()
    expect(rig.lookOf('top').yaw).toBeCloseTo(Math.PI / 2)
    // Two presses in a hurry are two quarters
    views.turnPlan(1, [0, 0, 0])
    views.turnPlan(1, [0, 0, 0])
    finish()
    expect(rig.lookOf('top').yaw).toBeCloseTo(1.5 * Math.PI)
    views.first('top')
    expect(rig.lookOf('top').yaw).toBe(0)
  })

  it('keeps clear of the view cube and of the legend with what it frames, and gives up as little as it can', () => {
    const cube = { x0: 1486, y0: 42, x1: 1594, y1: 150 }, legend = legendOn(1600, 1000)
    const clear = (width: number, height: number, view: 'top' | 'perspective', covered = [cube]) => {
      const file = fixture()
      file.worlds.maze!.objects = [{ type: 'box', id: 'floor', size: [width, 1, height], position: [0, -0.5, 0] }]
      file.worlds.maze!.zones = {}
      file.worlds.maze!.spawns = { start: { position: [0, 0, 0] } }
      const parts = setUp(file), rig = camera(), travel = createTravel(rig, () => false)
      const [free, bound] = [[], covered].map(rects => createViews(rig, travel, parts.scene, () => {}, () => rects))
      const outline = () => outlinePoints(parts.scene.bodies.list[0]!).map((p) => { const { x, y } = rig.project(p)!; return [x, y] as const })
      const covers = () => outline().some(([x, y]) => covered.some(({ x0, y0, y1 }) => x > x0 && y > y0 && y < y1))
      free!.first(view)
      const [before, size] = [covers(), 1 / rig.pixelSize([0, 0, 0])]
      bound!.first(view)
      expect([rig.framed, covers()]).toEqual([true, false])
      return { before, share: 1 / rig.pixelSize([0, 0, 0]) / size }
    }
    // It lies where the cube is: 10 % smaller at most. It does not: nothing changes
    const [wide, long] = [clear(320, 170, 'top'), clear(60, 300, 'top')]
    expect(wide.before).toBe(true)
    expect(wide.share).toBeGreaterThan(0.89)
    expect(wide.share).toBeLessThan(1)
    expect(long).toEqual({ before: false, share: 1 })
    expect(clear(100, 100, 'perspective')).toEqual({ before: false, share: 1 })
    // As high as the plate it goes beside the legend, and stays as large; a wide one gives way to both
    expect(clear(300, 200, 'top', [cube, legend])).toEqual({ before: true, share: expect.closeTo(1) })
    const both = clear(320, 170, 'top', [cube, legend])
    expect(both.before).toBe(true)
    expect(both.share).toBeGreaterThan(0.93)
  })

  it('leaves the lawn around a small maze out of the first look, but not the floor of an arena', () => {
    const widthOf = (lawn: number) => {
      const file = fixture()
      file.worlds.maze!.objects.unshift({
        type: 'box', id: 'lawn', size: [lawn, 1, lawn], position: [0, -1.5, 0], collider: 'none',
      })
      const { rig, views } = direct(file)
      views.first('top')
      return 1600 / rig.pose.scale
    }
    // The maze is 150 long
    expect(widthOf(800)).toBeLessThan(300)
    expect(widthOf(180)).toBeGreaterThan(300)
    const file = fixture()
    file.worlds.maze!.objects = [{ type: 'box', id: 'floor', size: [900, 1, 900], position: [0, -0.5, 0] }]
    file.worlds.maze!.zones = {}
    const { rig, views } = direct(file)
    views.first('top')
    expect(1600 / rig.pose.scale).toBeGreaterThan(900)
  })

  it('does not come so close to next to nothing that one sees nothing around it', () => {
    const file = fixture()
    file.worlds.maze!.objects = [{ type: 'box', id: 'grain', size: [0.1, 0.1, 0.1], position: [0, 0.05, 0] }]
    file.worlds.maze!.zones = {}
    file.worlds.maze!.spawns = { start: { position: [0, 0, 0] } }
    const { rig, views } = direct(file)
    views.first('top')
    expect(1600 / rig.pose.scale).toBeGreaterThan(50)
    views.frame(['object:grain'], false)
    expect(1600 / rig.pose.scale).toBeLessThan(1)
  })
})

describe('the way of the camera', () => {
  const setOut = (still = () => false) => {
    const rig = camera(), travel = createTravel(rig, still)
    const target: Middle = { point: [10, 80, 20], scale: 20 }
    return { rig, travel, target }
  }

  it('ends where it is when the hand takes over, but a change of the view is finished', () => {
    const { rig, travel, target } = setOut()
    let done = 0
    travel.to(target, true, () => { done++ })
    travel.step(0)
    travel.step(60)
    const there = [...rig.position]
    travel.stop()
    expect([travel.under, done, [...rig.position]]).toEqual([false, 0, there])
    expect(rig.pose.scale).not.toBeCloseTo(target.scale)
    travel.turnTo('top', { ...FIRST.top, point: [5, 0, 5], scale: 10 }, true, () => { done++ })
    expect(travel.goal).toMatchObject({ view: 'top', pose: { point: [5, 0, 5], scale: 10 } })
    travel.step(0)
    expect(rig.view).toBe('perspective')
    travel.stop()
    expect([rig.view, done, travel.turning]).toEqual(['top', 1, false])
    expect(rig.pose).toMatchObject({ point: [5, 0, 5], scale: 10 })
  })

  const corners = [-60, 60].flatMap(x => [0, 20].flatMap(y => [-120, 20].map((z): Vec3 => [x, y, z])))
  const seen = (rig: Rig) => corners.map(p => rig.project(p)!).flatMap(({ x, y }) => [x, y])
  /** How far the corners of the scene are from where they were, CSS pixels. */
  const jump = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))

  it('comes to a flat view and leaves it without a jump, and with the lens it has at rest', () => {
    const { rig, travel } = setOut(), rest = seen(rig)
    for (const view of ['front', 'top', 'left', 'perspective'] as const) {
      const before = seen(rig)
      travel.turnTo(view, { ...rig.lookOf(view), point: [0, 5, -50], scale: 6 }, true, () => {})
      travel.step(0)
      expect(jump(seen(rig), before), `leaving for ${view}`).toBeLessThan(6)
      let last = seen(rig), widest = 0
      for (let t = 10; travel.under; t += 10) {
        travel.step(t)
        const now = seen(rig)
        if (!travel.under) expect(jump(now, last), `arriving in ${view}`).toBeLessThan(6)
        widest = Math.max(widest, jump(now, last))
        last = now
      }
      expect(widest).toBeLessThan(110)
    }
    expect(rig.pose.lens).toBe(1)
    // The same place and size as at first, so the same picture
    const goal = { point: [0, 0, 0] as Vec3, scale: 1 / setOut().rig.pixelSize([0, 0, 0]) }
    travel.turnTo('perspective', { ...rig.lookOf('perspective'), ...goal }, false, () => {})
    expect(jump(seen(rig), rest)).toBeLessThan(1e-6)
  })

  it('is left half-way with the lens it has at rest and all as large as it was, or forgotten', () => {
    const { rig, travel } = setOut()
    const middle: Middle = { point: [0, 5, -50], scale: 6 }
    rig.setView('front', middle)
    let done = 0
    travel.turnTo('perspective', { yaw: 0.8, pitch: 0.6, ...middle }, true, () => { done++ })
    travel.step(0)
    travel.step(60)
    const { yaw, pitch, lens } = rig.pose
    expect(lens).toBeLessThan(0.5)
    travel.stop()
    expect([rig.pose.yaw, rig.pose.pitch, rig.pose.lens, rig.framed, done]).toEqual([yaw, pitch, 1, false, 0])
    expect(rig.lookOf('perspective')).toEqual({ yaw, pitch })
    const { x, y } = rig.project([0, 5, -50])!
    expect([x, y, rig.pixelSize([0, 5, -50])]).toEqual([800, 500, 1 / 6].map(v => expect.closeTo(v, 6)))
    travel.turnTo('top', { ...FIRST.top, point: [0, 0, 0], scale: 6 }, true, () => { done++ })
    travel.drop()
    expect([travel.under, rig.view, done]).toEqual([false, 'perspective', 0])
  })

  it('is done at once when somebody wants to know where it leads', () => {
    const { rig, travel, target } = setOut(), size = rig.pixelSize([0, 0, 0])
    let done = 0
    travel.to(target, true, () => { done++ })
    travel.step(0)
    travel.step(60)
    travel.finish()
    expect([travel.under, done]).toEqual([false, 1])
    expect(rig.pose).toMatchObject(target)
    travel.turnTo('perspective', { yaw: 1, pitch: 0.5, point: [0, 0, 0], scale: 1 / size }, true, () => { done++ })
    travel.finish()
    travel.zoom([0, 0, 0], 0.5, true)
    travel.finish()
    travel.finish()
    expect([travel.under, done, rig.pose.yaw, rig.pixelSize([0, 0, 0]) / size]).toEqual([false, 2, 1, expect.closeTo(0.5, 6)])
  })

  it('glides after a notch of the wheel, by as much as the notch says', () => {
    const { rig, travel } = setOut()
    const size = rig.pixelSize([0, 0, 0])
    travel.zoom([0, 0, 0], 0.8, true)
    travel.zoom([0, 0, 0], 0.8, true)
    expect(rig.pixelSize([0, 0, 0])).toBeCloseTo(size)
    for (let t = 0; travel.under; t += 16) travel.step(t)
    expect(rig.pixelSize([0, 0, 0]) / size).toBeCloseTo(0.64, 5)
    travel.zoom([0, 0, 0], 0.5, false)
    expect([travel.under, rig.pixelSize([0, 0, 0]) / size]).toEqual([false, expect.closeTo(0.32, 5)])
  })

  it('takes no time where the camera should not move by itself', () => {
    const { rig, travel, target } = setOut(() => true)
    travel.to(target, true, () => {})
    expect(travel.under).toBe(false)
    expect(rig.pose).toMatchObject(target)
  })
})
