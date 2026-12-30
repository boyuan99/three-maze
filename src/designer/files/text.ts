// The bytes of a file as text, sign for sign. An experiment is UTF-8, as all JSON (RFC 8259), but the
// programs of Windows also write UTF-16, which they call Unicode, and put a mark in front of either. Both
// are opened; what is saved is UTF-8 again, without the mark. A file in any other encoding would be shown
// with other signs in the place of its own, and the next save would write those for good.

/** Throws, and says what to do about it, where the bytes cannot be read without losing something. */
export function textOf(bytes: Uint8Array): string {
  const [first, second] = bytes
  // With the mark or without it: JSON begins with a sign of ASCII, and one of its two bytes in UTF-16 is empty
  const encoding = (first === 0xfe && second === 0xff) || (first === 0 && second) ? 'utf-16be'
    : (first === 0xff && second === 0xfe) || (first && second === 0) ? 'utf-16le' : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new Error('it is no text in UTF-8 or UTF-16. Save it as UTF-8 in the program it was written with, and open it again')
  }
}
