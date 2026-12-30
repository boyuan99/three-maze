// Whether an image file is what its name says and is all there, as far as its bytes say without being
// decoded. A file can be empty, cut off while it was copied or synchronised, or something else under the
// name of an image. A session would find that out only when it starts, with the animal in place.

/** How many rows a block of an EXR image holds, by the number of its compression (OpenEXR file layout). */
const EXR_ROWS = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256]
/** Bits of an EXR's version that say it has tiles or several parts, whose tables are laid out in another way. */
const EXR_OTHER = 0x200 | 0x800 | 0x1000

const word = (view: DataView, at: number, length: number) =>
  String.fromCharCode(...Array.from({ length: Math.max(0, Math.min(length, view.byteLength - at)) }, (_, i) => view.getUint8(at + i)))

/** Whether the chunks of a PNG lead to its last one. */
function isWholePng(view: DataView): boolean {
  for (let at = 8; at + 12 <= view.byteLength; at += 12 + view.getUint32(at)) if (word(view, at + 4, 4) === 'IEND') return true
  return false
}

/** Whether the segments of a JPEG, and the picture data after them, lead to its end mark. */
function isWholeJpeg(view: DataView): boolean {
  const end = view.byteLength - 1
  for (let at = 2; at < end;) {
    const mark = view.getUint8(at + 1)
    if (view.getUint8(at) !== 0xff || mark === 0 || mark === 0xff || (mark >= 0xd0 && mark <= 0xd7)) at++ // picture data
    else if (mark === 0xd9) return true
    else if (at + 4 > end) return false
    else at += 2 + view.getUint16(at + 2)
  }
  return false
}

/** Whether every block of rows that an EXR lists is there. */
function isWholeExr(view: DataView): boolean {
  const length = view.byteLength
  if (length < 12 || view.getInt32(4, true) & EXR_OTHER) return length >= 12
  let at = 8, compression = 0, rows = 0
  const text = () => {
    const from = at
    while (at < length && view.getUint8(at) !== 0) at++
    return word(view, from, at++ - from)
  }
  while (at < length && view.getUint8(at) !== 0) {
    const name = text()
    text() // its type
    if (at + 4 > length) return false
    const size = view.getInt32(at, true), value = at + 4
    if (size < 0 || value + size > length) return false
    if (name === 'compression') compression = view.getUint8(value)
    if (name === 'dataWindow') rows = view.getInt32(value + 12, true) - view.getInt32(value + 4, true) + 1
    at = value + size
  }
  const blocks = Math.ceil(rows / (EXR_ROWS[compression] ?? 1)), table = at + 1
  if (blocks < 1 || table + 8 * blocks > length) return false
  for (let i = 0; i < blocks; i++) {
    const block = Number(view.getBigUint64(table + 8 * i, true))
    if (block + 8 > length || block + 8 + view.getInt32(block + 4, true) > length) return false
  }
  return true
}

/** What is wrong with the file of an image, for a sentence such as 'It cannot be read: ...'; null if nothing is. */
export function imageFault(bytes: Uint8Array, type: string): string | null {
  if (!bytes.length) return 'the file is empty'
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const cut = (isWhole: boolean) => isWhole ? null : 'the file is cut off'
  if (type === 'image/x-exr') return word(view, 0, 4) === 'v/1\x01' ? cut(isWholeExr(view)) : 'it is no EXR image'
  // Whoever decodes them goes by what they hold and not by the ending of the name
  if (word(view, 0, 8) === '\x89PNG\r\n\x1a\n') return cut(isWholePng(view))
  if (word(view, 0, 2) === '\xff\xd8') return cut(isWholeJpeg(view))
  if (word(view, 0, 4) === 'RIFF' && word(view, 8, 4) === 'WEBP') return cut(bytes.length + 1 >= 8 + view.getUint32(4, true))
  return 'it is no PNG, JPEG or WebP image'
}
