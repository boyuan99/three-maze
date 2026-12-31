// What happens to the pictures of an experiment when it is saved and opened: a cue that silently becomes
// another one, or that is not there on the day, costs the experiment. Real folders, the real handlers of
// the main process and the real model (./desk.ts).
import fs, { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { imageFault } from '../../../../src/designer/files/imageFault.ts'
import { formatExperiment } from '../../../../src/experiment/index.ts'
import { createDesk, floor, nudge, pictured, png } from './desk.ts'
import type { Desk } from './desk.ts'

let desk: Desk
beforeEach(() => { desk = createDesk() })
afterEach(() => desk.clear())

/** A new experiment with one picture, saved under a name. */
async function save(name: string, image: string, red: number) {
  const model = desk.designer()
  model.create(pictured(name, image), { images: { [image]: png(red) } })
  desk.answers.push(name)
  return { model, outcome: await model.save() }
}
/** The picture that a saved experiment shows when it is opened. */
async function shows(name: string) {
  const model = desk.designer()
  model.open(await desk.files.openPath(desk.at(name)))
  const image = model.doc.world.textures!.wall!.image
  const picture = desk.read(`${name.split('/')[0]}/${image}`)
  return { image, red: [0, 1, 2, 3].find(red => picture.equals(png(red).bytes)) }
}

describe('two experiments in one folder', () => {
  it('keep their own pictures, though both call them the same', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    const { outcome } = await save('lab/second.experiment.json', 'assets/wall.png', 2)
    expect(await shows('lab/first.experiment.json')).toEqual({ image: 'assets/wall.png', red: 1 })
    expect(await shows('lab/second.experiment.json')).toEqual({ image: 'assets/wall-2.png', red: 2 })
    expect(outcome).toMatchObject({ status: 'saved', renamed: { 'assets/wall.png': 'assets/wall-2.png' } })
  })

  it('share a picture that is the same in both', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    await save('lab/second.experiment.json', 'assets/wall.png', 1)
    expect(await shows('lab/second.experiment.json')).toEqual({ image: 'assets/wall.png', red: 1 })
    expect(desk.list('lab/assets')).toEqual(['wall.png'])
  })

  it('keep their own when one of them is saved there under another name', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    const { model } = await save('elsewhere/second.experiment.json', 'assets/wall.png', 2)
    desk.answers.push('lab/copy.experiment.json')
    await model.saveAs()
    expect(await shows('lab/copy.experiment.json')).toEqual({ image: 'assets/wall-2.png', red: 2 })
    expect(await shows('lab/first.experiment.json')).toEqual({ image: 'assets/wall.png', red: 1 })
    expect(await shows('elsewhere/second.experiment.json')).toEqual({ image: 'assets/wall.png', red: 2 })
    // One dialog for each save: where it goes was asked once, however often the names had to change
    expect(desk.shown).toEqual(['save', 'save', 'save'])
  })

  it('can still be made anew from their numbers, though their pictures are called otherwise', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    const model = desk.designer(), generated = { generator: 'openField', values: { side: 40 } }
    model.create(pictured('Second', 'assets/wall.png'), { generated, images: { 'assets/wall.png': png(2) } })
    desk.answers.push('lab/second.experiment.json')
    await model.save()
    expect([model.doc.world.textures!.wall!.image, model.regenerable]).toEqual(['assets/wall-2.png', generated])
    model.open(await desk.files.openPath(desk.at('lab/second.experiment.json')))
    expect(model.regenerable).toEqual(generated)
  })

  it('take a name once: what is taken back over the save and saved again brings no third copy', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    const { model } = await save('lab/second.experiment.json', 'assets/wall.png', 2)
    expect(model.doc.undoLabel).toBe('Rename images')
    model.doc.undo()
    // Its own picture is shown, whatever the name says, and saved under the name it had
    expect((await model.assets.bytes(model.doc.world.textures!.wall!.image)).bytes).toEqual(png(2).bytes)
    expect(await model.save()).toMatchObject({ status: 'saved', renamed: { 'assets/wall.png': 'assets/wall-2.png' } })
    expect(desk.list('lab/assets')).toEqual(['wall-2.png', 'wall.png'])
    expect(await shows('lab/second.experiment.json')).toEqual({ image: 'assets/wall-2.png', red: 2 })
  })

  it('keep their own when a picture is added later', async () => {
    await save('lab/first.experiment.json', 'assets/wall.png', 1)
    const model = desk.designer()
    model.create(floor())
    desk.answers.push('lab/second.experiment.json')
    await model.save()
    const image = model.assets.add('assets/wall.png', png(2))
    model.doc.edit('Picture', ({ world }) => { Object.assign(world, pictured('', image).worlds.room) })
    await model.save()
    expect(await shows('lab/first.experiment.json')).toEqual({ image: 'assets/wall.png', red: 1 })
    expect(await shows('lab/second.experiment.json')).toEqual({ image: 'assets/wall-2.png', red: 2 })
  })
})

describe('the pictures of one experiment', () => {
  it('stay apart where their names differ only in capitals', async () => {
    const { model } = await save('lab/one.experiment.json', 'assets/wall.png', 1)
    const other = model.assets.add('assets/Wall.png', png(2))
    model.doc.edit('Second', ({ world }) => { world.textures!.other = { image: other } })
    await model.save()
    expect(other.toLowerCase()).not.toBe('assets/wall.png')
    for (const [image, red] of [['assets/wall.png', 1], [other, 2]] as const) {
      expect(desk.read(`lab/${image}`).equals(png(red).bytes), image).toBe(true)
    }
    // The same picture under the other spelling is the one that is there
    expect(model.assets.add('assets/WALL.png', png(1))).toBe('assets/wall.png')
  })

  it('are written again if the folder went away while it was open', async () => {
    const { model } = await save('lab/one.experiment.json', 'assets/wall.png', 1)
    fs.renameSync(desk.at('lab'), desk.at('moved'))
    nudge(model, 1)
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(await shows('lab/one.experiment.json')).toEqual({ image: 'assets/wall.png', red: 1 })
  })

  it('are missed aloud if nobody has them any more', async () => {
    desk.write('lab/one.experiment.json', formatExperiment(pictured('One', 'assets/wall.png')))
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('lab/one.experiment.json')))
    nudge(model, 1)
    expect(await model.save()).toMatchObject({ status: 'saved', missing: ['assets/wall.png'] })
  })

  it('are not said to be saved as they are shown when another program has written others', async () => {
    const { model } = await save('lab/one.experiment.json', 'assets/wall.png', 1)
    expect(await model.save()).toMatchObject({ status: 'saved', changed: [] })
    desk.write('lab/assets/wall.png', png(2).bytes)
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [], changed: ['assets/wall.png'] })
    // Whoever wrote it wants it: it is neither replaced nor left behind
    expect(await shows('lab/one.experiment.json')).toEqual({ image: 'assets/wall.png', red: 2 })
    desk.answers.push('other/two.experiment.json')
    expect(await model.saveAs()).toMatchObject({ status: 'saved', changed: ['assets/wall.png'] })
    expect(await shows('other/two.experiment.json')).toEqual({ image: 'assets/wall.png', red: 2 })
    model.open(await desk.files.openPath(desk.at('other/two.experiment.json')))
    expect((await model.assets.bytes('assets/wall.png')).bytes).toEqual(png(2).bytes)
    expect(await model.save()).toMatchObject({ status: 'saved', changed: [] })
  })

  it.each([
    '../shared/wall.png', 'assets/wall.gif', 'assets/wall', 'assets//wall.png',
  ])('keep nobody from saving, whatever path is written for one: %s', async (image) => {
    desk.write('lab/one.experiment.json', formatExperiment(pictured('One', image)))
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('lab/one.experiment.json')))
    nudge(model, 1)
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [image] })
    desk.answers.push('elsewhere/one.experiment.json')
    expect(await model.saveAs()).toMatchObject({ status: 'saved', missing: [image] })
    expect(desk.read('elsewhere/one.experiment.json').toString()).toBe(model.text())
  })

  it('are read from the folder it was saved in last', async () => {
    desk.write('old/one.experiment.json', formatExperiment(pictured('One', 'assets/wall.png')))
    desk.write('old/assets/wall.png', png(1).bytes)
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('old/one.experiment.json')))
    desk.answers.push('new/one.experiment.json')
    await model.saveAs()
    fs.rmSync(desk.at('old'), { recursive: true })
    expect((await model.assets.bytes('assets/wall.png')).bytes).toEqual(png(1).bytes)
  })

  it('are all looked at, also in a world that nobody opens', async () => {
    const file = pictured('Two rooms', 'assets/there.png', 'assets/gone.png', 'assets/text.png')
    desk.write('lab/rooms.experiment.json', formatExperiment(file))
    desk.write('lab/assets/there.png', png(1).bytes)
    desk.write('lab/assets/text.png', 'this is no picture')
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('lab/rooms.experiment.json')))
    const said = () => model.problems.filter(p => p.code === 'TM601')
    for (let i = 0; i < 100 && said().length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20))
    expect(said()).toMatchObject([
      { world: 'room2', severity: 'error', message: expect.stringContaining('assets/gone.png') },
      { world: 'room3', severity: 'error', message: expect.stringContaining('no PNG, JPEG or WebP image') },
    ])
  })
})

describe('the file of an image', () => {
  const PUBLIC = new URL('../../../../public/', import.meta.url)
  const SAMPLES = [
    ['mazes/Hallway02/assets/Chess_Pattern.jpg', 'image/jpeg'],
    ['mazes/Hallway02/assets/evening_road_01_puresky_1k.exr', 'image/x-exr'],
    ['experiments/linear-track/picture.webp', 'image/webp'],
  ] as const

  it.each(SAMPLES)('%s is whole, and is found out when its end is missing', (name, type) => {
    const bytes = new Uint8Array(readFileSync(new URL(name, PUBLIC)))
    expect(imageFault(bytes, type)).toBe(null)
    for (const length of [0.01 * bytes.length, 0.5 * bytes.length, 0.99 * bytes.length, bytes.length - 3]) {
      expect(imageFault(bytes.slice(0, length), type)).toBe('the file is cut off')
    }
  })

  it('is told from an empty one, from a text and from an image of another kind', () => {
    const { bytes } = png(1), text = new TextEncoder().encode('no picture')
    expect([imageFault(bytes, 'image/png'), imageFault(bytes.slice(0, -1), 'image/png')]).toEqual([null, 'the file is cut off'])
    expect(imageFault(new Uint8Array(0), 'image/png')).toBe('the file is empty')
    expect([imageFault(text, 'image/png'), imageFault(text, 'image/x-exr')])
      .toEqual(['it is no PNG, JPEG or WebP image', 'it is no EXR image'])
    expect(imageFault(bytes, 'image/x-exr')).toBe('it is no EXR image')
    // Whoever decodes a picture looks at what is in it: a JPEG called .png is one all the same
    expect(imageFault(new Uint8Array(readFileSync(new URL(SAMPLES[0][0], PUBLIC))), 'image/png')).toBe(null)
  })
})
