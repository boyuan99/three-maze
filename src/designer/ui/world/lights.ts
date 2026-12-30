// What the data sheet of a light changes in the file, and how strong a light has to be. Its intensity is
// three.js's: what a white matt surface needs to look as white as an unlit one is pi for light from
// everywhere and for the sun, but for a lamp pi times its distance in cm, squared. So a figure alone says
// nothing: 3 is bright daylight for a sun and nothing at all for a lamp.
import { DEFAULTS } from '../../../compiler/compileExperiment.ts'
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { LengthUnit, Light, Vec3 } from '../../../experiment/types.ts'
import { sizeIn } from '../../core/numbers.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import type { Scope } from '../../core/tree.ts'

export const LIGHT_KINDS = [
  { value: 'ambient', label: 'Ambient', tip: 'The same light from everywhere, without shades' },
  { value: 'directional', label: 'Sun', tip: 'Parallel light from one side' },
  { value: 'point', label: 'Lamp', tip: 'Light from one point, weaker with distance' },
] as const satisfies ReadonlyArray<{ value: Light['type'], label: string, tip: string }>

/** Changes one light of a draft; a change may also return another light for its place. */
export function writeLight({ world }: Scope, ref: Ref, change: (light: Light) => Light | void): void {
  const at = Number(parseRef(ref).id), light = world.lights?.[at]
  if (!light) return
  const next = change(light) ?? light
  // The defaults are left out, as everywhere in the file
  if (next.color === '#ffffff') delete next.color
  if (next.intensity === 1) delete next.intensity
  world.lights![at] = next
}

/** Changes a light if it is of a kind; nothing happens to the others. */
export function ofKind<K extends Light['type'], V>(type: K, change: (light: Extract<Light, { type: K }>, value: V) => void) {
  return (light: Light, value: V): void => {
    if (light.type === type) change(light as Extract<Light, { type: K }>, value)
  }
}

/** The distance a lamp lights: down to the floor, cm. */
const heightOf = (light: Light, unit: LengthUnit) => light.type === 'ambient' ? 0 : Math.max(1, toCm(light.position[1], unit))

/** The intensity that lights a white matt surface facing the light fully; of a lamp: the floor under it. */
export const fullIntensity = (light: Light, unit: LengthUnit): number =>
  light.type === 'point' ? Math.PI * heightOf(light, unit) ** (light.decay ?? DEFAULTS.decay) : Math.PI

const rounded = (value: number) => Number(value.toPrecision(3))

/** How far a field for the intensity steps: some thirty steps to the full light, a round number each. */
export function intensityStep(light: Light, unit: LengthUnit): number {
  const wanted = fullIntensity(light, unit) / 30, tens = 10 ** Math.floor(Math.log10(wanted))
  return rounded([5, 2, 1].find(times => times * tens <= wanted)! * tens)
}

/** What the figure of the intensity means for this light, in a sentence. */
export function intensityWords(light: Light, unit: LengthUnit): string {
  const full = formatNumber(rounded(fullIntensity(light, unit)))
  switch (light.type) {
    case 'ambient': return `${full} lights white matt surfaces fully`
    case 'directional': return `${full} lights a white matt surface that faces the sun fully`
    case 'point': {
      const height = `${sizeIn(unit, fromCm(heightOf(light, unit), unit))} ${unit}`
      const farther = (light.decay ?? DEFAULTS.decay) === 2 ? '; from twice the height it takes four times as much' : ''
      return `${full} lights a white matt floor ${height} below it fully${farther}`
    }
  }
}

/** The light as one of another kind, in the same place and as bright, with what it can keep. */
export function lightAs(light: Light, type: Light['type'], unit: LengthUnit): Light {
  if (light.type === type) return light
  const position: Vec3 = light.type === 'ambient' ? [0, fromCm(100, unit), 0] : light.position
  const next: Light = type === 'ambient' ? { type } : { type, position }
  if (light.color !== undefined) next.color = light.color
  const share = (light.intensity ?? DEFAULTS.intensity) / fullIntensity(light, unit)
  const intensity = rounded(share * fullIntensity(next, unit))
  if (intensity !== DEFAULTS.intensity) next.intensity = intensity
  return next
}
