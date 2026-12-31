// What the start screen, the maze form and the small dialogs know without a page: plans at one scale
// and with their lengths, dates and folders in few characters, arrow keys through plates, searching
// designs, shortcuts and import notes.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../../../src/compiler/compileExperiment.ts'
import { readExperiment } from '../../../../../src/experiment/index.ts'
import type { GalleryEntry } from '../../../../../src/designer/gallery/index.ts'
import { GENERATORS, generatorById } from '../../../../../src/designer/generators/index.ts'
import { familiesOf, findDesigns, worldsText } from '../../../../../src/designer/ui/start/designs.ts'
import { figureHeight, planFigure } from '../../../../../src/designer/ui/start/figure.ts'
import { findKeys, isMouse, keyGroups } from '../../../../../src/designer/ui/start/keys.ts'
import { plateAfter } from '../../../../../src/designer/ui/start/move.ts'
import { groupNotes, placeName, summary } from '../../../../../src/designer/ui/start/notes.ts'
import { drawAtlas, drawingOfScene, drawingsOf, isWide, PLAN_INK, planDimensions, themed } from '../../../../../src/designer/ui/start/plans.ts'
import { breakable, folderOfPath, nameOfPath, whenSentence, whenText, withShortPath } from '../../../../../src/designer/ui/start/when.ts'

vi.mock('../../../../../src/compiler/compileExperiment.ts', { spy: true })

/** A ready-made design as it is shipped. */
const designOf = (id: string) => readExperiment(fs.readFileSync(path.resolve('public/experiments', id, `${id}.experiment.json`), 'utf8')).file!
const mazes = GENERATORS.filter(g => g.kind === 'maze')
const plates = mazes.map(g => ({ id: g.id, drawing: drawingOfScene(g.build(), g.title)! }))

describe('the atlas', () => {
  const atlas = drawAtlas(plates, 160, 40, 300)

  it('draws all plans at one scale that fits every column', () => {
    for (const plate of plates) {
      const { x0, x1, z0, z1 } = plate.drawing.bounds, wide = isWide(plate)
      expect(atlas.scale * (wide ? z1 - z0 : x1 - x0)).toBeLessThanOrEqual((wide ? 360 : 160) + 0.01)
      expect(atlas.pictures[plate.id]).toMatch(/^<svg /)
    }
    expect(plates.filter(isWide).map(p => p.id)).toEqual(['linearTrack'])
  })

  it('gives every picture the same height and a round scale bar', () => {
    const heights = new Set(Object.values(atlas.pictures).map(svg => /height="([\d.]+)"/.exec(svg)![1]))
    expect(heights.size).toBe(1)
    expect([100, 50, 20, 10]).toContain(atlas.bar.cm)
    expect(atlas.bar.width).toBeCloseTo(atlas.bar.cm * atlas.scale)
  })

  it('keeps below the height it is given', () => {
    const low = drawAtlas(plates, 400, 40, 150)
    expect(low.height - 2 * low.inset).toBeLessThanOrEqual(151)
  })
})

describe('lengths in the plan', () => {
  it('stand on the side the generator says, the sum outside its parts', () => {
    const track = planDimensions(generatorById('linearTrack').build().dimensions)
    const along = track.filter(d => Math.abs(d.out[0]) > 0.9)
    expect(along.map(d => [d.length, d.overall])).toEqual([[30, false], [140, false], [30, false], [200, true]])
    expect(new Set(along.map(d => d.out[0])).size).toBe(1)
  })

  it('leave out the parts where there are too many to read', () => {
    const segments = Array.from({ length: 12 }, (_, i) => ({ name: `s${i}`, length: 10, look: { kind: 'plain' as const, color: '#808080' } }))
    const track = planDimensions(generatorById('linearTrack').build({ segments }).dimensions)
    expect(track.filter(d => Math.abs(d.out[0]) > 0.9).map(d => d.length)).toEqual([120])
  })

  it('are written once each, in every maze and part, at every size', () => {
    for (const g of GENERATORS) {
      const drawing = drawingOfScene(g.build(), g.title)!
      for (const [width, height] of [[610, 560], [360, 300], [340, 240]] as const) {
        const svg = planFigure(drawing, width, height, PLAN_INK)
        expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`)
        expect(svg).not.toMatch(/NaN|Infinity|undefined/)
        for (const { length } of drawing.dimensions) expect(svg, `${g.id} ${length}`).toContain(`>${Number(length.toFixed(2))} cm<`)
      }
    }
  })

  interface Box { text: string, x0: number, x1: number, y0: number, y1: number }
  /** Every text of a figure as the box it covers: the lengths first, then the names. */
  const boxesIn = (svg: string) => {
    const end = svg.indexOf('</g>')
    return [svg.slice(svg.indexOf('<g '), end), svg.slice(end)].map((part, isName) =>
      [...part.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"([^>]*)>([^<]*)</g)].map(([, x, y, more, text]) => {
        const size = Number(/font-size="([\d.]+)"/.exec(more!)?.[1] ?? 11.5), long = (isName ? 0.55 : 0.6) * size * text!.length
        const anchor = /text-anchor="(\w+)"/.exec(more!)![1], [at, line] = [Number(x), Number(y)]
        if (more!.includes('rotate(-90')) return { text, x0: at - 9, x1: at, y0: line - long / 2, y1: line + long / 2 }
        const x0 = anchor === 'middle' ? at - long / 2 : anchor === 'end' ? at - long : at
        return { text, x0, x1: x0 + long, y0: line - 0.71 * size, y1: line }
      })) as [Box[], Box[]]
  }
  const isOn = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
  /** No figure stands on another one or on a name, and none runs out of the picture. */
  function expectClear(svg: string, [width, height]: readonly [number, number], what: string): void {
    const [figures, names] = boxesIn(svg)
    figures.forEach((figure, i) => {
      const where = `${what} ${width}x${height}: ${figure.text}`
      expect(figure.x0 >= 0 && figure.x1 <= width && figure.y0 >= 0 && figure.y1 <= height, `${where} runs out`).toBe(true)
      for (const other of [...figures.slice(i + 1), ...names]) expect(isOn(figure, other), `${where} on ${other.text}`).toBe(false)
    })
  }

  it('stand clear of each other and of the names, however small the picture is', () => {
    const parts = ['one', 'two', 'three', 'four'].map((name, i) => ({ name, length: [30, 140, 30, 30][i]!, look: { kind: 'plain' as const, color: '#808080' } }))
    const track = generatorById('linearTrack'), inFour = track.build({ segments: parts })
    for (const [g, scene] of [...GENERATORS.map(g => [g, g.build()] as const), [track, inFour] as const]) {
      const drawing = drawingOfScene(scene, g.title)!
      // The panel of the start screen in the smallest window, there with the interface at 125 %, and in larger ones
      for (const [width, height] of [[340, 182], [340, 228], [360, 304], [400, 320], [480, 320], [610, 560]] as const) {
        expectClear(planFigure(drawing, width, height, PLAN_INK), [width, height], g.id)
      }
    }
  })

  it('have their room in the plan of every ready-made design, too', () => {
    for (const { name: id } of fs.readdirSync('public/experiments', { withFileTypes: true }).filter(entry => entry.isDirectory())) {
      for (const [world, drawing] of Object.entries(drawingsOf(designOf(id)))) {
        // As DesignPanel.vue asks for it: at most this high, and only as high as it needs
        for (const [width, most] of [[340, 238], [360, 288], [400, 280], [480, 384]] as const) {
          const height = figureHeight(drawing!, width, most, { bar: false })
          expect(height).toBeLessThanOrEqual(most)
          expectClear(planFigure(drawing!, width, height, PLAN_INK, { bar: false }), [width, height], `${id} ${world}`)
        }
      }
    }
  })

  it('of twenty worlds come from one compilation, for which the page stands still', () => {
    const file = designOf('evidence-towers')
    vi.mocked(compileExperiment).mockClear()
    expect(Object.values(drawingsOf(file)).filter(Boolean)).toHaveLength(20)
    expect(compileExperiment).toHaveBeenCalledTimes(1)
  })

  it('take only the height a maze needs, without becoming smaller', () => {
    const heightOf = (id: string) => figureHeight(drawingOfScene(generatorById(id).build(), id)!, 400, 320)
    expect(heightOf('linearTrack')).toBeLessThan(200)
    expect(heightOf('openField')).toBe(320)
    const track = drawingOfScene(generatorById('linearTrack').build(), 'track')!
    // The ticks at both ends of a length stand as far apart
    const ends = (height: number) => [...planFigure(track, 400, height, PLAN_INK).matchAll(/<path d="M([\d.]+) /g)].map(([, x]) => x)
    expect(ends(heightOf('linearTrack'))).toEqual(ends(320))
  })

  it('stay small, and so are drawn in a moment on any computer', () => {
    const g = generatorById('radialArm')
    // 8,000 signs with three arms, 18,000 with twelve
    for (let arms = 3; arms <= 12; arms++) expect(planFigure(drawingOfScene(g.build({ arms }), g.title)!, 600, 560, PLAN_INK).length).toBeLessThan(25_000)
  })
})

describe('a stored plan', () => {
  it('takes the colours of the theme', () => {
    const svg = `<svg><rect width="1" height="1" fill="#F7F6F3"/><path fill="#2F3437"/></svg>`
    expect(themed(svg, 'light')).toBe('<svg><style>[fill="#2F3437"]{stroke-width:6px}</style><path fill="#2F3437"/></svg>')
    expect(themed(svg, 'dark')).toBe('<svg><style>[fill="#D9D6CE"]{stroke-width:6px}</style><path fill="#D9D6CE"/></svg>')
  })
})

describe('when and where', () => {
  const now = new Date(2026, 11, 24, 21, 0)
  const at = (...args: [number, number, number, number, number]) => new Date(...args).toISOString()

  it('says the time today, the day before and after that the date', () => {
    expect(whenText(at(2026, 11, 24, 9, 5), now)).toBe('09:05')
    expect(whenText(at(2026, 11, 23, 23, 59), now)).toBe('yesterday')
    expect(whenText(at(2026, 10, 9, 8, 0), now)).toBe('9 Nov')
    expect(whenText(at(2025, 10, 9, 8, 0), now)).toBe('9 Nov 2025')
    expect(whenText('nonsense', now)).toBe('')
    expect(whenSentence(at(2026, 11, 24, 9, 5), now)).toBe('today at 09:05')
    expect(whenSentence(at(2026, 10, 9, 8, 0), now)).toBe('on 9 Nov at 08:00')
  })

  it('shortens the path in a sentence, and nothing else', () => {
    const long = 'C:\\Users\\somebody\\Documents\\experiments 2026\\mazes\\T maze\\T maze.json'
    expect(withShortPath(`Exported to ${long}`, 48)).toBe('Exported to \u2026\\experiments 2026\\mazes\\T maze\\T maze.json')
    expect(withShortPath(`It could not be opened: ENOENT, open '${long}'`, 22)).toBe("It could not be opened: ENOENT, open '\u2026\\T maze\\T maze.json'")
    expect(withShortPath('Drawing saved to D:\\plan.svg')).toBe('Drawing saved to D:\\plan.svg')
    expect(withShortPath('Nothing to add here and/or there')).toBe('Nothing to add here and/or there')
  })

  it('shortens a folder at its front', () => {
    expect(folderOfPath('D:\\lab\\maze.experiment.json', 26)).toBe('D:\\lab')
    expect(folderOfPath('D:\\experiments\\behaviour\\2026\\alternation\\maze.experiment.json', 26)).toBe('\u2026\\2026\\alternation')
    expect(folderOfPath('/home/a/very/long/way/to/the/mazes/m.json', 20)).toBe('\u2026/way/to/the/mazes')
    expect(nameOfPath('D:\\lab\\t-maze.experiment.json')).toBe('t-maze')
    expect(breakable('D:\\lab\\t-maze.json')).toBe('D:\\\u200blab\\\u200bt-maze.json')
  })
})

describe('arrow keys', () => {
  const box = (left: number, top: number, width = 100) => ({ left, top, right: left + width, bottom: top + 80 })
  const boxes = [box(0, 0, 210), box(220, 0), box(330, 0), box(0, 100), box(110, 100), box(220, 100), box(330, 100), box(0, 200)]

  it('go to the neighbour and to the nearest plate of the next row', () => {
    expect(plateAfter(boxes, 0, 'ArrowRight')).toBe(1)
    expect(plateAfter(boxes, 0, 'ArrowLeft')).toBe(0)
    expect(plateAfter(boxes, 2, 'ArrowDown')).toBe(6)
    expect(plateAfter(boxes, 6, 'ArrowUp')).toBe(2)
    expect(plateAfter(boxes, 6, 'ArrowDown')).toBe(7)
    expect(plateAfter(boxes, 7, 'ArrowDown')).toBe(7)
    expect(plateAfter(boxes, 3, 'End')).toBe(7)
    expect(plateAfter(boxes, 3, 'x')).toBe(3)
  })
})

describe('designs', () => {
  const entry = (id: string, more: Partial<GalleryEntry>): GalleryEntry => ({
    id, title: id, lead: '', about: '', family: 'Tracks', words: [], worlds: 1, switching: null, size: [1, 1], file: '', picture: '', view: '', plan: '', ...more,
  })
  const list = [entry('Hallway', { words: ['remapping'] }), entry('Remapping track', { family: 'Several worlds', worlds: 2, switching: 'after 5 laps' }), entry('T-maze', { family: 'Choices' })]

  it('are found by every word, titles first', () => {
    expect(findDesigns(list, 'All', 'remapping').map(e => e.id)).toEqual(['Remapping track', 'Hallway'])
    expect(findDesigns(list, 'All', 'remapping hall').map(e => e.id)).toEqual(['Hallway'])
    expect(findDesigns(list, 'Choices', '')).toHaveLength(1)
    expect(findDesigns(list, 'Tracks', 't-maze')).toEqual([])
  })

  it('offer only families that have some, and say what makes worlds change', () => {
    expect(familiesOf(list).map(f => f.family)).toEqual(['All', 'Tracks', 'Choices', 'Several worlds'])
    expect(worldsText(list[1]!)).toBe('2 worlds, change after 5 laps')
    expect(worldsText({ ...list[1]!, switching: 'drawn for every lap' })).toBe('2 worlds, drawn for every lap')
    expect(worldsText(list[0]!)).toBe('')
  })
})

describe('shortcuts', () => {
  const groups = keyGroups()

  it('hold every command that has a key, once', () => {
    const titles = groups.flatMap(g => g.lines.map(l => `${g.title}: ${l.title}`))
    expect(new Set(titles).size).toBe(titles.length)
    expect(titles).toEqual(expect.arrayContaining(['Draw: Draw walls', 'Edit: Undo', 'Workspaces: Go to the file']))
  })

  it('are found by the key and by what they do', () => {
    expect(findKeys(groups, 'ctrl+z').flatMap(g => g.lines.map(l => l.title))).toEqual(['Undo'])
    expect(findKeys(groups, 'mirror').flatMap(g => g.lines)).toEqual([])
    expect(findKeys(groups, 'draw cylinder').flatMap(g => g.lines.map(l => l.title))).toEqual(['Draw a cylinder'])
    expect(findKeys(groups, 'qqq')).toEqual([])
    expect([isMouse('Right-drag'), isMouse('Shift')]).toEqual([true, false])
  })
})

describe('import notes', () => {
  const note = (severity: string, pointer: string, message: string) => ({ severity, pointer, message })

  it('come worst first, and what repeats is said once', () => {
    const notes = [
      note('info', '/lights', 'Each light is written once.'), ...[0, 1, 2, 3].map(i => note('warning', `/objects/${i}`, `The object "o${i}" is ${i} cm lower.`)), note('error', '/objects/7', 'The mesh cannot be read.'),
    ]
    const groups = groupNotes(notes)
    expect(groups.map(g => g.severity)).toEqual(['error', 'warning', 'info'])
    expect(groups[1]!.notes).toEqual([{ message: 'The object "o0" is 0 cm lower.', places: ['object 1', 'object 2', 'object 3', 'object 4'] }])
    expect(summary(notes)).toBe('1 does not work, 1 to check, 1 note.')
    expect(summary([])).toBe('Nothing had to be changed.')
  })

  it('that begin alike are one remark, and every place they are true of is named', () => {
    const stretched = (i: number, rest: string) => note('warning', `/objects/${i}/material/map`, `v0.3 stretches the image where a face is smaller. ${rest}`)
    const notes = [
      { ...note('warning', '/objects/0', 'Point lights cast no shadows.'), related: ['/objects/2', '/objects/3'] },
      stretched(0, '33.3 x 0.04 on +X and -X.'), stretched(1, '0.5 x 0.3 on +Y, and 4 x 0.3 on +Z.'), stretched(3, '0.04 x 40 on +Y.'),
    ]
    expect(groupNotes(notes, { objects: ['floor', 'left', 'right', 'end'] })[0]!.notes).toEqual([
      { message: 'Point lights cast no shadows.', places: ['floor', 'right', 'end'] },
      { message: 'v0.3 stretches the image where a face is smaller.', places: ['floor', 'left', 'end'] },
    ])
  })

  it('name places as a person does', () => {
    expect(placeName('/worlds/maze/zones/goal')).toBe('goal')
    expect(placeName('/worlds/maze/objects/2/children/0')).toBe('object 3')
    expect(placeName('/lights/1/castShadow')).toBe('light 2')
    expect(placeName('/lights/1/castShadow', { objects: ['floor'], lights: ['Ambient light', 'Sunlight'] })).toBe('Sunlight')
    expect(placeName('/fog')).toBe('fog')
    expect(placeName('')).toBe('')
  })
})
