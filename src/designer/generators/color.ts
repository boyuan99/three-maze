// sRGB display values and the light they stand for (IEC 61966-2-1), for pattern textures: contrast,
// means and soft edges are computed in linear light, because that is what a screen adds up and what
// Michelson contrast is defined on. The renderer decodes a texture as sRGB (owner decision D7 a), so
// the light computed here is what a screen that follows sRGB shows; another screen's curve belongs to
// the rig (ADR-0005 F2). Half of white's light is the display value #bcbcbc, not #808080.
import type { Color } from '../../experiment/types.ts'

/** Red, green and blue: display values from 0 to 255, or shares of full light from 0 to 1. */
export type Rgb = [number, number, number]

const COLOR = /^#[0-9a-f]{6}$/i

export const isColor = (value: unknown): value is Color => typeof value === 'string' && COLOR.test(value)

/** The display values of '#rrggbb'. */
export function parseColor(color: Color): Rgb {
  if (!isColor(color)) throw new TypeError(`a colour is "#rrggbb" (got ${JSON.stringify(color)})`)
  return [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16)) as Rgb
}

/** '#rrggbb' in small letters. */
export function formatColor(rgb: Readonly<Rgb>): Color {
  return `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

/** A display value (0 to 255) as a share of full light (0 to 1). */
export function toLight(value: number): number {
  const v = value / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

/** A share of full light as a display value, 0 to 255, not rounded. */
export function toDisplay(light: number): number {
  const l = Math.min(1, Math.max(0, light))
  return 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)
}

export const lightOf = (color: Color): Rgb => parseColor(color).map(toLight) as Rgb
export const colorOf = (light: Readonly<Rgb>): Color => formatColor(light.map(toDisplay) as Rgb)

/** What linear red, green and blue count for an eye: together 1, the light of white. */
export type Weights = Readonly<Rgb>
export const weighed = (light: Readonly<Rgb>, weights: Weights): number =>
  light.reduce((sum, value, i) => sum + value * weights[i]!, 0)

/** For a person: the weights of sRGB's primaries. */
export const PERSON: Weights = [0.2126, 0.7152, 0.0722]
/** Relative luminance, 0 (black) to 1 (white). */
export const luminance = (color: Color): number => weighed(lightOf(color), PERSON)

/**
 * For a mouse or a rat in front of a display. Their cones are for light of about 360 and 510 nm, and none is for red
 * (Jacobs, Williams & Fenwick 2004, doi:10.1016/j.visres.2004.01.016; Jacobs, Fenwick & Williams 2001,
 * doi:10.1242/jeb.204.14.2439). A usual display gives no light near the first (Franke et al. 2019,
 * doi:10.7554/eLife.48779), so one sum is left, and how much green and blue count in it depends on the display. Here are
 * two that differ widely: one lit by white LEDs, whose blue is strong, and one that makes white of as many quanta near
 * 610, 530 and 450 nm each. Worked out from the curve of the pigment, not measured.
 */
export const DISPLAYS = {
  whiteLeds: [0.01, 0.43, 0.56], evenWhite: [0.02, 0.65, 0.33],
} as const satisfies Record<string, Weights>
export type Display = keyof typeof DISPLAYS

/** The display values of a mixture in linear light: `share` of b, the rest of a. */
export function mixDisplay(a: Readonly<Rgb>, b: Readonly<Rgb>, share: number): Rgb {
  return [0, 1, 2].map(i => Math.round(toDisplay(a[i]! + (b[i]! - a[i]!) * share))) as Rgb
}
