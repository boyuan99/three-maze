// What an edit costs in a large experiment (src/designer/core/document.ts, src/designer/app): a drag makes
// one with every move of the mouse, on the thread that draws the interface. The document's share must not
// grow with what the edit leaves alone, and a session of eight hours must not fill the memory.
//
// The limits are here to notice work that grows out of proportion and must pass on a busy machine; the
// best of several runs counts. Measured 2026-12-24 on the development machine for ten worlds of a
// thousand objects: 0.7 ms for the document, 25 to 40 ms with compiling. A document that copied the
// whole file and compared its text took 21 ms.
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { createModel } from '../../../../src/designer/app/model.ts'
import { move } from '../../../../src/designer/core/commands.ts'
import { createDocument } from '../../../../src/designer/core/document.ts'
import { findNode } from '../../../../src/designer/core/tree.ts'
import type { ExperimentFile, SceneNode, World } from '../../../../src/experiment/types.ts'
import { fixture } from '../core/fixture.ts'
import { memoryFiles } from './fakes.ts'

const WORLDS = 10, OBJECTS = 1000

function large(): ExperimentFile {
  const objects = Array.from({ length: OBJECTS }, (_, i): SceneNode => {
    const x = (i % 32) * 12 - 192, z = Math.floor(i / 32) * 12 - 192
    return i % 2 ? { type: 'wall', id: `wall${i}`, from: [x, z], to: [x + 10, z], height: 10, material: 'grey' }
      : { type: 'box', id: `box${i}`, size: [2, 8, 2], position: [x + 5, 4, z + 5], yaw: 15, material: 'grey' }
  })
  const world = (): World => structuredClone({
    fall: 'none' as const, objects: [{ type: 'box' as const, id: 'floor', size: [400, 1, 400] as [number, number, number], position: [0, -0.5, 0] as [number, number, number] }, ...objects],
    materials: { grey: { color: '#808080' } }, spawns: { start: { position: [0, 0, 198] as [number, number, number] } },
  })
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'world0',
    worlds: Object.fromEntries(Array.from({ length: WORLDS }, (_, i) => [`world${i}`, world()])),
  }
}

/** The shortest of some runs, ms, after a few to warm up. */
function best(work: (run: number) => void, runs = 20): number {
  let least = Infinity
  for (let run = 1; run <= runs; run++) {
    const start = performance.now()
    work(run)
    if (run > 4) least = Math.min(least, performance.now() - start)
  }
  return least
}

describe('an edit among ten thousand objects', () => {
  it('costs the document no more than a small file does', () => {
    const doc = createDocument(large())
    const gesture = doc.begin('Drag')
    expect(best(run => gesture.update(d => move(d, ['object:box0'], [run, 0, 0])))).toBeLessThan(8)
    gesture.commit()
    doc.edit('Task', ({ file }) => { file.meta = { title: 'Large' } })
    expect(best(() => { expect(doc.dirty).toBe(true) })).toBeLessThan(2)
  })

  it('is drawn anew with every move of the mouse', () => {
    const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file: large(), after: () => () => {} })
    const gesture = model.doc.begin('Drag')
    expect(best(run => gesture.update(d => move(d, ['object:box0'], [run, 0, 0])), 12)).toBeLessThan(150)
    gesture.cancel()
  })
})

// The history holds hundreds of old versions of a world, each of which shares almost everything with the
// next. What is worked out about a version (compiled, checked, where its things are) shares nothing, so it
// must not stay for as long as an undo can reach the version, as it would in a WeakMap by the world. For a
// maze of a thousand objects compiled forms that stayed took 1.4 MB for every step, what the checks had
// found 0.4 and an index of the objects 0.13; the history itself takes 0.01.
it('what is worked out about old versions goes with them', async () => {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const later = () => new Promise(resolve => setTimeout(resolve, 0))
  let waiting: Array<() => void> = []
  const model = createModel({
    files: memoryFiles(), rapierVersion: '0.14.0', file: fixture(),
    after(_ms, work) {
      waiting.push(work)
      return () => { waiting = waiting.filter(other => other !== work) }
    },
  })
  model.wantWalkable(true)
  const STEPS = 40, old: Record<string, Array<WeakRef<object>>> = { compiled: [], found: [], places: [], floors: [] }
  for (let i = 0; i < STEPS; i++) {
    model.doc.edit(`Move ${i}`, d => move(d, ['object:ball'], [0.1, 0, 0]))
    for (const work of waiting.splice(0)) work()
    old.compiled!.push(new WeakRef(model.scene.ir!.world))
    old.found!.push(new WeakRef(model.problems.find(({ fix }) => fix)!.fix!))
    old.places!.push(new WeakRef(findNode(model.doc.world, 'ball')!))
    old.floors!.push(new WeakRef(model.walkable!))
    await later()
  }
  collect()
  const alive = Object.fromEntries(Object.entries(old).map(([name, refs]) => [name, refs.filter(ref => ref.deref()).length]))
  expect(alive).toEqual({ compiled: expect.toSatisfy((n: number) => n <= 2), found: expect.toSatisfy((n: number) => n <= 2),
    places: expect.toSatisfy((n: number) => n <= 17), floors: expect.toSatisfy((n: number) => n <= 2) })
  for (let i = 0; i < STEPS; i++) model.doc.undo()
  expect(model.doc.undoLabel).toBe(null) // they were all there still
  model.dispose()
})
