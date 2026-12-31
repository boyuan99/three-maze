// Changing a pattern while its field is dragged (src/designer/ui/look/patternEdit.ts), on a real model:
// the walls get small images on the way and the real one at the end, in one undo step; and what the
// page remembers between things: whom a material is for (aim.ts) and whose eyes count (animal.ts).
import { computed, createApp, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createModel } from '../../../../../src/designer/app/model.ts'
import type { DesignerModel } from '../../../../../src/designer/app/model.ts'
import { assetPaths } from '../../../../../src/designer/files/assets.ts'
import { patternFile, patternOfFile } from '../../../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../../../src/designer/generators/index.ts'
import { DESIGNER } from '../../../../../src/designer/ui/context.ts'
import type { DesignerUi } from '../../../../../src/designer/ui/context.ts'
import { nextAim } from '../../../../../src/designer/ui/look/aim.ts'
import { ANIMAL_KEY, readAnimal, writeAnimal } from '../../../../../src/designer/ui/look/animal.ts'
import { isChanging, lightOfLook, lookOfPattern, useLooks, usePatternEdit } from '../../../../../src/designer/ui/look/patternEdit.ts'
import type { Looks, PatternEdit } from '../../../../../src/designer/ui/look/patternEdit.ts'
import { memoryFiles } from '../../app/fakes.ts'
import { fixture } from '../../core/fixture.ts'

const bars: PatternSpec = { kind: 'grating', period: 4, orientation: 90, waveform: 'square', colors: ['#000000', '#ffffff'] }

/** A model whose texture `stripes` holds bars of 4 cm, with the editing of the material `cue`. */
async function setUp() {
  const image = patternFile(bars), experiment = fixture()
  experiment.worlds.maze!.textures!.stripes!.image = image.path
  const model: DesignerModel = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file: fixture(), after: () => () => {} })
  model.create(experiment, { images: { [image.path]: { bytes: image.bytes, type: 'image/png' } } })
  const file = shallowRef(model.doc.file), world = computed(() => file.value.worlds.maze!)
  const ui = { model, file, world } as unknown as DesignerUi
  model.subscribe(() => { file.value = model.doc.file })
  const app = createApp({})
  app.provide(DESIGNER, ui)
  const { looks, edit } = app.runWithContext((): { looks: Looks, edit: PatternEdit } => ({ looks: useLooks(), edit: usePatternEdit(() => 'cue') }))
  looks.of('cue')
  await vi.waitFor(() => expect(looks.of('cue').kind).toBe('pattern'))
  const texture = () => Object.entries(model.doc.world.textures!)
  return { model, looks, edit, texture, listeners: edit.listeners }
}

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) }) // no component around: Vue says so

describe('dragging a field of a pattern', () => {
  it('keeps the image while only its size changes, and writes the right one at the end', async () => {
    const { model, looks, listeners, texture } = await setUp()
    listeners.start()
    for (const period of [4.5, 5, 6]) listeners.move({ ...bars, period })
    expect(texture()).toEqual([['stripes', { image: 'assets/grating-v-4cm.png', period: [6, 6] }]])
    expect(looks.of('cue')).toMatchObject({ kind: 'pattern', spec: { period: 6 } })
    listeners.end()
    expect(texture()).toEqual([['stripes', { image: 'assets/grating-v-6cm.png', period: [6, 6] }]])
    expect(patternOfFile((await model.assets.bytes('assets/grating-v-6cm.png')).bytes)).toEqual({ ...bars, period: 6 })
    expect(model.doc.undoLabel).toBe('Change cue')
    model.doc.undo()
    expect([texture()[0]![1].period, model.doc.undoLabel]).toEqual([[4, 4], null])
  })

  it('draws small images on the way when the picture changes, and leaves none of them in the file', async () => {
    const { model, looks, listeners, texture } = await setUp()
    listeners.start()
    listeners.move({ ...bars, colors: ['#222222', '#dddddd'] })
    const passing = texture()[0]![1].image
    expect(isChanging(looks.of('cue'))).toBe(true)
    expect((await model.assets.bytes(passing)).bytes.length).toBeLessThan(400)
    listeners.move({ kind: 'dots', period: 20, diameter: 2 })
    listeners.end()
    expect(assetPaths(model.doc.file)).toEqual(['assets/dots-2cm-35pct-every-20cm-seed-1.png'])
    expect(looks.of('cue')).toMatchObject({ kind: 'pattern', once: false, spec: { kind: 'dots', diameter: 2 } })
    expect(isChanging(looks.of('cue'))).toBe(false)
  })

  it('puts everything back when the drag is broken off, and does nothing when nothing moved', async () => {
    const { model, listeners, texture } = await setUp()
    const before = model.doc.file
    listeners.start()
    listeners.move({ ...bars, period: 9 })
    listeners.cancel()
    listeners.start()
    listeners.end()
    expect([model.doc.file, model.doc.undoLabel, texture()[0]![1].image]).toEqual([before, null, 'assets/grating-v-4cm.png'])
  })
})

describe('a finished value', () => {
  it('is one step, and says what had to be changed', async () => {
    const { model, edit, listeners, texture } = await setUp()
    listeners.change({ kind: 'dots', period: 100, diameter: 0.5 } as PatternSpec)
    expect(edit.messages.value).toEqual(['One tile holds at most 1000 dots; the scatter repeats after 23.6 cm.'])
    expect(texture()[0]![1].period).toEqual([23.6, 23.6])
    listeners.change({ kind: 'plain', color: '#336699' })
    expect([model.doc.world.materials!.cue, model.doc.world.textures]).toEqual([{ color: '#336699' }, undefined])
    expect(edit.messages.value).toEqual([])
  })

  it('lets a tile that fills each face go on filling it', async () => {
    const { model, looks, listeners, texture } = await setUp()
    model.doc.edit('Once', ({ world }) => { delete world.textures!.stripes!.period })
    expect(looks.of('cue')).toMatchObject({ once: true })
    listeners.change({ ...bars, colors: ['#333333', '#ffffff'] })
    expect(texture()[0]![1]).toEqual({ image: 'assets/grating-v-4cm-333333-ffffff.png' })
  })

  it('gives the same look as long as nothing about it changes', async () => {
    const { model, looks } = await setUp()
    const look = looks.of('cue'), grey = looks.of('grey')
    model.doc.edit('Elsewhere', ({ world }) => { world.materials!.other = { color: '#111111' } })
    expect([looks.of('cue') === look, looks.of('grey') === grey]).toEqual([true, true])
  })
})

describe('the light of a look', () => {
  it('is that of the colour, the pattern or the image, under the colour that multiplies it', () => {
    expect(lightOfLook(lookOfPattern({ kind: 'plain', color: '#ffffff' }))).toEqual({ mean: 1, contrast: 0 })
    const bars = lookOfPattern({ kind: 'grating', period: 4, colors: ['#000000', '#ffffff'] })
    expect(lightOfLook(bars)!.mean).toBeCloseTo(0.5, 2)
    expect(lightOfLook(bars, '#bcbcbc')!.mean).toBeCloseTo(0.25, 2)
    expect(lightOfLook(bars, '#bcbcbc')!.contrast).toBeCloseTo(1, 6)
    const photograph = { kind: 'image', image: 'assets/a.jpg', period: null, width: 4, height: 2, light: { mean: 0.4, contrast: 0.7 } } as const
    expect(lightOfLook(photograph, '#bcbcbc')!.mean).toBeCloseTo(0.2, 2)
    expect(lightOfLook(photograph, '#bcbcbc')!.contrast).toBe(0.7)
  })

  it('is not known as long as the image is not', () => {
    expect(lightOfLook({ kind: 'reading', period: null })).toBeNull()
    expect(lightOfLook({ kind: 'missing', image: null, reason: 'there is no texture wood' })).toBeNull()
  })
})

describe('an image that is on the disk', () => {
  it('is used again under its name when the pattern comes back to it', async () => {
    const { model, listeners, texture } = await setUp()
    await model.saveAs()
    listeners.change({ ...bars, period: 5 })
    await model.save()
    listeners.change({ ...bars, period: 4 })
    expect(texture()[0]![1].image).toBe('assets/grating-v-4cm.png')
    expect([...model.assets.pending.keys()]).toEqual([])
  })
})

describe('whom a material is for', () => {
  it('is what is selected, and still that once a material is', () => {
    const walls = ['object:a', 'object:b'] as const
    expect(nextAim([], ['object:a', 'zone:z', 'object:b'])).toEqual(walls)
    expect(nextAim(walls, ['material:m'])).toBe(walls)
    expect([nextAim(walls, []), nextAim(walls, ['zone:z'])]).toEqual([[], []])
  })
})

describe('whose eyes count', () => {
  it('is remembered, and a memory that makes no sense is not', () => {
    const memory = new Map<string, string>()
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) }
    expect(readAnimal(storage)).toEqual({ species: 'mouse', place: null })
    writeAnimal({ species: 'rat', place: 'floor' }, storage)
    expect(readAnimal(storage)).toEqual({ species: 'rat', place: 'floor' })
    for (const wrong of ['{', '{"species":"cat","place":"moon"}', 'null']) {
      memory.set(ANIMAL_KEY, wrong)
      expect(readAnimal(storage)).toEqual({ species: 'mouse', place: null })
    }
    expect(() => writeAnimal({ species: 'rat', place: null }, { setItem() { throw new Error('full') } })).not.toThrow()
  })
})
