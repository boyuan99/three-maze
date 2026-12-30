// The maze form: what it shows, what it says about values that do not fit, and what its button makes
// of the experiment.
import { describe, expect, it } from 'vitest'
import { createModel } from '../../../../../src/designer/app/model.ts'
import type { DesignerModel } from '../../../../../src/designer/app/model.ts'
import { readExperiment } from '../../../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../../../src/experiment/index.ts'
import { defaultValues, GENERATORS, generatorById, isOpen } from '../../../../../src/designer/generators/index.ts'
import type { GridCells, ParameterValues } from '../../../../../src/designer/generators/index.ts'
import { cellsBetween, paint, strokeAt } from '../../../../../src/designer/ui/start/cells.ts'
import { actionText, buildForm, startValues } from '../../../../../src/designer/ui/start/form.ts'
import { addMazeWorld, changeMaze, insertPart, newExperiment } from '../../../../../src/designer/ui/start/make.ts'
import { asKind } from '../../../../../src/designer/ui/start/swatches.ts'
import { memoryFiles } from '../../app/fakes.ts'

const tMaze = generatorById('tMaze'), corridor = generatorById('corridor'), radial = generatorById('radialArm')

function modelWith(file: ExperimentFile): DesignerModel {
  return createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after: () => () => {} })
}
/** The experiment a generator makes, opened as the start screen does it. */
function made(id: string, values: ParameterValues = defaultValues(generatorById(id))): DesignerModel {
  const generator = generatorById(id), { file, options } = newExperiment(generator, values, generator.build(values))
  const model = modelWith(file)
  model.create(file, options)
  return model
}

describe('the form', () => {
  it('has a drawing for every maze and part, and no message about usual values', () => {
    for (const generator of GENERATORS) {
      const form = buildForm(generator, defaultValues(generator))
      expect(form.drawing, generator.id).not.toBeNull()
      expect(form.messages, generator.id).toEqual({})
      expect(form.sections.flatMap(s => s.fields).length, generator.id).toBeGreaterThan(2)
    }
  })

  it('keeps what was typed and says what is used instead', () => {
    const values = { ...defaultValues(radial), hubSize: 5 }
    const form = buildForm(radial, values)
    expect(values.hubSize).toBe(5)
    expect(form.messages.hubSize![0]).toMatch(/do not fit.*2\d(?:\.\d+)? cm is used/)
    expect(form.scene).not.toBeNull()
  })

  it('shows only the fields that count', () => {
    const keys = (values: ParameterValues, withTask?: boolean) => buildForm(tMaze, values, { withTask }).sections.flatMap(s => s.fields.map(f => f.key))
    expect(keys(defaultValues(tMaze))).toContain('rewardMs')
    expect(keys({ ...defaultValues(tMaze), task: false })).not.toContain('rewardMs')
    // A world of an experiment that has a task keeps its goal zones, but not the task's own numbers
    expect(keys(defaultValues(tMaze), false)).toContain('goalLength')
    expect(keys(defaultValues(tMaze), false)).not.toContain('task')
  })

  it('takes over values from before and leaves out strange ones', () => {
    expect(startValues(tMaze, { stemLength: 55, nonsense: 1 })).toEqual({ ...defaultValues(tMaze), stemLength: 55 })
  })

  it('says what its button does', () => {
    expect(actionText('new', tMaze)).toBe('Create the T-maze')
    expect(actionText('new', radial)).toBe('Create the radial arm maze')
    expect(actionText('insert', corridor)).toBe('Insert at the pointer')
  })
})

describe('making', () => {
  it('starts an experiment that can be read, with its images', () => {
    const model = made('tMaze')
    expect(readExperiment(model.text()).file).not.toBeNull()
    expect(model.result.ok).toBe(true)
    expect(model.assets.pending.size).toBeGreaterThan(2)
    expect(model.regenerable?.generator).toBe('tMaze')
  })

  it('adds a maze as a world, in the unit of the file, and leaves the task alone', () => {
    const model = made('tMaze')
    model.doc.edit('mm', ({ file }) => { file.units.length = 'mm' }, { whole: true })
    const task = model.doc.file.task
    const generator = generatorById('linearTrack'), values = defaultValues(generator)
    const name = addMazeWorld(model, generator, values, generator.build(values))
    expect(name).toBe('linearTrack')
    expect(model.doc.worldId).toBe(name)
    expect(model.doc.file.task).toEqual(task)
    const wall = JSON.stringify(model.doc.world.objects)
    expect(wall).toContain('"height":100')
    expect(model.regenerable?.generator).toBe('linearTrack')
    model.doc.undo()
    expect(Object.keys(model.doc.file.worlds)).toEqual(['maze'])
  })

  it('gives an experiment without a task the task of the first maze', () => {
    const model = made('room')
    expect(model.doc.file.task).toBeUndefined()
    addMazeWorld(model, tMaze, defaultValues(tMaze), tMaze.build())
    expect(model.doc.file.task?.stateMachine.initial).toBe('choose')
  })

  it('inserts a part at a point, with free names and its materials', () => {
    const model = made('tMaze'), scene = corridor.build()
    insertPart(model, corridor, scene, [100, 0, 20])
    insertPart(model, corridor, scene, [150, 0, 20])
    const names = model.doc.world.objects.map(o => o.id)
    expect(names).toEqual(expect.arrayContaining(['corridor', 'corridor2']))
    expect((model.doc.world.objects.find(o => o.id === 'corridor') as { position: number[] }).position).toEqual([100, 0, 20])
    expect(model.doc.selection).toEqual(['object:corridor2'])
    expect(model.result.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    // The corridor's bars are the stem's: the same image is not brought again
    const images = Object.values(model.doc.world.textures!).map(t => t.image)
    expect(new Set(images).size).toBe(images.length)
  })

  it('changes a maze with its task, as one step, and remembers the values', () => {
    const model = made('radialArm'), values = { ...defaultValues(radial), arms: 5 }
    changeMaze(model, radial, values, radial.build(values))
    expect(Object.keys(model.doc.world.zones!)).toHaveLength(5)
    expect(Object.keys(model.doc.file.task!.variables!)).toHaveLength(5)
    expect(model.regenerable?.values).toMatchObject({ arms: 5 })
    model.doc.undo()
    expect(Object.keys(model.doc.world.zones!)).toHaveLength(8)
    expect(Object.keys(model.doc.file.task!.variables!)).toHaveLength(8)
  })

  it('leaves what the task reads in the world, by which rules tell the worlds apart', () => {
    const model = made('tMaze'), before = Object.keys(model.doc.world.objects).length
    model.doc.edit('A rule', ({ world }) => { world.taskParams = { world: 'maze' } })
    const values = { ...defaultValues(tMaze), stemLength: 60 }
    changeMaze(model, tMaze, values, tMaze.build(values))
    expect([model.doc.world.taskParams, model.regenerable?.values]).toEqual([{ world: 'maze' }, values])
    expect(Object.keys(model.doc.world.objects)).toHaveLength(before)
  })

  it('leaves a task that was changed by hand as it is', () => {
    const model = made('radialArm')
    model.doc.edit('end', ({ file }) => { file.task!.end = { maxTrials: 7 } })
    const values = { ...defaultValues(radial), armLength: 50 }
    changeMaze(model, radial, values, radial.build(values))
    expect(model.doc.file.task!.end).toEqual({ maxTrials: 7 })
  })
})

describe('painting cells', () => {
  const grid: GridCells = { rows: ['..#', '###', '...'], start: [0, 2], goal: [0, 0] }

  it('goes on as it began, without gaps', () => {
    expect(strokeAt(grid, [2, 0])).toBe('open')
    expect(strokeAt(grid, [1, 0])).toBe('close')
    expect(strokeAt(grid, [0, 2])).toBe('start')
    expect(cellsBetween([0, 1], [2, 1])).toEqual([[0, 1], [1, 1], [2, 1]])
    expect(paint(grid, 'open', [0, 1], [2, 1]).rows).toEqual(['..#', '...', '...'])
    expect(paint(grid, 'close', [0, 2], [2, 2]).rows[2]).toBe('.##')
  })

  it('moves the start and the goal, but not onto each other', () => {
    expect(paint(grid, 'start', [0, 2], [2, 2]).start).toEqual([2, 2])
    expect(paint(grid, 'goal', [0, 0], [0, 2])).toBe(grid)
    expect(isOpen(paint(grid, 'goal', [0, 0], [2, 0]), 2, 0)).toBe(true)
  })
})

describe('another kind of pattern', () => {
  const colors: [string, string] = ['#102030', '#d0e0f0']

  it('keeps the colours and the numbers that mean the same', () => {
    const grating = { kind: 'grating', period: 6, orientation: 45, colors } as const
    expect(asKind(grating, 'stripes')).toMatchObject({ kind: 'stripes', period: 6, orientation: 45, duty: 0.5, colors })
    expect(asKind(grating, 'plain')).toEqual({ kind: 'plain', color: '#102030' })
    expect(asKind(grating, 'grating')).toBe(grating)
  })

  it('does not take the tile of scattered dots for a period', () => {
    const dots = { kind: 'dots', period: 30, diameter: 2, coverage: 0.3, seed: 7, colors } as const
    expect(asKind(dots, 'grating')).toMatchObject({ period: 4, orientation: 90 })
    expect(asKind(dots, 'noise')).toMatchObject({ period: 30, seed: 7 })
  })

  it('makes a pattern in black and white of a plain surface that has only one colour', () => {
    const checker = asKind({ kind: 'plain', color: '#808080' }, 'checker')
    expect(checker).toMatchObject({ kind: 'checker', period: 10, colors: ['#000000', '#ffffff'] })
  })
})
