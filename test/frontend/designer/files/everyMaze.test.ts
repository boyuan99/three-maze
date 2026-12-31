// Every ready-made design and every generated maze, all saved into one folder and opened again from there,
// with the real file handlers and the real model (./desk.ts): the text and the pictures come back as they
// were, nothing counts as changed, and the checks find in the copy what they find in the original: nothing.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DesignerModel } from '../../../../src/designer/app/model.ts'
import { assetPaths } from '../../../../src/designer/files/assets.ts'
import { generatedAssets, generateExperiment, GENERATORS } from '../../../../src/designer/generators/index.ts'
import { createDesk } from './desk.ts'
import type { Desk } from './desk.ts'

vi.setConfig({ testTimeout: 30_000 })
const DESIGNS = fileURLToPath(new URL('../../../../public/experiments/', import.meta.url))
const ids = readdirSync(DESIGNS, { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name)

let desk: Desk
beforeAll(() => { desk = createDesk() })
afterAll(() => desk.clear())

/** What the list says once all checks are through. */
async function problems(model: DesignerModel): Promise<string[]> {
  await vi.waitFor(() => expect(model.checking).toBe(false), { timeout: 20_000, interval: 5 })
  return model.problems.map(({ code, message }) => `${code} ${message}`)
}

/** Saves an experiment beside all the others, opens it again and compares; `pictures` are the original ones. */
async function comesBack(
  name: string, model: DesignerModel, pictures: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  expect(await problems(model)).toEqual([])
  desk.answers.push(`all/${name}.experiment.json`)
  expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
  const text = model.text()
  const copy = desk.designer()
  copy.open(await desk.files.openPath(desk.at(`all/${name}.experiment.json`)))
  expect([copy.text() === text, copy.doc.dirty, copy.doc.file]).toEqual([true, false, model.doc.file])
  const images = assetPaths(copy.doc.file)
  expect(images).toHaveLength(pictures.size)
  for (const image of images) {
    expect(Buffer.from((await copy.assets.bytes(image)).bytes).equals(pictures.get(image)!), image).toBe(true)
  }
  expect(await problems(copy)).toEqual([])
  model.dispose()
  copy.dispose()
}

describe('a ready-made design', () => {
  it.each(ids)('%s', async (id) => {
    const model = desk.designer(), file = `${DESIGNS}${id}/${id}.experiment.json`
    const opened = await desk.files.openPath(file.replaceAll('/', process.platform === 'win32' ? '\\' : '/'))
    // As the start page opens it: a shipped file, to be saved somewhere else
    model.open({ ...opened, origin: { kind: 'example', url: file, name: `${id}.experiment.json` } })
    expect(model.text()).toBe(opened.text.replaceAll('\r\n', '\n'))
    const pictures = new Map(assetPaths(model.doc.file)
      .map(image => [image, readFileSync(`${DESIGNS}${id}/${image}`)] as const))
    // Another design in the folder may have a picture of the same name that is not the same one
    const free = [...pictures].every(([image, bytes]) =>
      !existsSync(desk.at('all', image)) || desk.read(`all/${image}`).equals(bytes))
    await (free ? comesBack(id, model, pictures) : comesBack(`${id}/${id}`, model, pictures))
  })
})

describe('a generated maze', () => {
  it.each(GENERATORS)('$id', async (generator) => {
    const model = desk.designer(), scene = generator.build()
    const made = generatedAssets(scene)
    model.create(generateExperiment(generator.id), {
      generated: { generator: generator.id, values: {} },
      images: Object.fromEntries(made.map(({ path, bytes }) => [path, { bytes, type: 'image/png' }])),
    })
    await comesBack(generator.id, model, new Map(made.map(({ path, bytes }) => [path, bytes])))
  })
})
