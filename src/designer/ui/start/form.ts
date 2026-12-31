// A generator's parameters as a form: what a person typed stays as it is, what the generator makes of
// it (a hub widened so that its arms fit) is said at the field concerned, and the maze is built anew
// from it with every change. Nothing here knows Vue; ./MazeForm.vue draws it.
import type { ExperimentFile } from '../../../experiment/types.ts'
import type { PlanDrawing } from '../../analysis/index.ts'
import { reasonOf } from '../../core/words.ts'
import { checkParameters, defaultValues, isVisible } from '../../generators/index.ts'
import type { GeneratedScene, Generator, ParameterSpec, ParameterValues } from '../../generators/index.ts'
import { drawingOfScene } from './plans.ts'

/** What the made maze is for: a new experiment, another world of this one, a part of this world, or the world it was made for. */
export type Purpose = 'new' | 'world' | 'insert' | 'change'

export interface MazeForm {
  /** The parameters that count now, under their headings. */
  sections: Array<{ title: string, fields: ParameterSpec[] }>
  /** What was corrected or is still to be put right, by parameter. */
  messages: Record<string, string[]>
  scene: GeneratedScene | null
  drawing: PlanDrawing | null
  /** What the author should know about the maze as a whole. */
  notes: string[]
}

/** Complete values: the given ones, with the generator's own where one is missing. */
export function startValues(generator: Generator, given: Readonly<Record<string, unknown>> = {}): ParameterValues {
  const values: Record<string, unknown> = defaultValues(generator)
  for (const { key } of generator.parameters) if (Object.hasOwn(given, key)) values[key] = structuredClone(given[key])
  return values as ParameterValues
}

/**
 * The form for the values typed so far. Not `withTask`: the maze becomes a world of an experiment that
 * has a task of its own, so this one's is not used and its fields would promise what does not happen.
 */
export function buildForm(
  generator: Generator, values: ParameterValues, { withTask = true }: { withTask?: boolean } = {},
): MazeForm {
  const { values: used, messages: found } = checkParameters(generator, values)
  const messages: Record<string, string[]> = {}
  for (const { key, message } of found) (messages[key] ??= []).push(message)
  const sections: MazeForm['sections'] = []
  for (const spec of generator.parameters) {
    if (!isVisible(spec, used) || (!withTask && dependsOnTask(spec))) continue
    let section = sections.find(s => s.title === spec.section)
    if (!section) sections.push(section = { title: spec.section, fields: [] })
    section.fields.push(spec)
  }
  try {
    const scene = generator.build(values)
    return { sections, messages, scene, drawing: drawingOfScene(scene, generator.title), notes: scene.notes }
  } catch (error) {
    return { sections, messages, scene: null, drawing: null, notes: [`No maze can be made of these values: ${reasonOf(error)}.`] }
  }
}

const dependsOnTask = ({ key, visibleWhen }: ParameterSpec): boolean =>
  key === 'task' || !!visibleWhen?.some(condition => condition.key === 'task')

/** Whether a generator comes with a task at all. */
export const hasTask = (generator: Generator): boolean => generator.parameters.some(({ key }) => key === 'task')

/** 'the T-maze', 'the linear track': a title inside a sentence. */
const inSentence = (title: string): string => /^[A-Z]-/.test(title) ? title : title.charAt(0).toLowerCase() + title.slice(1)

/** What the button of the form says: what it does. */
export function actionText(purpose: Purpose, generator: Generator): string {
  const name = inSentence(generator.title)
  switch (purpose) {
    case 'new': return `Create the ${name}`
    case 'world': return 'Add it as a world'
    case 'insert': return 'Insert at the pointer'
    case 'change': return 'Change the maze'
  }
}

/** The experiment's task still is the one the generator made from the values before, so it may be made anew with the maze. */
export function taskIsGenerated(file: ExperimentFile, generator: Generator, before: ParameterValues): boolean {
  try {
    return JSON.stringify(generator.build(before).task ?? null) === JSON.stringify(file.task ?? null)
  } catch {
    return false
  }
}

/** How a number of a parameter is written: its unit, and how fine its steps are. */
export function unitOf(spec: ParameterSpec): string {
  switch (spec.type) {
    case 'length': return 'cm'
    case 'angle': return '\u00b0'
    case 'integer': return spec.unit ?? '\u00a0' // keeps the figures of all rows in one column
    default: return ''
  }
}

/** Fields that need the whole width of the form. */
export const isTall = (spec: ParameterSpec): boolean => spec.type === 'segments' || spec.type === 'cells'
