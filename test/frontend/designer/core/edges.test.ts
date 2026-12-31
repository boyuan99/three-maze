// The sides of zones that stand where a setting says (src/designer/core/edges.ts), through every change of an
// experiment: the setting has the last word, so what is written about the zone is always where its side starts.
import { describe, expect, it } from 'vitest'
import * as commands from '../../../../src/designer/core/commands.ts'
import { changeUnit, copy, paste, readClip } from '../../../../src/designer/core/clip.ts'
import { createDocument } from '../../../../src/designer/core/document.ts'
import type { DesignerDocument } from '../../../../src/designer/core/document.ts'
import { followedBy, placeText } from '../../../../src/designer/core/edges.ts'
import { scopeOf } from '../../../../src/designer/core/tree.ts'
import { removeVariable, rename, setVariable } from '../../../../src/designer/task/edit.ts'
import { goneText } from '../../../../src/designer/task/gone.ts'
import type { ExperimentFile, Zone } from '../../../../src/experiment/types.ts'
import { validateExperiment } from '../../../../src/experiment/validate.ts'
import { fixture } from './fixture.ts'

/** Two zones beyond 70 cm that the setting endCm moves, one at each end, and a second world with one of them. */
function moved(): ExperimentFile {
  const file = fixture(), { maze } = file.worlds
  file.version = '1.1'
  maze!.zones = {
    ahead: { position: [0, 5, -80], size: [20, 10, 20], edges: { '+z': { var: 'endCm', times: -1 } } },
    behind: { position: [0, 5, 80], size: [20, 10, 20], edges: { '-z': { var: 'endCm' } } },
  }
  file.worlds.other = structuredClone({ ...maze!, zones: { ahead: maze!.zones!.ahead! } })
  file.task = {
    variables: { endCm: { initial: 70, setting: { label: 'Trial ends at', unit: 'cm', min: 20, max: 85, applies: 'nextTrial' } } },
    stateMachine: {
      initial: 'run',
      states: { run: { entry: [{ trial: 'start' }], on: { 'enter:ahead': [{ do: [{ trial: { end: 'there' } }], goto: 'run' }] } } },
    },
  }
  return file
}
const zoneOf = (file: ExperimentFile, id: string, world = 'maze'): Zone => scopeOf(file, world).world.zones![id]!
const errorsOf = (file: ExperimentFile) => validateExperiment(file).filter(({ severity }) => severity === 'error')

describe('a zone of which a setting holds a side', () => {
  it('is a sound file to begin with', () => expect(errorsOf(moved())).toEqual([]))

  it('slides along the other axes only', () => {
    const file = moved()
    commands.move(scopeOf(file), ['zone:ahead', 'zone:behind'], [3, 1, -12])
    expect(zoneOf(file, 'ahead').position).toEqual([3, 6, -80])
    expect(zoneOf(file, 'behind').position).toEqual([3, 6, 80])
    expect(errorsOf(file)).toEqual([])
  })

  it('gives way at its other side when it is stretched, and holds the one that the setting has', () => {
    const file = moved()
    // By a number, which moves both sides of another zone, or by the handle of the free side
    expect(commands.resize(scopeOf(file), 'zone:ahead', 2, 0, 30)).toBe(true)
    expect(zoneOf(file, 'ahead')).toMatchObject({ position: [0, 5, -85], size: [20, 10, 30] })
    expect(commands.resize(scopeOf(file), 'zone:behind', 2, 1, 16)).toBe(true)
    expect(zoneOf(file, 'behind')).toMatchObject({ position: [0, 5, 78], size: [20, 10, 16] })
    // By the handle of the side that is held: nothing gives way
    expect(commands.resize(scopeOf(file), 'zone:behind', 2, -1, 40)).toBe(false)
    expect(zoneOf(file, 'behind').size[2]).toBe(16)
    // The other axes are free
    commands.resize(scopeOf(file), 'zone:ahead', 0, 1, 30)
    expect(zoneOf(file, 'ahead')).toMatchObject({ position: [5, 5, -85], size: [30, 10, 30] })
    expect(errorsOf(file)).toEqual([])
    zoneOf(file, 'behind').edges!['+z'] = { var: 'endCm', times: 1.2 }
    expect(commands.resize(scopeOf(file), 'zone:behind', 2, 0, 40)).toBe(false)
  })

  it('has the other side held when it is mirrored to the other end', () => {
    const file = moved()
    const [atEnd] = commands.mirror(scopeOf(file), ['zone:ahead'], 'z')
    expect(zoneOf(file, atEnd!.slice(5))).toEqual({ position: [0, 5, 80], size: [20, 10, 20], edges: { '-z': { var: 'endCm' } } })
    const [back] = commands.mirror(scopeOf(file), [atEnd!], 'z')
    expect(zoneOf(file, back!.slice(5))).toEqual(zoneOf(moved(), 'ahead'))
    // Across the other axis the side stays what it was
    const [aside] = commands.mirror(scopeOf(file), ['zone:ahead'], 'x')
    expect(zoneOf(file, aside!.slice(5)).edges).toEqual({ '+z': { var: 'endCm', times: -1 } })
    expect(errorsOf(file)).toEqual([])
  })

  it('has a copy that follows the setting too, in this file and in one with another unit and another start', () => {
    const file = moved(), [made] = commands.duplicate(scopeOf(file), ['zone:ahead'])
    expect(zoneOf(file, made!.slice(5))).toMatchObject({ edges: { '+z': { var: 'endCm', times: -1 } } })
    expect(errorsOf(file)).toEqual([])
    const clip = JSON.stringify(copy(scopeOf(moved()), ['zone:ahead', 'zone:behind']))
    const metres = moved()
    changeUnit(metres, 'm')
    expect(zoneOf(metres, 'ahead').edges).toEqual({ '+z': { var: 'endCm', times: -0.01 } })
    expect(errorsOf(metres)).toEqual([])
    setVariable(scopeOf(metres), 'endCm', { initial: 60 })
    const pasted = paste(scopeOf(metres), readClip(clip, 'm')!, [4, 0, -9])
    // Held along z, moved along x, and at the start that the setting has here
    expect(zoneOf(metres, pasted[0]!.slice(5))).toMatchObject({ position: [0.04, 0.05, -0.75], size: [0.2, 0.1, 0.3] })
    expect(errorsOf(metres)).toEqual([])
    changeUnit(metres, 'cm')
    expect(zoneOf(metres, 'behind').edges).toEqual({ '-z': { var: 'endCm' } })
  })
})

describe('a setting that moves the sides of zones', () => {
  const ends = (doc: DesignerDocument) => (['maze', 'other'] as const).map(world => {
    const { position, size } = zoneOf(doc.file, 'ahead', world)
    return position[2] + size[2] / 2
  })

  it('takes them along in every world when it starts elsewhere, and back with an undo', () => {
    const doc = createDocument(moved()), first = doc.file
    expect(ends(doc)).toEqual([-70, -70])
    doc.edit('Start at 55', draft => setVariable(draft, 'endCm', { initial: 55 }))
    expect(ends(doc)).toEqual([-55, -55])
    expect(zoneOf(doc.file, 'behind')).toMatchObject({ position: [0, 5, 72.5], size: [20, 10, 35] })
    expect(errorsOf(doc.file)).toEqual([])
    // What was given out is as it was
    expect([zoneOf(first, 'ahead').position[2], zoneOf(first, 'ahead', 'other').position[2]]).toEqual([-80, -80])
    doc.undo()
    expect(ends(doc)).toEqual([-70, -70])
  })

  it('leaves a zone that would be no box, and the checks say so', () => {
    const doc = createDocument(moved())
    doc.edit('Too far', draft => setVariable(draft, 'endCm', { initial: 95, setting: { label: 'Trial ends at', min: 20, max: 95 } }))
    expect(zoneOf(doc.file, 'ahead')).toMatchObject({ position: [0, 5, -80], size: [20, 10, 20] })
    expect(errorsOf(doc.file).map(({ code }) => code)).toContain('TM405')
  })

  it('is followed under a new name, in every world', () => {
    const doc = createDocument(moved())
    doc.edit('Rename', draft => rename(draft, 'variable', 'endCm', 'lineCm') as void)
    expect(followedBy(doc.file, 'lineCm').map(({ world, zone, side }) => `${world} ${zone} ${side}`))
      .toEqual(['maze ahead +z', 'maze behind -z', 'other ahead +z'])
    expect(followedBy(doc.file, 'endCm')).toEqual([])
    expect(errorsOf(doc.file)).toEqual([])
  })

  it('leaves the sides where they are when it is deleted, and says so', () => {
    const doc = createDocument(moved())
    let said: string | null = null
    doc.edit('Delete', (draft) => { said = goneText('variable', ['endCm'], removeVariable(draft, 'endCm')) })
    expect(said).toMatch(/3 sides of zones that followed it stand still now/)
    expect(zoneOf(doc.file, 'ahead')).toEqual({ position: [0, 5, -80], size: [20, 10, 20] })
    expect(errorsOf(doc.file)).toEqual([])
  })

  it('is written as a formula beside a side', () => {
    expect([{ var: 'endCm' }, { var: 'endCm', times: -1 }, { var: 'endCm', times: -0.5 }].map(placeText))
      .toEqual(['endCm', '\u2212endCm', '\u22120.5 \u00d7 endCm'])
  })
})
