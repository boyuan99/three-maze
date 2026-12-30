// Writes an OpenEXR image: half-float RGB, one part, run-length compression (OpenEXR file layout,
// openexr.com/en/latest/OpenEXRFileLayout.html). The sky of an experiment world is an EXR
// (src/render/loaders.ts and the v0.3 scenes load it with three's EXRLoader), and the skies the
// designer draws are mostly rows of one colour, which run lengths store in a few KB. The same pixels
// always give the same bytes, so a sky's SHA-256 in a session record stands for its picture.
//
// The header is a list of named attributes. Programs keep and skip those they do not know, so an image
// can carry notes there.

const MAGIC = 20000630
const HALF = 1
const RLE = 1

const single = new Float32Array(1), bitsOfSingle = new Uint32Array(single.buffer)

/** The nearest half float of a number from 0 to 65504, as its 16 bits. */
export function halfBits(value: number): number {
  if (!(value > 0)) return 0
  if (value >= 65504) return 0x7bff
  if (value < 2 ** -14) return Math.round(value * 2 ** 24) // subnormal; 1024 is the smallest normal number's bits
  // A single float is built alike, with 13 bits more behind the point and an exponent that counts from 127, not 15
  single[0] = value
  return ((bitsOfSingle[0]! + (1 << 12)) >>> 13) - ((127 - 15) << 10)
}

/** OpenEXR's run-length code: a count and a byte for 3 to 128 equal bytes, else a negative count and the bytes. */
export function runLengths(bytes: Uint8Array): number[] {
  const out: number[] = []
  let start = 0
  while (start < bytes.length) {
    let end = start + 1
    while (end < bytes.length && bytes[end] === bytes[start] && end - start < 128) end++
    if (end - start >= 3) {
      out.push(end - start - 1, bytes[start]!)
    } else {
      // Up to 127 bytes, ending before the next three equal ones
      while (end < bytes.length && end - start < 127
        && !(bytes[end] === bytes[end + 1] && bytes[end] === bytes[end + 2] && end + 2 < bytes.length)) end++
      out.push(256 - (end - start), ...bytes.subarray(start, end))
    }
    start = end
  }
  return out
}

// Low bytes first, as the computers this runs on have them
const ints = (...values: number[]): number[] => [...new Uint8Array(Int32Array.from(values).buffer)]
const floats = (...values: number[]): number[] => [...new Uint8Array(Float32Array.from(values).buffer)]
/** Letters beyond ASCII would need another encoding; nothing that is written here has any. */
const ascii = (text: string): number[] => [...text].map(letter => letter.charCodeAt(0))
const attribute = (name: string, type: string, value: number[]): number[] =>
  [...ascii(`${name}\0${type}\0`), ...ints(value.length), ...value]

type Notes = Readonly<Record<string, string>>

function headerOf(width: number, height: number, notes: Notes): number[] {
  const channel = (name: string) => [...ascii(`${name}\0`), ...ints(HALF, 0, 1, 1)]
  const box = ints(0, 0, width - 1, height - 1)
  return [
    ...ints(MAGIC, 2), // version 2, scan lines, one part
    ...attribute('channels', 'chlist', [...channel('B'), ...channel('G'), ...channel('R'), 0]),
    ...attribute('compression', 'compression', [RLE]),
    ...attribute('dataWindow', 'box2i', box),
    ...attribute('displayWindow', 'box2i', box),
    ...attribute('lineOrder', 'lineOrder', [0]),
    ...attribute('pixelAspectRatio', 'float', floats(1)),
    ...attribute('screenWindowCenter', 'v2f', floats(0, 0)),
    ...attribute('screenWindowWidth', 'float', floats(1)),
    ...Object.entries(notes).flatMap(([name, text]) => attribute(name, 'string', ascii(text))),
    0,
  ]
}

/** The EXR file of an image: linear RGB rows from the top, three numbers per pixel. `notes`: texts for its header, by name. */
export function encodeExr(width: number, height: number, rgb: Float32Array, notes: Notes = {}): Uint8Array {
  if (rgb.length !== width * height * 3) throw new RangeError(`${rgb.length} numbers are not ${width} x ${height} RGB pixels`)
  const values = 3 * width, plain = new Uint8Array(2 * values), sorted = new Uint8Array(2 * values)
  const rows = Array.from({ length: height }, (_, y) => {
    let n = 0
    for (const channel of [2, 1, 0]) {
      for (let x = 0; x < width; x++, n++) {
        const bits = halfBits(rgb[3 * (y * width + x) + channel]!), low = bits & 255, high = bits >> 8
        plain[2 * n] = low
        plain[2 * n + 1] = high
        // To be packed: all low bytes, then all high bytes
        sorted[n] = low
        sorted[values + n] = high
      }
    }
    // each as the difference from the one before
    for (let i = sorted.length - 1; i > 0; i--) sorted[i] = sorted[i]! - sorted[i - 1]! + 128
    const packed = runLengths(sorted)
    return packed.length < plain.length ? Uint8Array.from(packed) : plain.slice()
  })

  // After the header the places of all rows in the file, then the rows, each behind its number and its length
  const head = headerOf(width, height, notes)
  let place = head.length + 8 * height
  const file = new Uint8Array(place + rows.reduce((sum, row) => sum + 8 + row.length, 0)), view = new DataView(file.buffer)
  file.set(head)
  rows.forEach((row, y) => {
    view.setUint32(head.length + 8 * y, place, true) // files stay far below 4 GB: the upper half is 0
    view.setInt32(place, y, true)
    view.setInt32(place + 4, row.length, true)
    file.set(row, place + 8)
    place += 8 + row.length
  })
  return file
}

/** The value of an attribute in the header of an EXR file; null if it has none, is cut off there, or is no EXR file. */
export function exrAttribute(bytes: Uint8Array, name: string): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 8 || view.getInt32(0, true) !== MAGIC) return null
  /** The place behind the next zero, which ends a name; 0 if there is none. */
  const behindZero = (from: number) => bytes.indexOf(0, from) + 1
  for (let at = 8; bytes[at];) {
    const typeAt = behindZero(at), lengthAt = typeAt && behindZero(typeAt), valueAt = lengthAt + 4
    if (!lengthAt || valueAt > bytes.length) return null
    const end = valueAt + view.getInt32(lengthAt, true)
    if (end < valueAt || end > bytes.length) return null
    if (new TextDecoder().decode(bytes.subarray(at, typeAt - 1)) === name) return bytes.subarray(valueAt, end)
    at = end
  }
  return null
}

/** Width and height in pixels as the header says, or null for no EXR file. */
export function exrSize(bytes: Uint8Array): { width: number, height: number } | null {
  const box = exrAttribute(bytes, 'dataWindow')
  if (box?.length !== 16) return null
  const view = new DataView(box.buffer, box.byteOffset, box.byteLength)
  const [x0, y0, x1, y1] = [0, 4, 8, 12].map(at => view.getInt32(at, true)) as [number, number, number, number]
  return { width: x1 - x0 + 1, height: y1 - y0 + 1 }
}
