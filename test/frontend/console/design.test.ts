// An experiment file as the views and the map take it (src/console/design.ts): read from its text or its JSON, compiled
// once, and refused in words if a session could not run it.
import { describe, expect, it } from 'vitest'
import { expandTrials } from '../../../src/compiler/trials.ts'
import { compiledOf, worldOf } from '../../../src/console/design.ts'
import type { Design } from '../../../src/console/design.ts'
import { corridor, designOf, fileOf, shipped } from './designs.ts'

const refusal = (content: Design['content']): string => {
  try {
    compiledOf({ content, basePath: '' })
    return ''
  } catch (error) {
    return (error as Error).message
  }
}

describe('an experiment file', () => {
  it('is the same as text and as what that says, and is compiled once for all who show it', () => {
    const text = shipped('day-to-night'), json = { ...text, content: fileOf(text) }
    expect(compiledOf(json).ir).toEqual(compiledOf(text).ir)
    expect(compiledOf(text)).toBe(compiledOf(text))
    expect(compiledOf({ ...text })).not.toBe(compiledOf(text))
    expect(compiledOf(text).file).toEqual(json.content)
  })

  it('is seen from the world in which a session starts, or from another one', () => {
    const design = designOf({ day: corridor(), dusk: corridor() }, undefined, { initialWorld: 'dusk' })
    expect([worldOf(design).world.id, worldOf(design, 'day').world.id]).toEqual(['dusk', 'day'])
    expect(() => worldOf(design, 'night')).toThrow('no world "night"')
  })

  it('has its lengths in cm, whatever its unit', () => {
    const file = fileOf(designOf({ day: { fall: 'none', objects: [], spawns: { start: { position: [0.5, 0, -1.2] } } } }))
    expect(worldOf({ content: { ...file, units: { length: 'm' } }, basePath: '' }).world.spawns.start!.position).toEqual([50, 0, -120])
  })

  it('has the trials of the session that it is shown for, by the seed that this has drawn', () => {
    const own = shipped('y-maze-gratings'), seeds = [own, { ...own, seed: 7 }].map(design => compiledOf(design).ir.task!.trials!)
    expect(seeds.map(({ seed }) => seed)).toEqual([fileOf(own).task!.trials!.seed, 7])
    expect(seeds[1]).toEqual(expandTrials(fileOf(own).task!.trials, 7))
  })

  it('starts with the settings that were chosen for the session that is shown', () => {
    const own = shipped('linear-track'), starts = (design: Design) => compiledOf(design).ir.task!.variables.rewardMs!.initial
    expect([starts(own), starts({ ...own, settings: { rewardMs: 55 } })]).toEqual([60, 55])
  })

  it('that cannot run is not shown either, and says why', () => {
    expect(refusal('{ "format": ')).toMatch(/^the file is no JSON\. /)
    const file = fileOf(designOf({ day: corridor() })), wrong = { ...corridor(), objects: [{ type: 'box', id: 'a', size: [1, -1, 1] }] }
    expect(refusal({ ...file, initialWorld: 'night' })).toMatch(/^the experiment has an error\. .*night/)
    expect(refusal({ ...file, worlds: { day: wrong }, initialWorld: 'night' })).toMatch(/^the experiment has 2 errors\. /)
    // A key that stands twice in the text is lost in its JSON
    expect(refusal(JSON.stringify(file).replace('"fall":"none"', '"fall":"none","fall":"gravity"'))).toMatch(/^the experiment has an error\. .*fall/)
    expect(refusal(file)).toBe('')
  })
})
