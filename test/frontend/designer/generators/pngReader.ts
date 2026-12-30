// A PNG reader for the tests of the designer's own encoder (src/designer/generators/png.ts), which
// shares nothing with it: Node's zlib inflates the pixels and checks their Adler-32 checksum, and the
// chunks' CRC-32 is Node's too. It reads what the encoder may write (one image, indexed colour, 1 to 8
// bits, any row filter, no interlacing) and refuses everything else.
import { crc32, inflateSync } from 'node:zlib'

export interface DecodedPng {
  width: number
  height: number
  bitDepth: number
  palette: Array<[number, number, number]>
  /** The palette index of every pixel, row by row from the top. */
  indices: Uint8Array
  /** Chunk types in the order of the file. */
  chunks: string[]
  texts: Record<string, string>
}

export function decodePng(bytes: Uint8Array): DecodedPng {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (file.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG signature')
  const chunks: string[] = [], texts: Record<string, string> = {}, data: Buffer[] = []
  const palette: DecodedPng['palette'] = []
  let header: Buffer | null = null
  for (let at = 8; at < file.length;) {
    const end = at + 8 + file.readUInt32BE(at)
    const type = file.toString('latin1', at + 4, at + 8), body = file.subarray(at + 8, end)
    if (file.readUInt32BE(end) !== crc32(file.subarray(at + 4, end))) throw new Error(`${type}: wrong CRC`)
    chunks.push(type)
    if (type === 'IHDR') header = body
    if (type === 'PLTE') {
      for (let i = 0; i < body.length; i += 3) palette.push([body[i]!, body[i + 1]!, body[i + 2]!])
    }
    if (type === 'IDAT') data.push(body)
    if (type === 'tEXt') {
      const zero = body.indexOf(0)
      texts[body.toString('latin1', 0, zero)] = body.toString('latin1', zero + 1)
    }
    at = end + 4
  }
  if (!header || chunks[0] !== 'IHDR' || chunks.at(-1) !== 'IEND') throw new Error('header or end missing')
  const width = header.readUInt32BE(0), height = header.readUInt32BE(4)
  const [bitDepth, colorType, compression, filterMethod, interlace] = header.subarray(8)
  if (colorType !== 3 || compression || filterMethod || interlace) throw new Error('not a plain indexed PNG')

  const stride = Math.ceil((width * bitDepth!) / 8), line = 1 + stride
  const raw = inflateSync(Buffer.concat(data))
  if (raw.length !== height * line) throw new Error(`${raw.length} bytes of pixels, not ${height * line}`)
  const indices = new Uint8Array(width * height)
  let above = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * line]!, row = Buffer.from(raw.subarray(y * line + 1, (y + 1) * line))
    for (let i = 0; i < stride; i++) {
      const left = i > 0 ? row[i - 1]! : 0, up = above[i]!, corner = i > 0 ? above[i - 1]! : 0
      const p = left + up - corner
      const paeth = [left, up, corner].sort((a, b) => Math.abs(p - a) - Math.abs(p - b))[0]!
      row[i] = (row[i]! + [0, left, up, (left + up) >> 1, paeth][filter]!) & 0xff
    }
    for (let x = 0; x < width; x++) {
      const bit = x * bitDepth!
      const index = (row[bit >> 3]! >> (8 - bitDepth! - (bit & 7))) & (2 ** bitDepth! - 1)
      if (index >= palette.length) throw new Error(`no colour ${index} for pixel ${x}, ${y}`)
      indices[y * width + x] = index
    }
    above = row
  }
  return { width, height, bitDepth: bitDepth!, palette, indices, chunks, texts }
}
