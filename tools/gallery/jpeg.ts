// The brightness in a JPEG file, as the browser of the program reads it: the values 0 to 255 of a grey photograph or
// drawing. Node has no reader for images, and a design has to give the same bytes on every PC, so that a canvas cannot
// do it (./designs/_v03.ts, which needs it for the pattern of the mazes of v0.3).
//
// It reads the baseline files (ITU-T T.81, "Baseline DCT") that nearly every program writes, without restart markers.
// The browser's decoder, libjpeg-turbo, rounds in whole numbers, and so does this, step by step (its jidctint.c): not
// one value is another. test/frontend/designer/gallery/v03Look.test.ts holds it to what Chromium made of the pattern.

/** The place in a block of 8 x 8 of the coefficients, in the order in which they are written */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]

/** What a Huffman code stands for, by its length and its value: 65536 * length + code */
type Codes = Map<number, number>

/** `across` and `down`: how many blocks of it are written together; `scale`: which table of scales it has */
interface Component { across: number, down: number, scale: number, dc: Codes, ac: Codes, last: number }

/** Eight values of the inverse transform, `step` apart from `at` on, in place; `shift` with the rounding of the pass */
function transform(b: Int32Array, at: number, step: number, shift: number): void {
  const [c0, c1, c2, c3, c4, c5, c6, c7] = [0, 1, 2, 3, 4, 5, 6, 7].map(i => b[at + i * step]!) as
    [number, number, number, number, number, number, number, number]
  const turned = (c2 + c6) * 4433, low = turned - c6 * 15137, high = turned + c2 * 6270
  const sum = (c0 + c4) * 8192, difference = (c0 - c4) * 8192
  const even = [sum + high, difference + low, difference - low, sum - high]
  const all = (c7 + c3 + c5 + c1) * 9633, a = (c7 + c1) * -7373, d = (c5 + c3) * -20995
  const e = (c7 + c3) * -16069 + all, f = (c5 + c1) * -3196 + all
  const odd = [c1 * 12299 + a + f, c3 * 25172 + d + e, c5 * 16819 + d + f, c7 * 2446 + a + e]
  const half = 2 ** (shift - 1)
  for (let i = 0; i < 4; i++) {
    b[at + i * step] = (even[i]! + odd[i]! + half) >> shift
    b[at + (7 - i) * step] = (even[i]! - odd[i]! + half) >> shift
  }
}

/** The values from the top left on. Throws if the image is not grey, or written in another way than the baseline. */
export function readGreyJpeg(file: Uint8Array): { width: number, height: number, values: Uint8Array } {
  const word = (i: number) => file[i]! * 256 + file[i + 1]!
  const scales: Int32Array[] = [], codes: Record<number, Codes> = {}
  let parts: Component[] = [], width = 0, height = 0, at = 2
  const fail = (why: string): never => { throw new RangeError(`this JPEG file cannot be read: ${why}`) }
  if (word(0) !== 0xffd8) fail('it is none')

  for (let marker = 0; marker !== 0xffda; at += word(at)) {
    marker = word(at)
    at += 2
    const end = at + word(at)
    let i = at + 2
    if (marker === 0xffdb) { // quantisation: by how much the coefficients are to be multiplied
      for (; i < end; i += 65) scales[file[i]!] = Int32Array.from(file.subarray(i + 1, i + 65))
    } else if (marker === 0xffc4) { // Huffman codes: how many there are of each length, then what they stand for
      while (i < end) {
        const table: Codes = codes[file[i]!] = new Map(), counts = file.subarray(i + 1, i + 17)
        i += 17
        let code = 0
        counts.forEach((count, bits) => {
          for (let n = 0; n < count; n++) table.set(65536 * (bits + 1) + code++, file[i++]!)
          code *= 2
        })
      }
    } else if (marker === 0xffc0) {
      height = word(i + 1)
      width = word(i + 3)
      parts = Array.from({ length: file[i + 5]! }, (_, n) => {
        const size = file[i + 7 + 3 * n]!
        return { across: size >> 4, down: size & 15, scale: file[i + 8 + 3 * n]!, dc: new Map(), ac: new Map(), last: 0 }
      })
    } else if (marker === 0xffda) {
      if (!parts.length || file[i] !== parts.length) fail('it is not a baseline file')
      for (const [n, part] of parts.entries()) {
        const tables = file[i + 2 + 2 * n]!
        part.dc = codes[tables >> 4]!
        part.ac = codes[16 + (tables & 15)]!
      }
    } else if (marker === 0xffdd || marker >> 8 !== 0xff) fail('it has parts that are not known here')
  }

  let held = 0, count = 0
  /** The next bits, the highest first. A byte 0xff of the picture has a 0 behind it */
  const bits = (n: number): number => {
    while (count < n) {
      held = (held & 0xffff) * 256 + (file[at] ?? 0)
      at += file[at] === 0xff ? 2 : 1
      count += 8
    }
    count -= n
    return (held >> count) & (2 ** n - 1)
  }
  const next = (table: Codes): number => {
    for (let length = 1, code = 0; length <= 16; length++) {
      code = 2 * code + bits(1)
      const found = table.get(65536 * length + code)
      if (found !== undefined) return found
    }
    return fail('its data are damaged')
  }
  const signed = (n: number): number => {
    const value = bits(n)
    return n && value < 2 ** (n - 1) ? value - 2 ** n + 1 : value
  }

  const [grey] = parts as [Component], block = new Int32Array(64), values = new Uint8Array(width * height)
  for (let top = 0; top < height; top += 8 * grey.down) {
    for (let left = 0; left < width; left += 8 * grey.across) {
      for (const part of parts) {
        const scale = scales[part.scale]!
        for (let n = 0; n < part.across * part.down; n++) {
          block.fill(0)
          block[0] = (part.last += signed(next(part.dc))) * scale[0]!
          for (let k = 1; k < 64; k++) {
            const symbol = next(part.ac), zeros = symbol >> 4, size = symbol & 15
            if (!size && zeros < 15) break
            k += zeros
            if (size) block[ZIGZAG[k]!] = signed(size) * scale[k]!
          }
          if (part !== grey) {
            if (block.some(Boolean)) fail('it has colours')
            continue
          }
          for (let i = 0; i < 8; i++) transform(block, i, 8, 11)
          for (let i = 0; i < 8; i++) transform(block, 8 * i, 1, 18)
          const x0 = left + 8 * (n % part.across), y0 = top + 8 * Math.floor(n / part.across)
          for (let i = 0; i < 64; i++) {
            const x = x0 + (i & 7), y = y0 + (i >> 3)
            if (x < width && y < height) values[y * width + x] = Math.max(0, Math.min(255, block[i]! + 128))
          }
        }
      }
    }
  }
  return { width, height, values }
}
