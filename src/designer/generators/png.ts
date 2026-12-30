// PNG files for the pattern textures (./tiles.ts), written by the designer itself so that one
// pattern gives the same bytes in Node, in Electron and in a browser, and next year too: a texture's
// SHA-256 is part of the compiled experiment (ADR-0005 F9), and a canvas's own encoder may change
// with every Chromium.
//
// Indexed colour with 1, 2, 4 or 8 bits per pixel, no row filters, and one deflate block with fixed
// Huffman codes and matches (RFC 1950, 1951; PNG third edition). Tiles are mostly runs and repeated
// rows, so this is enough: a grating of 256 x 256 pixels takes some 300 bytes.
import type { PatternImage } from './tiles.ts'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

// ---- checksums ----

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb8_8320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffff_ffff
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffff_ffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  return b * 65536 + a
}

// ---- deflate ----

/** Match lengths and distances: the smallest value of each code and its number of extra bits. */
const LENGTHS = [
  [3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0], [10, 0], [11, 1], [13, 1], [15, 1], [17, 1],
  [19, 2], [23, 2], [27, 2], [31, 2], [35, 3], [43, 3], [51, 3], [59, 3], [67, 4], [83, 4], [99, 4], [115, 4],
  [131, 5], [163, 5], [195, 5], [227, 5], [258, 0],
] as const
const DISTANCES = Array.from({ length: 30 }, (_, code): [number, number] => {
  if (code < 4) return [code + 1, 0]
  const extra = (code >> 1) - 1
  return [((2 + (code & 1)) << extra) + 1, extra]
})
const MAX_MATCH = 258
const WINDOW = 32768
/** Earlier places with the same three bytes that are compared before the longest match is taken. */
const CHAIN = 48

/** The last entry of a table of codes whose smallest value does not exceed `value`. */
function codeFor(table: ReadonlyArray<readonly [number, number]>, value: number): number {
  let code = table.length - 1
  while (table[code]![0] > value) code--
  return code
}

/** `bytes` as one deflate block with the fixed Huffman codes. */
function deflate(bytes: Uint8Array): Uint8Array {
  let out = new Uint8Array(1024)
  let used = 0
  let pending = 0, count = 0
  /** `size` bits, the lowest first. */
  const bits = (value: number, size: number) => {
    pending |= value << count
    count += size
    while (count >= 8) {
      if (used === out.length) {
        const more = new Uint8Array(2 * out.length)
        more.set(out)
        out = more
      }
      out[used++] = pending & 0xff
      pending >>>= 8
      count -= 8
    }
  }
  /** A Huffman code, whose highest bit goes first. */
  const code = (value: number, size: number) => {
    let reversed = 0
    for (let i = 0; i < size; i++) reversed |= ((value >> i) & 1) << (size - 1 - i)
    bits(reversed, size)
  }
  const symbol = (v: number) => {
    if (v < 144) code(0x30 + v, 8)
    else if (v < 256) code(0x190 + v - 144, 9)
    else if (v < 280) code(v - 256, 7)
    else code(0xc0 + v - 280, 8)
  }

  bits(1, 1) // the last block
  bits(1, 2) // with the fixed codes
  const n = bytes.length
  const head = new Int32Array(1 << 15).fill(-1)
  const earlier = new Int32Array(n).fill(-1)
  const hash = (i: number) => ((bytes[i]! << 10) ^ (bytes[i + 1]! << 5) ^ bytes[i + 2]!) & 0x7fff
  const enter = (i: number) => {
    if (i + 2 >= n) return
    const h = hash(i)
    earlier[i] = head[h]!
    head[h] = i
  }
  for (let i = 0; i < n;) {
    let best = 2, distance = 0
    if (i + 2 < n) {
      const most = Math.min(MAX_MATCH, n - i)
      let from = head[hash(i)]!
      for (let tries = CHAIN; tries > 0 && from >= 0 && i - from <= WINDOW && best < most; tries--) {
        let length = 0
        while (length < most && bytes[from + length] === bytes[i + length]) length++
        if (length > best) [best, distance] = [length, i - from]
        from = earlier[from]!
      }
    }
    if (distance === 0) {
      symbol(bytes[i]!)
      enter(i++)
      continue
    }
    const l = codeFor(LENGTHS, best), d = codeFor(DISTANCES, distance)
    symbol(257 + l)
    bits(best - LENGTHS[l]![0], LENGTHS[l]![1])
    code(d, 5)
    bits(distance - DISTANCES[d]![0], DISTANCES[d]![1])
    for (const end = i + best; i < end; i++) enter(i)
  }
  symbol(256)
  if (count > 0) bits(0, 8 - count)
  return out.subarray(0, used)
}

// ---- the file ----

const concat = (parts: ArrayLike<number>[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const uint32 = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
const ascii = (text: string) => Array.from(text, ch => ch.charCodeAt(0))

function chunk(type: string, data: ArrayLike<number>): Uint8Array {
  const body = concat([ascii(type), data])
  return concat([uint32(data.length), body, uint32(crc32(body))])
}

/**
 * The PNG file of a tile, always the same bytes for the same image and texts. `texts` are remarks
 * kept in the file under a keyword (tEXt), in ASCII.
 */
export function encodePng(
  image: Pick<PatternImage, 'width' | 'height' | 'palette' | 'pixels'>, texts: Record<string, string> = {},
): Uint8Array {
  const { width, height, palette, pixels } = image
  if (pixels.length !== width * height) {
    throw new RangeError(`${width} x ${height} pixels need ${width * height} entries (got ${pixels.length})`)
  }
  if (palette.length < 1 || palette.length > 256) {
    throw new RangeError(`a palette has 1 to 256 colours (got ${palette.length})`)
  }
  const depth = [1, 2, 4, 8].find(bits => palette.length <= 2 ** bits)!
  const stride = 1 + Math.ceil((width * depth) / 8)
  const rows = new Uint8Array(stride * height) // each row starts with 0: no filter
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bit = x * depth
      rows[y * stride + 1 + (bit >> 3)]! |= pixels[y * width + x]! << (8 - depth - (bit & 7))
    }
  }
  return concat([
    SIGNATURE,
    chunk('IHDR', [...uint32(width), ...uint32(height), depth, 3, 0, 0, 0]),
    chunk('sRGB', [0]),
    chunk('PLTE', palette.flat()),
    ...Object.entries(texts).map(([keyword, text]) => chunk('tEXt', [...ascii(keyword), 0, ...ascii(text)])),
    // zlib: deflate with a 32 K window, no dictionary, then the checksum of the rows
    chunk('IDAT', concat([[0x78, 0x01], deflate(rows), uint32(adler32(rows))])),
    chunk('IEND', []),
  ])
}

/** The remark a PNG file holds under a keyword (tEXt), or null. */
export function pngText(bytes: Uint8Array, keyword: string): string | null {
  if (!SIGNATURE.every((byte, i) => bytes[i] === byte)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  for (let at = SIGNATURE.length; at + 12 <= bytes.length;) {
    const end = at + 8 + view.getUint32(at)
    if (end + 4 > bytes.length) return null
    if (text(at + 4, at + 8) === 'tEXt') {
      const zero = bytes.indexOf(0, at + 8)
      if (zero < end && text(at + 8, zero) === keyword) return text(zero + 1, end)
    }
    at = end + 4
  }
  return null
}
