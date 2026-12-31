// Changing what surfaces wear (src/designer/ui/look/surfaces.ts): materials, their textures and the
// things that wear them stay together, and no texture is left behind.
import { describe, expect, it } from 'vitest'
import { createDocument } from '../../../../../src/designer/core/document.ts'
import type { ExperimentFile, World } from '../../../../../src/experiment/types.ts'
import { validateExperiment } from '../../../../../src/experiment/index.ts'
import {
  addSkin, alsoOn, coloursOf, countWearers, duplicateIn, materialsWith, named, nameFor, periodCm, placeOf, removeUnused,
  replaceMaterial, setSkin, shapesBehind, splitOff, unusedIn, wearersOf, wornBy,
} from '../../../../../src/designer/ui/look/surfaces.ts'
import type { Skin } from '../../../../../src/designer/ui/look/surfaces.ts'
import type { Scope } from '../../../../../src/designer/core/tree.ts'
import { fixture } from '../../core/fixture.ts'

const dots: Skin = { image: 'assets/dots.png', period: [20, 20], name: 'dots' }

/** The world after one change, checked to be a valid file still. */
function after(change: (draft: Scope) => unknown, file: ExperimentFile = fixture()): World {
  const doc = createDocument(file)
  doc.edit('Change', (draft) => { change(draft) })
  expect(validateExperiment(doc.file).filter(d => d.severity === 'error')).toEqual([])
  return doc.world
}
const world = () => fixture().worlds.maze!

describe('who wears what', () => {
  it('finds the wearers with their groups, and what a selection wears', () => {
    expect(wearersOf(world(), 'cue').map(w => [w.id, w.group])).toEqual([['leftWall', null], ['panel', 'cues']])
    expect([...countWearers(world())]).toEqual([['grey', 1], ['cue', 2]])
    expect(materialsWith(world(), 'stripes')).toEqual(['cue'])
    // A group stands for what is in it, each thing once
    expect(shapesBehind(world(), ['object:arm', 'object:panel', 'zone:goalLeft']).map(n => n.id)).toEqual(['armFloor', 'armWall', 'panel', 'pillar'])
    expect(wornBy(world(), ['object:arm', 'object:leftWall'])).toEqual([{ material: null, count: 3 }, { material: 'cue', count: 2 }])
  })

  it('says who else wears it', () => {
    expect(alsoOn(world(), 'cue', ['object:leftWall'])).toBe('also on panel')
    expect(alsoOn(world(), 'cue', ['object:leftWall', 'object:cues'])).toBe('')
    const more = after(({ world: w }) => { for (const { node } of wearersOf(w, null)) node.material = 'cue' })
    expect(alsoOn(more, 'cue', ['object:leftWall'])).toBe('also on 6 others')
    expect([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(list => named(list, 'walls'))).toEqual(['', 'a', 'a and b', 'a and 2 other walls'])
  })

  it('knows how the animal meets a thing', () => {
    const [floor, wall, , arm] = world().objects
    const panel = shapesBehind(world(), ['object:panel'])[0]!
    expect([[floor!], [wall!], [panel], [wall!, floor!], [arm!], []].map(placeOf)).toEqual(['floor', 'side', 'front', 'side', 'side', 'side'])
  })
})

describe('changing what a material shows', () => {
  it('changes the texture in place when only this material wears it', () => {
    const w = after(d => setSkin(d, 'cue', dots))
    expect(w.textures).toEqual({ stripes: { image: 'assets/dots.png', period: [20, 20] } })
    expect(w.materials!.cue).toEqual({ texture: 'stripes' })
  })

  it('leaves a texture that others wear to them', () => {
    const file = fixture()
    file.worlds.maze!.materials!.other = { texture: 'stripes', shading: 'lambert' }
    const w = after(d => setSkin(d, 'cue', dots), file)
    expect(w.materials).toMatchObject({ cue: { texture: 'dots' }, other: { texture: 'stripes' } })
    expect(Object.keys(w.textures!)).toEqual(['stripes', 'dots'])
  })

  it('takes away the texture that nothing wears any more, but not one that was unused before', () => {
    const file = fixture()
    file.worlds.maze!.textures!.spare = { image: 'assets/spare.png' }
    const w = after(d => setSkin(d, 'cue', { color: '#336699' }), file)
    expect(w.materials!.cue).toEqual({ color: '#336699' })
    expect(Object.keys(w.textures!)).toEqual(['spare'])
    expect(after(d => setSkin(d, 'cue', { color: '#ffffff' })).textures).toBe(undefined)
  })

  it('turns a plain colour into a pattern without tinting it, and keeps a tint that was there', () => {
    expect(after(d => setSkin(d, 'grey', dots)).materials!.grey).toEqual({ texture: 'dots' })
    const file = fixture()
    file.worlds.maze!.materials!.cue!.color = '#ff0000'
    expect(after(d => setSkin(d, 'cue', dots), file).materials!.cue).toEqual({ texture: 'stripes', color: '#ff0000' })
  })

  it('calls a texture after its new pattern if it was called after the old one', () => {
    const named = (id: string) => {
      const file = fixture()
      file.worlds.maze!.textures = { [id]: file.worlds.maze!.textures!.stripes!, verticalGrating8cm: { image: 'assets/other.png' } }
      file.worlds.maze!.materials!.cue!.texture = id
      const w = after(d => setSkin(d, 'cue', { image: 'assets/grating-v-8cm.png', period: [8, 8], name: 'verticalGrating8cm', was: 'verticalGrating4cm' }), file)
      return [Object.keys(w.textures!)[0], w.materials!.cue!.texture]
    }
    expect(named('verticalGrating4cm')).toEqual(['verticalGrating8cm2', 'verticalGrating8cm2'])
    expect(named('verticalGrating4cm3')).toEqual(['verticalGrating8cm2', 'verticalGrating8cm2'])
    expect(named('myBars')).toEqual(['myBars', 'myBars'])
  })

  it('writes periods in the file\'s unit, and none for an image that covers a face once', () => {
    const file = { ...fixture(), units: { length: 'mm' as const } }
    const w = after(d => setSkin(d, 'cue', { image: 'assets/a.png', period: [5.6568542, 4] }), file)
    expect(w.textures!.stripes!.period).toEqual([56.56854, 40])
    expect(periodCm(w.textures!.stripes!.period, 'mm')).toEqual([5.656854, 4])
    expect(after(d => setSkin(d, 'cue', { image: 'assets/a.png', period: null })).textures!.stripes).toEqual({ image: 'assets/a.png' })
  })
})

describe('copies, changes and removals', () => {
  it('makes a new material under a free name', () => {
    const w = after(d => addSkin(d, dots, 'cue'))
    expect(w.materials!.cue2).toEqual({ texture: 'dots' })
    expect(after(d => addSkin(d, { color: '#112233' }, 'blue')).materials!.blue).toEqual({ color: '#112233' })
  })

  it('"only here" gives the selected things a copy, whose pattern is then its own', () => {
    const w = after((d) => {
      const copy = splitOff(d, 'cue', ['object:cues'])
      setSkin(d, copy, dots)
    })
    expect(Object.keys(w.materials!)).toEqual(['grey', 'cue', 'cue2'])
    expect(wearersOf(w, 'cue').map(x => x.id)).toEqual(['leftWall'])
    expect(wearersOf(w, 'cue2').map(x => x.id)).toEqual(['panel'])
    expect(w.textures![w.materials!.cue!.texture!]!.image).toBe('assets/stripes.png')
    expect(w.textures![w.materials!.cue2!.texture!]!.image).toBe('assets/dots.png')
  })

  it('takes a material away and gives its things another, or none', () => {
    const other = after(d => replaceMaterial(d, 'cue', 'grey'))
    expect(wearersOf(other, 'grey').map(x => x.id)).toEqual(['floor', 'leftWall', 'panel'])
    expect([other.textures, Object.keys(other.materials!)]).toEqual([undefined, ['grey']])
    expect(wearersOf(after(d => replaceMaterial(d, 'cue', null)), null)).toHaveLength(7)
  })

  it('removes what nothing uses, with the textures only that wore', () => {
    const file = fixture()
    Object.assign(file.worlds.maze!.materials!, { idle: { texture: 'lonely' }, blank: {} })
    Object.assign(file.worlds.maze!.textures!, { lonely: { image: 'assets/l.png' }, spare: { image: 'assets/s.png' } })
    expect(unusedIn(file.worlds.maze!)).toEqual({ materials: ['idle', 'blank'], textures: ['spare'] })
    const w = after(removeUnused, file)
    expect([Object.keys(w.materials!), Object.keys(w.textures!)]).toEqual([['grey', 'cue'], ['stripes']])
    expect(unusedIn(w)).toEqual({ materials: [], textures: [] })
  })

  it('copies stand beside their originals', () => {
    const w = after((d) => {
      duplicateIn(d, 'materials', 'grey')
      duplicateIn(d, 'textures', 'stripes')
    })
    expect(Object.keys(w.materials!)).toEqual(['grey', 'grey2', 'cue'])
    expect(w.textures!.stripes2).toEqual(w.textures!.stripes)
  })
})

describe('small things', () => {
  it('names new materials and collects colours', () => {
    expect([{ kind: 'dots', period: 20, diameter: 2 }, { kind: 'plain', color: '#ffffff' }, { kind: 'plain', color: '#000000' }, { kind: 'plain', color: '#808080' }, { kind: 'plain', color: '#cc3300' }]
      .map(spec => nameFor(spec as never))).toEqual(['dots', 'white', 'black', 'grey', 'colour'])
    const file = fixture()
    file.worlds.maze!.environment = { background: '#808080', fog: { type: 'exp2', color: '#010203', density: 1 } }
    expect(coloursOf(file.worlds.maze!)).toEqual(['#808080', '#010203'])
  })
})
