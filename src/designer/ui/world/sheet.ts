// What every data sheet of the World workspace works with: the things it is about, their figures and
// how a field changes them. One composable for one thing and for many, so that '10 cm high' is read
// and written the same way on every sheet.
import { computed } from 'vue'
import type { ComputedRef } from 'vue'
import type { LengthUnit } from '../../../experiment/types.ts'
import type { Problem } from '../../app/model.ts'
import { IDENTITY } from '../../core/geometry.ts'
import type { Ref } from '../../core/refs.ts'
import { shapesOf } from '../../core/tree.ts'
import { useDesigner } from '../context.ts'
import type { DesignerUi } from '../context.ts'
import { useEdit } from '../edit.ts'
import type { Edit, FieldListeners } from '../edit.ts'
import { insideOf } from './lines.ts'
import { nameOf } from './names.ts'
import { commonOf, thingsOf, write } from './things.ts'
import type { Measure, Thing } from './things.ts'

export interface Sheet {
  ui: DesignerUi
  edit: Edit
  refs: ComputedRef<readonly Ref[]>
  things: ComputedRef<Thing[]>
  unit: ComputedRef<LengthUnit>
  /** Something of it is locked: nothing of its place and size can be changed. */
  locked: ComputedRef<boolean>
  /** 'stemLeft', or '3 walls'. */
  named: ComputedRef<string>
  /** A word beside figures that are not those of the file, because a group around the thing is moved or turned. */
  frame: ComputedRef<string>
  remarks: ComputedRef<Remark[]>
  /** The shapes among them and in them, which have a surface. */
  shapes: ComputedRef<Ref[]>
  /** A figure all of the things have in common, or null where they differ. */
  figure(measure: Measure): number | null
  /** The same for a drawing, which needs one in any case. */
  drawn(measure: Measure): number
  /** For a field that shows that figure. */
  field(what: string, measure: Measure): FieldListeners<number>
}

export function useSheet(refs: () => readonly Ref[]): Sheet {
  const ui = useDesigner()
  const edit = useEdit()
  const asked = computed(refs)
  const things = computed(() => thingsOf(ui.scope.value, asked.value))
  const named = computed(() => nameOf(things.value))
  const isElsewhere = ({ frame }: Thing) => frame.origin.some(v => v !== 0) || frame.matrix.some((v, i) => v !== IDENTITY[i])
  return {
    ui, edit, things, named, refs: asked,
    unit: computed(() => ui.scope.value.unit),
    locked: computed(() => asked.value.some(ui.isLocked)),
    frame: computed(() => things.value.some(isElsewhere) ? 'in the world, not in its group' : ''),
    remarks: computed(() => remarksAbout(ui, things.value, asked.value)),
    shapes: computed(() => things.value.flatMap(({ node }) => node ? shapesOf(node) : []).map((node): Ref => `object:${node.id}`)),
    figure: measure => commonOf(things.value, measure),
    drawn: measure => commonOf(things.value, measure) || 1,
    field: (what, measure) => edit.field<number>(`${what} of ${named.value}`, (draft, value) => write(draft, asked.value, measure, value)),
  }
}

/** A remark of the checks with the number it has everywhere else. */
export interface Remark {
  number: number
  problem: Problem
}

/** What the checks say about some things, worst first; about a group also what they say of anything in it. */
export function remarksAbout(ui: DesignerUi, things: readonly Thing[], refs: readonly Ref[]): Remark[] {
  const wanted = new Set<Ref>(refs)
  for (const { node } of things) if (node) for (const ref of insideOf(node)) wanted.add(ref)
  const here = ({ ref, world }: Problem) => ref !== null && wanted.has(ref) && (world === null || world === ui.worldId.value)
  return ui.problems.value.flatMap((problem, i) => here(problem) ? [{ number: i + 1, problem }] : [])
}
