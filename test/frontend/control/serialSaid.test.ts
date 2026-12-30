// What the page of the serial monitor says of its port (src/control/serial/said.ts), and how it writes a line (lines.ts).
import { describe, expect, it } from 'vitest'
import { FIELDS, fieldsOf, isNoise, seen } from '../../../src/control/serial/lines.ts'
import { USUAL } from '../../../src/control/serial/port.ts'
import type { Heard, Line } from '../../../src/control/serial/port.ts'
import { portFigures, portVoice, recordCommand } from '../../../src/control/serial/said.ts'
import type { PortNow } from '../../../src/control/serial/said.ts'
import { read } from '../repositoryFiles.ts'

const NOW = new Date(2026, 11, 24, 21, 29, 40).getTime(), S = 1000
const SAMPLE = '38400000,0,11,50000,0,13,50000,0,12,-1,0,0,768'
const closed: PortNow = { name: 'COM3', baud: 115200, ports: [{ name: 'COM4', description: 'USB Serial Device (COM4)' }], state: 'closed', openedAt: null, trouble: null }
const open: PortNow = { ...closed, state: 'open', openedAt: NOW - 47 * S }
const silent: Heard = { count: 0, from: null, lastAt: null, rate: null, sentAt: null, lines: [] }
const line = (text: string, own?: Line['own']): Line => ({ id: 1, at: NOW, text, ...own && { own } })
/** A stream since 38 s, whose last line came so long ago */
const stream = (ago = 40, text = SAMPLE): Heard => ({ count: 760, from: NOW - 38 * S, lastAt: NOW - ago, rate: 19.98, sentAt: NOW - 38 * S, lines: Array.from({ length: 100 }, () => line(text)) })
const failed = (error: string, more: Partial<PortNow> = {}): PortNow => ({ ...closed, trouble: { error, at: NOW - 4 * S, wasOpen: false }, ...more })
const said = (port: PortNow, heard = silent) => { const { tone, text, why } = portVoice(port, heard, NOW); return [tone, text, why] }
const figures = (port: PortNow, heard = silent) => portFigures(port, heard, NOW).map(({ value, more, tone = '' }) => [value, more, tone].join('|'))

describe('a port that is closed', () => {
  it('says what opening it is for', () => {
    expect(said(closed)).toEqual(['plain', 'COM3 is closed', expect.stringContaining('Run closes it again')])
    expect(figures(closed)).toEqual(['|usually 20|', '|since the port was opened|', '|none yet|', '|closed|'])
    const opening: PortNow = { ...closed, state: 'opening' }
    expect([said(opening)[1], figures(opening)[3]]).toEqual(['Opening COM3', '|not yet|'])
  })

  it('that did not open says why, and what to do', () => {
    const missing = 'could not open port \'COM3\': FileNotFoundError(2, \'The system cannot find the file specified.\', None, 2)'
    expect(said(failed(missing))).toEqual(['bad', 'COM3 is not there', 'Windows has COM4 (USB Serial Device). Is the Teensy\u2019s cable in?'])
    expect(said(failed(missing, { ports: null }))[2]).toBe('Is the Teensy\u2019s cable in?')
    // Its cable is in again, and Windows was asked for its ports since
    expect(said(failed(missing, { ports: [{ name: 'COM3' }, { name: 'COM4' }] }))).toEqual(['bad', 'COM3 was not there', 'Tried at 21:29:36. Is the Teensy\u2019s cable in now? Then try again.'])
    expect(said(failed('could not open port \'COM3\': PermissionError(13, \'Access is denied.\', None, 5)'))).toEqual(['bad', 'COM3 is in use', 'Another program has the port open. Close it there, then try again. Tried at 21:29:36.'])
    expect(figures(failed(missing))[3]).toBe('|it did not open|')
  })

  it('tells what it does not know as it is, and says nothing of an experiment\u2019s file or of a start', () => {
    expect(said(failed('The backend does not answer'))).toEqual(['bad', 'COM3 did not open', 'The backend does not answer. Tried at 21:29:36.'])
    expect(said(failed('Not a valid baudrate: 7'))).toEqual(['bad', 'COM3 did not open', 'Not a valid baudrate: 7. Tried at 21:29:36.'])
  })

  it('that was open until its device or the backend had gone says so, and when the last line came', () => {
    const gone = (error: string) => failed(error, { trouble: { error, at: NOW - 4 * S, wasOpen: true } })
    const unplugged = gone('ClearCommError failed (PermissionError(13, \'The device does not recognize the command.\', None, 22))')
    expect(said(unplugged, stream(4 * S))).toEqual(['bad', 'COM3 is gone', expect.stringMatching(/^Its cable was pulled out, .* then try again\.$/)])
    expect(figures(unplugged, stream(4 * S))).toEqual(['|usually 20|', '|since the port was opened|', '|at 21:29:36|', '|closed|'])
    expect(said(gone('The backend does not answer'))).toEqual(['bad', 'COM3 is closed', 'The backend has stopped at 21:29:36, and the port with it. Open it again.'])
    // Whatever it was: it had opened
    expect(said(gone('Out of memory'))).toEqual(['bad', 'COM3 is closed', 'It has failed at 21:29:36: Out of memory. Open it again.'])
  })
})

describe('a port that is open', () => {
  it('waits for the start line, and says when that is not answered', () => {
    expect(said(open)).toEqual(['plain', 'COM3 is open', 'Nothing has come yet. The Teensy waits for the start line.'])
    expect(figures(open)).toEqual(['0|usually 20|', '0|since the port was opened|', '|none yet|', '0:47|since 21:28:53|'])
    expect(said(open, { ...silent, sentAt: NOW - 1.9 * S })).toEqual(['plain', 'COM3 is open', 'Nothing has come yet.'])
    expect(said(open, { ...silent, sentAt: NOW - 2 * S })).toEqual(['bad', 'COM3 does not answer', 'Nothing has come since the line was sent at 21:29:38. Is this the port of the Teensy, and its cable in?'])
    // Whoever presses Enter at once has sent it too early
    expect(said({ ...open, openedAt: NOW - 5 * S }, { ...silent, sentAt: NOW - 4 * S })[2]).toMatch(/The Teensy takes none in the first 2 s: send it again\.$/)
    expect(read('backend/src/hallway_base.py')).toContain('await asyncio.sleep(2.0)  # the Teensy needs this long before it takes a line')
  })

  it('answers as long as its lines come', () => {
    expect(said(open, stream())).toEqual(['good', 'The device answers', expect.stringContaining('It stays open when you leave this page')])
    expect(figures(open, stream())).toEqual(['20|one every 50 ms|', '760|since 21:29:02|', 'now|less than 0.1 s ago|', '0:47|since 21:28:53|'])
    expect(figures(open, stream(1200))[2]).toBe('now|less than 2 s ago|')
    expect(figures(open, { ...stream(), rate: 1000 })[0]).toBe('1\u202f000|usually 20|')
  })

  it('has stopped 2 s after the last line of a stream', () => {
    expect(said(open, stream(1999))[0]).toBe('good')
    expect(said(open, stream(5200))).toEqual(['bad', 'No line for 5 s', 'The last one came at 21:29:34. Look at the cable, then send the start line again.'])
    expect(figures(open, stream(5200))).toEqual(['0|usually 20|bad', '760|since 21:29:02|', '5 s|ago, at 21:29:34|bad', '0:47|since 21:28:53|'])
    // A greeting is none, however long, and nothing has stopped; nor has a device that says something every five seconds
    const greeting = { ...silent, count: 40, from: NOW - 30 * S, lastAt: NOW - 30 * S, lines: [line('Teensy 4.1')] }
    expect(said(open, greeting)).toEqual(['plain', 'COM3 is open', 'Nothing has come since 21:29:10. The Teensy waits for the start line.'])
    expect(said(open, { ...stream(3 * S), rate: 0.2 })[0]).toBe('plain')
    expect(figures(open, greeting)[2]).toBe('30 s|ago, at 21:29:10|')
  })

  it('that has stopped says what became of the line that was sent since, and not to send it again', () => {
    expect(said(open, { ...stream(9 * S), sentAt: NOW - 1.9 * S })[1]).toBe('No line for 9 s')
    expect(said(open, { ...stream(9 * S), sentAt: NOW - 4 * S })).toEqual(['bad', 'COM3 does not answer', 'Nothing has come since the line was sent at 21:29:36. Pull out the cable of the Teensy and put it in again.'])
    const failed = (ago: number): PortNow => ({ ...open, trouble: { error: 'Write timeout', at: NOW - ago, wasOpen: true } })
    expect(said(failed(4 * S), stream(9 * S))).toEqual(['bad', 'COM3 does not answer', expect.stringContaining('Pull out the cable')])
    // Lines have come since: then it is over
    expect(said(failed(12 * S), stream(9 * S))[1]).toBe('No line for 9 s')
  })

  it('does not answer for an hour because the clock was set back by one', () => {
    expect(said(open, stream(-3600 * S)).slice(0, 2)).toEqual(['bad', 'No line for 0 s'])
    // That of the backend can be a moment ahead
    expect(said(open, stream(-20))[0]).toBe('good')
  })

  it('whose lines are no text does not answer well', () => {
    const noise = stream(40, '\ufffd\u0000#~\ufffd')
    expect(said(open, noise)).toEqual(['warned', 'This is no text', expect.stringMatching(/^Is this the port of the Teensy\?/)])
    expect(said({ ...open, baud: 9600 }, noise)[2]).toBe('Is the baud rate right? The Teensy sends at 115200.')
    // The newest lines count
    expect(said(open, { ...stream(), lines: [...stream().lines.slice(0, 20), ...noise.lines.slice(0, 80)] })[0]).toBe('good')
    // The first line can have begun before the port was open; and what the monitor writes itself is no line of the device
    expect(said(open, { ...stream(), lines: [line(SAMPLE), line('\ufffd\ufffd'), line(USUAL.line, 'sent'), line('COM3 opened', 'port')] })[0]).toBe('good')
    expect(said(open, { ...stream(), lines: [line('\ufffd\ufffd'), line(USUAL.line, 'sent'), line('COM3 opened', 'port')] })[0]).toBe('warned')
  })

  it('says that a line could not be sent, unless its device is well', () => {
    const port: PortNow = { ...open, trouble: { error: 'Write timeout', at: NOW, wasOpen: true } }
    expect(said(port)).toEqual(['bad', 'COM3 does not answer', expect.stringContaining('Pull out the cable')])
    expect(said(port, stream())[0]).toBe('good')
    // It is still open, and nobody knows what has become of the line
    expect(said({ ...open, trouble: { error: 'The backend does not answer', at: NOW - 5 * S, wasOpen: true } })).toEqual(['bad', 'The line may not have been sent', 'The backend does not answer. Tried at 21:29:35.'])
  })
})

describe('a line', () => {
  it('of a sample stands in the columns, any other as it is', () => {
    expect(fieldsOf(SAMPLE)).toEqual(['38400000', '0', '11', '50000', '0', '13', '50000', '0', '12', '\u22121', '0', '0', '768'])
    expect(fieldsOf(SAMPLE)).toHaveLength(FIELDS.length)
    for (const other of ['', 'Teensy 4.1', SAMPLE.slice(0, -4), `${SAMPLE},1`, SAMPLE.replace('11', ''), SAMPLE.replace('11', 'x')]) expect(fieldsOf(other), other).toBe(null)
    // The backend reads as many fields
    expect(read('backend/src/hallway_base.py')).toContain(`if len(values) < ${FIELDS.length}:`)
  })

  it('has no sign that nobody sees, or that turns the others round', () => {
    expect(seen('a\u0000\u001b[2J\tb\u007f\u202ec')).toBe('a\\x00\\x1b[2J\tb\\x7f\\u202ec')
    expect(seen(SAMPLE)).toBe(SAMPLE)
    expect([isNoise([]), isNoise(['Größe: 5 µm', '温度 21']), isNoise(['\u0007', 'a']), isNoise(['\ufffd', '\u0001', 'a'])]).toEqual([false, false, false, true])
  })
})

it('opens the port as an experiment does, with the line that starts the Teensy', () => {
  const backend = read('backend/src/hallway_base.py')
  for (const words of [`PORT = '${USUAL.port}'`, `BAUD_RATE = ${USUAL.baud} `, `INIT_LINE = "${USUAL.line}\\n"`]) expect(backend).toContain(words)
})

it('records the stream with options that the tool has', () => {
  expect(recordCommand({ name: 'COM3', baud: 115200 })).toBe('.venv\\Scripts\\python tools\\capture_raw.py --port COM3 --minutes 30')
  const command = recordCommand({ name: 'COM7', baud: 9600 }), tool = read('tools/capture_raw.py')
  expect(command).toContain('--port COM7 --baud 9600')
  for (const [option] of command.matchAll(/--\w+/g)) expect(tool).toContain(`.add_argument("${option}"`)
  expect(tool).toContain(`V03_BAUD = ${USUAL.baud} `)
})
