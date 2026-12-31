// Repairs the checks leave to the person because there is more than one way (src/designer/analysis/lints.ts
// offers one only where it is the only one), but that a data sheet can offer beside the thing itself,
// where one sees what it does.
import { fromCm } from '../../../compiler/units.ts'
import type { Problem } from '../../app/model.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import type { DesignerUi } from '../context.ts'
import { read, thingOf, write } from './things.ts'

export interface Repair {
  label: string
  run(): void
}

/** The thinner of the two sides a zone can be crossed along. */
export const thinSide = (width: number, depth: number): 'width' | 'depth' => width <= depth ? 'width' : 'depth'

export function repairFor({ model, isLocked, scope }: Pick<DesignerUi, 'model' | 'isLocked' | 'scope'>, { code, ref, world }: Problem): Repair | null {
  // TM412: a fast animal can pass the zone between two samples. It is made as deep as the animal runs
  // in that time, its middle where it is
  if (code !== 'TM412' || !ref || isLocked(ref) || world !== scope.value.worldId) return null
  const zone = thingOf(scope.value, ref)
  if (!zone) return null
  const side = thinSide(read(zone, 'width') ?? 0, read(zone, 'depth') ?? 0)
  const { unit } = scope.value, least = fromCm(Number(model.rig.thinnestZone.toPrecision(4)), unit)
  // Else the remark is about a fall through its height
  if ((read(zone, side) ?? 0) >= least) return null
  return {
    label: `Make it ${formatNumber(least, 5)} ${unit} deep`,
    run: () => { model.doc.edit(`Make ${zone.id} deeper`, draft => write(draft, [ref], side, least)) },
  }
}
