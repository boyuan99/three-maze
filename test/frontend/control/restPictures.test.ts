// The still pictures beside the cells (src/control/rest/pictures.ts): one is drawn after the other, only of what is chosen by then, and none while the
// window of a scene is open, whose process would have to draw it.
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Maze } from '../../../src/console/entries.ts'
import { createPictures, drawableOf, usePicture } from '../../../src/control/rest/pictures.ts'
import type { Drawable } from '../../../src/control/rest/pictures.ts'
import { generatePreviews } from '../../../src/thumbnails.ts'
import type { ThumbnailScene } from '../../../src/thumbnails.ts'

vi.mock('../../../src/thumbnails.ts', () => ({ generatePreviews: vi.fn() }))

const main = { isOpen: false, isHeard: false, tell: (_: boolean) => {} }, drawn: string[] = []
/** What comes of the next drawings: a picture, one that lacks an image, none, or none now */
let comes: Array<'whole' | 'torn' | 'none' | 'skipped'> = []
let letGo: Array<() => void> = [], waits = false
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  scope = effectScope()
  drawn.length = 0
  Object.assign(main, { isOpen: false })
  comes = []
  letGo = []
  waits = false
  vi.stubGlobal('window', { electron: { onSceneWindowsChanged: (take: (is: boolean) => void) => { Object.assign(main, { tell: take, isHeard: true }); return () => { main.isHeard = false } }, getSceneWindowState: async () => ({ open: main.isOpen }) } })
  vi.mocked(generatePreviews).mockImplementation(async ([scene]) => {
    const { id, config, previewGenerator } = scene as ThumbnailScene, how = comes.shift() ?? 'whole', { version = '' } = (config ?? {}) as { version?: string }
    drawn.push(`${id} ${version}`)
    if (waits) await new Promise<void>(resolve => letGo.push(resolve))
    const empty = { previews: {}, cached: [], generated: [], skipped: [], failed: [], renderers: 1 }
    if (how === 'skipped') return { ...empty, skipped: [id] }
    if (how === 'none') return { ...empty, failed: [id] }
    await previewGenerator({ keep: how === 'whole' } as never, 640, 360)
    return { ...empty, previews: { [id]: `picture of ${id} ${version}` } }
  })
})
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
})
/** Its drawing says what the renderer of these tests says: whether it may be kept */
const one = (id: string, version = '1'): Drawable => ({ id, version, draw: async renderer => ({ png: 'x', keep: (renderer as unknown as { keep: boolean }).keep }) })
const soon = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await nextTick() }
function use(first: Drawable | null) {
  const what = ref<Drawable | null>(first), pictures = scope.run(createPictures)!
  return { what, ...scope.run(() => usePicture(pictures, () => what.value))! }
}

it('a picture is drawn once for each version of a maze', async () => {
  const { what, picture, isDrawing } = use(one('a'))
  expect([picture.value, isDrawing.value]).toEqual([undefined, true])
  await soon()
  expect([picture.value, isDrawing.value]).toEqual(['picture of a 1', false])
  what.value = one('b')
  await soon()
  what.value = one('a')
  await soon()
  expect(picture.value).toBe('picture of a 1')
  what.value = one('a', '2')
  await soon()
  expect([picture.value, drawn]).toEqual(['picture of a 2', ['a 1', 'b 1', 'a 2']])
  what.value = null
  expect([picture.value, isDrawing.value]).toEqual([null, false])
})

it('what somebody has only passed on the way along the list is not drawn', async () => {
  waits = true
  const { what, picture } = use(one('a'))
  await soon()
  for (const id of ['b', 'c', 'd']) {
    what.value = one(id)
    await soon()
  }
  for (let i = 0; i < 4; i++) {
    letGo.shift()?.()
    await soon()
  }
  expect([drawn, picture.value]).toEqual([['a 1', 'd 1'], 'picture of d 1'])
})

it('none is drawn while the window of a scene is open, and those that wait come after it', async () => {
  main.isOpen = true
  comes = ['skipped'] // it is asked before the window is known here
  const { what, picture, isDrawing } = use(one('a'))
  await soon()
  expect(picture.value).toBeUndefined() // which is not that there is none
  drawn.length = 0
  what.value = one('b')
  await soon()
  expect([drawn, picture.value, isDrawing.value]).toEqual([[], undefined, false])
  main.tell(false)
  await soon()
  expect([drawn, picture.value]).toEqual([['b 1'], 'picture of b 1'])
  main.tell(true)
  what.value = one('a')
  await soon()
  expect(drawn).toEqual(['b 1'])
  scope.stop()
  expect(main.isHeard).toBe(false)
})

it('one that failed, or lacks an image, stands until it can be drawn better', async () => {
  comes = ['torn', 'none', 'whole']
  const { what, picture } = use(one('a'))
  await soon()
  expect(picture.value).toBe('picture of a 1')
  what.value = one('a') // the list was read again
  await soon()
  expect(picture.value).toBeNull()
  what.value = one('a')
  await soon()
  what.value = one('a')
  await soon()
  expect([picture.value, drawn.length]).toEqual(['picture of a 1', 3])
})

it('of a maze that cannot be shown there is nothing to draw', () => {
  const maze = { id: 'a', hash: 'h', config: { name: 'a' }, problem: '' } as Maze
  expect(drawableOf(maze)).toMatchObject({ id: 'a', version: 'h' })
  expect([drawableOf({ ...maze, config: null }), drawableOf({ ...maze, problem: 'It cannot be read' })]).toEqual([null, null])
})
