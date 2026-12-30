// Patterns as the maze form shows and changes them: small pictures of the wall, drawn from the pattern's
// own image once and kept, at one scale for all, so that a coarse grating looks coarse beside a fine
// one; their short names; and the same surface with another kind of pattern.
import { patternColors, patternKind, patternName, patternPeriod, renderPattern } from '../../generators/index.ts'
import type { PatternName, PatternSpec } from '../../generators/index.ts'
import { formatNumber } from '../../../ui/numbers.ts'
import { keepLast } from '../look/tiles.ts'

const urls = keepLast<string>(200)
function urlOf(pattern: PatternSpec): string {
  const image = renderPattern(pattern)
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
  const pen = canvas.getContext('2d')!
  const data = pen.createImageData(image.width, image.height)
  const words = new Uint32Array(data.data.buffer)
  // Little-endian RGBA, as every machine this runs on
  const colors = image.palette.map(([r, g, b]) => (255 << 24 | b << 16 | g << 8 | r) >>> 0)
  for (let i = 0; i < words.length; i++) words[i] = colors[image.pixels[i]!]!
  pen.putImageData(data, 0, 0)
  return canvas.toDataURL()
}

/** The background of a swatch in which a centimetre of wall takes `scale` px. */
export function swatchStyle(pattern: PatternSpec, scale = 3): Record<string, string> {
  if (pattern.kind === 'plain') return { background: pattern.color }
  const [across, up] = patternPeriod(pattern)!, url = urls(patternName(pattern), () => urlOf(pattern))
  return { backgroundImage: `url("${url}")`, backgroundSize: `${across * scale}px ${up * scale}px`, backgroundPosition: '0 100%' }
}

/**
 * The surface with another kind of pattern: its colours, and every number that both kinds have under
 * one name. A period stays a period, but does not become the tile in which dots are scattered.
 */
export function asKind(pattern: PatternSpec, name: PatternName): PatternSpec {
  if (pattern.kind === name) return pattern
  const [ground, figure] = patternColors(pattern)
  if (name === 'plain') return { kind: 'plain', color: ground === '#000000' || ground === '#ffffff' ? '#adadad' : ground }
  const own = pattern as unknown as Record<string, unknown>
  const labels = new Map(patternKind(pattern.kind).fields.map(({ key, label }) => [key, label]))
  const numbers = Object.fromEntries(patternKind(name).fields.map(({ key, label, default: usual }) =>
    [key, labels.get(key) === label ? own[key] ?? usual : usual]))
  const colors = ground === figure ? ['#000000', '#ffffff'] : [ground, figure]
  return { kind: name, ...numbers, colors } as unknown as PatternSpec
}

/** The kind and its size, for a line where the swatch already shows the rest: 'Grating, 4 cm'. */
export function shortTitle(pattern: PatternSpec): string {
  const { title } = patternKind(pattern.kind)
  switch (pattern.kind) {
    case 'plain': return title
    case 'dots': return `${title}, ${formatNumber(pattern.diameter, 2)} cm`
    case 'noise': return `${title}, ${formatNumber(pattern.grain, 2)} cm`
    default: return `${title}, ${formatNumber(pattern.period, 2)} cm`
  }
}
