// Colours as the file writes them ('#rrggbb', ADR-0005 F6) and as people choose them: by hue, strength and
// brightness, or a grey by the light it gives. sRGB values are not proportional to light: '#808080' gives
// 22 % of white's, not 50 % (src/designer/generators/color.ts, which has the arithmetic).
import { colorOf, formatColor, parseColor } from '../generators/color.ts'
import type { Rgb } from '../generators/color.ts'

export interface Hsv {
  /** 0-360 */
  h: number
  /** 0-1 */
  s: number
  v: number
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i

/** '#rrggbb' of what a person typed ('#abc', 'ABCDEF'), or null. */
export function readHex(text: string): string | null {
  const match = HEX.exec(text.trim())
  if (!match) return null
  const digits = match[1]!.toLowerCase()
  return `#${digits.length === 3 ? [...digits].map(d => d + d).join('') : digits}`
}

export function hsvOf(hex: string): Hsv {
  const [r, g, b] = parseColor(hex).map(value => value / 255) as Rgb
  const v = Math.max(r, g, b)
  const range = v - Math.min(r, g, b)
  const h = !range ? 0 : v === r ? ((g - b) / range + 6) % 6 : v === g ? (b - r) / range + 2 : (r - g) / range + 4
  return { h: h * 60, s: v ? range / v : 0, v }
}

export function hexOfHsv({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return formatColor([5, 3, 1].map(n => 255 * channel(n)) as Rgb)
}

/** The grey that gives a share of white's light. */
export const greyOfLight = (light: number): string => colorOf([light, light, light])
