// What somebody has weighed: how much water a pulse gives, for the calibration of a rig file (docs/rig-file-v1.md, The valve). Plain functions.
import { long } from '../rest/onRig.ts'

export interface Point {
  /** The output or the port of the valve: the points of another one say nothing of it */
  of: string
  ms: number
  /** What one pulse gave, microlitres */
  ul: number
  /** ... by so many mg of water after so many pulses */
  mg: number
  pulses: number
  /** YYYY-MM-DD */
  date: string
}
/** One as the table has it. `why`: what speaks against it, '' if nothing does; with that no rig file takes it. `off`: how far it lies from the straight line through
 *  all those against which nothing speaks, microlitres; null for fewer than three. `isFar`: by more than a tenth */
export interface PointRow { point: Point, off: number | null, isFar: boolean, why: string }

/** 1 mg of water is 1 \u00b5l. In whole nanolitres, more than any valve is good for */
export const perPulse = (mg: number, pulses: number): number => Math.round(1000 * mg / pulses) / 1000
export function dateOf(at: number): string {
  const date = new Date(at), two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The straight line that lies nearest to all of them; null as long as fewer than three lengths were measured, through two of which any goes */
function lineThrough(points: readonly Point[]): ((ms: number) => number) | null {
  if (new Set(points.map(({ ms }) => ms)).size < 3) return null
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length, x = mean(points.map(({ ms }) => ms)), y = mean(points.map(({ ul }) => ul))
  const slope = points.reduce((sum, { ms, ul }) => sum + (ms - x) * (ul - y), 0) / points.reduce((sum, { ms }) => sum + (ms - x) ** 2, 0)
  return ms => y + slope * (ms - x)
}

/** The shortest pulse first. A valve gives more water the longer it is open: a point that says something else was weighed wrong, or the one before it was */
export function rowsOf(points: readonly Point[]): PointRow[] {
  const inOrder = [...points].sort((a, b) => a.ms - b.ms), whyNot = (point: Point, i: number): string => {
    const shorter = inOrder.slice(0, i), more = shorter.filter(({ ms }) => ms < point.ms).find(({ ul }) => ul >= point.ul)
    return shorter.some(({ ms }) => ms === point.ms) ? `${long(point.ms)} twice: keep one of the two` : more ? `${long(more.ms)} gave ${more.ul > point.ul ? 'more' : 'as much'}: weigh both again` : ''
  }
  const whys = inOrder.map(whyNot), line = lineThrough(inOrder.filter((_, i) => !whys[i]))
  return inOrder.map((point, i) => {
    const off = line && point.ul - line(point.ms)
    return { point, off, isFar: off !== null && Math.abs(off) > point.ul / 10, why: whys[i]! }
  })
}

/** For `calibration` of a rig file: the entry of its valve, whose device is called so there. null if there is nothing, or something that no rig file takes */
export function entryFor(rows: readonly PointRow[], device: string): string | null {
  if (!rows.length || rows.some(({ why }) => why)) return null
  const points = rows.map(({ point }) => point), counts = points.map(({ pulses }) => pulses), least = Math.min(...counts), most = Math.max(...counts)
  return [
    `"${device}": {`, `  "points": [${points.map(({ ms, ul }) => `[${ms}, ${ul}]`).join(', ')}],`, `  "date": "${points.map(({ date }) => date).sort().at(-1)}",`,
    `  "note": "${least === most ? `${most} pulses each` : `${least} to ${most} pulses each`}, weighed with the valve test"`, '}'
  ].join('\n')
}
