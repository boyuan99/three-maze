// The photographs that ship with the app (public/skies): complete, licensed, light enough, and good to show.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { DataUtils } from 'three'
import { describe, expect, it } from 'vitest'
import { readSkyLibrary } from '../../../../src/designer/skies/index.ts'
import { decode } from './decode.ts'

describe('the photographed skies', () => {
  const root = new URL('../../../../public/skies/', import.meta.url)
  const read = (file: string) => readFileSync(new URL(file, root))
  const library = () => readSkyLibrary('', async url => JSON.parse(read(url).toString('utf8')))

  it('are there as the list says, with their sources and licenses', async () => {
    const skies = await library()
    expect(skies.length).toBeGreaterThanOrEqual(24)
    expect(new Set(skies.flatMap(sky => [sky.id, sky.title])).size).toBe(2 * skies.length)
    for (const sky of skies) {
      const file = read(sky.file)
      expect(createHash('sha256').update(file).digest('hex'), sky.id).toBe(sky.sha256)
      expect(file.length).toBe(sky.bytes)
      expect(['sky', 'landscape', 'city', 'room']).toContain(sky.kind)
      expect(['day', 'dusk', 'night']).toContain(sky.hour)
      expect(sky.source).toMatchObject({ url: `https://polyhaven.com/a/${sky.source.name}`, license: 'CC0 1.0', author: expect.stringMatching(/^[A-Z]/) })
      expect(sky.note, sky.id).toMatch(/^[A-Z].{20,72}\.$/)
    }
    // Each filter of the dialog finds some
    for (const kind of ['sky', 'landscape', 'city', 'room']) expect(skies.filter(sky => sky.kind === kind).length, kind).toBeGreaterThanOrEqual(4)
  })

  it('are nothing but what the list names, and small enough to ship', async () => {
    const skies = await library()
    const files = readdirSync(root, { recursive: true }).map(name => String(name).replaceAll('\\', '/')).filter(name => statSync(new URL(name, root)).isFile())
    expect(files.sort()).toEqual(['README.md', 'skies.json', ...skies.flatMap(sky => [sky.file, sky.preview])].sort())
    expect(files.reduce((sum, name) => sum + statSync(new URL(name, root)).size, 0)).toBeLessThan(14e6)
    for (const sky of skies) {
      // The first frame header of a JPEG has its height and width
      const preview = read(sky.preview), frame = preview.findIndex((byte, i) => byte === 0xff && (preview[i + 1] === 0xc0 || preview[i + 1] === 0xc2))
      expect([preview.readUInt16BE(frame + 7), preview.readUInt16BE(frame + 5)], sky.id).toEqual([1024, 512])
      expect(preview.length, sky.id).toBeLessThan(64e3)
    }
  })

  /** Those whose sun, moon or only opening stands straight ahead, as the README says. */
  const LIT_FROM_AHEAD = [
    'clear-noon', 'sunrise', 'sunset', 'dusk', 'night-moon', 'alps-meadow', 'hills-dawn', 'forest-edge', 'beach', 'desert', 'low-sun', 'crossroads', 'cave',
  ]

  it('can be shown: read by three.js, white only where a sun or a lamp is, closed at the seam', async () => {
    for (const { id, file, hour } of await library()) {
      const { width, height, data } = decode(read(file))
      expect([[1024, 512], [2048, 1024]], id).toContainEqual([width, height])
      const light = (x: number, y: number) => {
        const at = 4 * ((height - 1 - y) * width + (x + width) % width)
        return [0.2126, 0.7152, 0.0722].reduce((sum, share, c) => sum + share * DataUtils.fromHalfFloat(data[at + c]!), 0)
      }

      // The upper half, every fourth pixel: how much of it is white, how light it is, and where the brightest part is
      const [columns, rows] = [width / 4, height / 8]
      let [white, sum, ahead, left] = [0, 0, 0, 0]
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < columns; i++) {
          const v = light(4 * i, 4 * j + 2)
          if (v > 1.25) expect.fail(`${id}: light ${v}`) // beside a lamp the compression goes a little beyond white
          if (v > 0.98) white++
          sum += v
          const heading = Math.PI / 2 - i / columns * 2 * Math.PI, weight = v ** 24 * Math.sin((j + 0.5) / rows * Math.PI / 2)
          ahead += weight * Math.cos(heading)
          left += weight * Math.sin(heading)
        }
      }
      expect(white / (columns * rows), `${id}: white part of the upper half`).toBeLessThan(0.05)
      const [low, high] = { day: [0.1, 0.65], dusk: [0.1, 0.45], night: [0.01, 0.08] }[hour] as [number, number]
      expect(sum / (columns * rows), `${id}: mean light of the upper half`).toBeGreaterThan(low)
      expect(sum / (columns * rows), `${id}: mean light of the upper half`).toBeLessThan(high)
      if (LIT_FROM_AHEAD.includes(id)) {
        const heading = Math.atan2(left, ahead) / Math.PI * 180
        expect(Math.abs(heading), `${id}: the light comes from ${heading.toFixed(0)} degrees`).toBeLessThan(8)
      }

      // From the last column to the first there is no greater step than elsewhere, where the compression's blocks of 8 pixels meet
      const step = (x: number) => Array.from({ length: height / 2 }, (_, y) => Math.abs(light(x, y) - light(x - 1, y))).reduce((a, b) => a + b, 0)
      const others = Array.from({ length: 63 }, (_, i) => step(16 * (i + 1))).sort((a, b) => a - b)
      expect(step(0), `${id}: the seam`).toBeLessThanOrEqual(1.5 * others[60]!)
    }
  })

  it('leave the designer working when they are missing', async () => {
    expect(await readSkyLibrary('x/', async () => { throw new Error('offline') })).toEqual([])
  })
})
