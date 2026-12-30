// A line of a device as the serial monitor shows it: as it was sent, or each figure in the column of its field. Plain functions.

/** What the figures of a sample are, in the order in which the Teensy sends them (_parse_serial_line in backend/src/hallway_base.py) */
export const FIELDS = ['time, \u00b5s', 'left dx', 'dy', 'dt', 'right dx', 'dy', 'dt', 'x', 'y', 'theta', 'water', 'dir', 'frame']

const NUMBER = /^-?\d+(?:\.\d+)?$/
/** The figures of a sample, with a real minus sign; null for any other line, which stands across the columns as it is */
export function fieldsOf(text: string): string[] | null {
  const values = text.split(',')
  return values.length === FIELDS.length && values.every(value => NUMBER.test(value)) ? values.map(value => value.replace('-', '\u2212')) : null
}

/** Signs that no device writes in a text: those that steer it, but the tab; what is no UTF-8 at all (the backend puts \ufffd there); and those that turn the direction of the letters round */
const NO_TEXT = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\ufffd\u2028-\u202e\u2066-\u2069]/
const STEERS = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g

/** With signs that nobody can see written out: '\x07' */
export const seen = (text: string): string =>
  text.replace(STEERS, sign => sign > '\u00ff' ? `\\u${sign.charCodeAt(0).toString(16)}` : `\\x${sign.charCodeAt(0).toString(16).padStart(2, '0')}`)

/** Whether most of these lines are no text, as at a wrong baud rate: one of them can also be a line that began before the port was open */
export const isNoise = (texts: readonly string[]): boolean => texts.length > 0 && texts.filter(text => NO_TEXT.test(text)).length > texts.length / 2
