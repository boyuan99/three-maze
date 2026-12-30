// The generators as plates of an atlas: their plans with the values they start from, made once, after
// the page that shows them has appeared.
import { shallowRef } from 'vue'
import type { ShallowRef } from 'vue'
import { experimentOf, GENERATORS } from '../../generators/index.ts'
import type { Generator } from '../../generators/index.ts'
import { sizeText } from './designs.ts'
import { drawingOf } from './plans.ts'
import type { Plate } from './plans.ts'

interface MazePlate extends Plate {
  generator: Generator
  /** The size of its floor, between the walls: '90 × 110 cm'. */
  size: string
}

const kinds = { maze: shallowRef<readonly MazePlate[]>([]), part: shallowRef<readonly MazePlate[]>([]) }

function draw(kind: 'maze' | 'part'): MazePlate[] {
  return GENERATORS.filter(generator => generator.kind === kind).flatMap((generator): MazePlate[] => {
    const drawing = drawingOf(experimentOf(generator.build(), { title: generator.title }))
    if (!drawing) return []
    const [width = 0, depth = 0] = drawing.dimensions.filter(({ overall }) => overall).map(({ length }) => length)
    return [{ id: generator.id, generator, drawing, size: sizeText([width, depth]) }]
  })
}

/** The plates of all mazes or all parts; empty until they are drawn. */
export function usePlates(kind: 'maze' | 'part'): ShallowRef<readonly MazePlate[]> {
  const plates = kinds[kind]
  if (!plates.value.length) setTimeout(() => { if (!plates.value.length) plates.value = draw(kind) }, 0)
  return plates
}
