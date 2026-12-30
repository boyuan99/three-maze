// Writes an EXR sky again in the form that loads fastest, uncompressed half floats, with the very values
// the app gets from the old file. three's EXRLoader decodes in JavaScript on the main thread: 1024 x 512
// pixels took about 220 ms as PIZ-compressed 32-bit floats and take about 8 ms in this form.
//
//   node tools/assets/exr-to-half.mjs <sky.exr> <new sky.exr>      (they may be the same file)
//
// File layout: https://openexr.com/en/latest/OpenEXRFileLayout.html
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RGBAFormat } from 'three'
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js'

/** 1.0 as a half float: the alpha EXRLoader gives a file that has none */
const OPAQUE = 0x3c00

/** The image as the app gets it: half floats, the bottom row first, RGBA or a single channel */
export function decodeExr (bytes) {
  return new EXRLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

const int32 = (...values) => Buffer.from(new Int32Array(values).buffer)
const float32 = (...values) => Buffer.from(new Float32Array(values).buffer)
const attribute = (name, type, value) => Buffer.concat([Buffer.from(`${name}\0${type}\0`), int32(value.length), value])

/** The bytes of an uncompressed half-float EXR that decodes to the image; an alpha of 1 is left out */
export function encodeHalfExr ({ width, height, data, format }) {
  const perPixel = format === RGBAFormat ? 4 : 1
  const opaque = perPixel === 4 && data.every((value, i) => i % 4 !== 3 || value === OPAQUE)
  // The channels, in alphabetical order as in the file, and their places in a decoded pixel
  const channels = perPixel === 1 ? [['Y', 0]] : [...(opaque ? [] : [['A', 3]]), ['B', 2], ['G', 1], ['R', 0]]
  // Per channel: half floats (1), not perceptually linear (0), sampled at every pixel (1, 1)
  const list = channels.map(([name]) => Buffer.concat([Buffer.from(`${name}\0`), int32(1, 0, 1, 1)]))
  const box = int32(0, 0, width - 1, height - 1)
  const header = Buffer.concat([
    int32(20000630, 2), // the magic number; version 2, one part of scan lines
    attribute('channels', 'chlist', Buffer.concat([...list, Buffer.from([0])])),
    attribute('compression', 'compression', Buffer.from([0])),
    attribute('dataWindow', 'box2i', box),
    attribute('displayWindow', 'box2i', box),
    attribute('lineOrder', 'lineOrder', Buffer.from([0])),
    attribute('pixelAspectRatio', 'float', float32(1)),
    attribute('screenWindowCenter', 'v2f', float32(0, 0)),
    attribute('screenWindowWidth', 'float', float32(1)),
    Buffer.from([0])
  ])
  // The offset of every row, then the rows from the top, each with its number, its length and its channels
  const rowBytes = 2 * channels.length * width
  const offsets = Buffer.alloc(8 * height)
  const rows = Buffer.alloc((8 + rowBytes) * height)
  let at = 0
  for (let y = 0; y < height; y++) {
    offsets.writeBigUInt64LE(BigInt(header.length + offsets.length + at), 8 * y)
    at = rows.writeInt32LE(y, at)
    at = rows.writeInt32LE(rowBytes, at)
    const row = (height - 1 - y) * width * perPixel
    for (const [, place] of channels) {
      for (let x = 0; x < width; x++) at = rows.writeUInt16LE(data[row + x * perPixel + place], at)
    }
  }
  return Buffer.concat([header, offsets, rows])
}

function main () {
  const [input, output] = process.argv.slice(2)
  if (!input || !output) {
    console.error('usage: node tools/assets/exr-to-half.mjs <sky.exr> <new sky.exr>')
    process.exit(2)
  }
  const timed = (bytes) => {
    const start = performance.now()
    const image = decodeExr(bytes)
    return { image, ms: performance.now() - start }
  }
  const old = fs.readFileSync(input)
  const before = timed(old)
  const bytes = encodeHalfExr(before.image)
  const after = timed(bytes)
  if (!Buffer.from(after.image.data.buffer).equals(Buffer.from(before.image.data.buffer))) {
    throw new Error(`${input}: the new file would not decode to the same values`)
  }
  fs.writeFileSync(output, bytes)
  console.log(`${output}: ${before.image.width} x ${before.image.height}, the same values; ` +
    `${old.length} -> ${bytes.length} bytes, decoded in ${before.ms.toFixed(0)} -> ${after.ms.toFixed(0)} ms`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
