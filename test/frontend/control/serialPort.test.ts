// The port of the serial monitor (src/control/serial/port.ts): when it is open, what is kept of what comes, and that it is given back whatever
// happens. A stand-in for the WebSocket takes the place of the backend; serialWithBackend.test.ts has the real one.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effect } from 'vue'
import { failureOf } from '../../../src/console/failures.ts'
import { useSerialPort } from '../../../src/control/serial/port.ts'
import { socketStandIn } from '../fakeBackend.ts'
import type { FakeSocket } from '../fakeBackend.ts'

const START = new Date(2026, 11, 24, 21, 29).getTime()
let sockets: FakeSocket[], port: ReturnType<typeof useSerialPort>
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  vi.stubGlobal('window', { electron: { getWsPort: async () => 8765 } })
  vi.spyOn(console, 'error').mockImplementation(() => {}) // the client says when it finds no backend
  sockets = socketStandIn()
  setActivePinia(createPinia())
  port = useSerialPort()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
/** What the page has asked for, without the pings */
const asked = (socket = sockets.at(-1)!) => socket.sent.filter(({ type }) => type !== 'ping').map(({ type, data }) => [type, data])
/** The backend tells something, or answers the last request of this kind */
function tell(type: string, data: object = {}, answers = '', socket = sockets.at(-1)!): void {
  socket.onmessage({ data: JSON.stringify({ type, data, requestId: answers ? socket.sent.filter(one => one.type === answers).at(-1)!.requestId : undefined }) })
}
const texts = () => port.read().lines.map(({ text, own }) => own ? `[${own}] ${text}` : text)

async function open(): Promise<void> {
  const opened = port.open()
  await pass()
  sockets.at(-1)!.onopen()
  await pass()
  tell('serial_initialized', { port: 'COM3' }, 'serial_init')
  expect(await opened).toBe(true)
}

describe('a port', () => {
  it('is opened as it was chosen, once', async () => {
    Object.assign(port, { name: 'COM5', baud: 9600 })
    void port.open()
    expect([port.state, port.isOpen, await port.open()]).toEqual(['opening', false, false])
    sockets[0]!.onopen()
    await pass()
    expect(asked()).toEqual([['connect', expect.anything()], ['serial_init', { port: 'COM5', baudRate: 9600 }]])
    tell('serial_initialized', { port: 'COM5' }, 'serial_init')
    await pass()
    expect([port.state, port.isOpen, port.openedAt, texts()]).toEqual(['open', true, START, ['[port] COM5 opened at 9600 baud']])
    expect([await port.open(), sockets.length]).toEqual([false, 1])
  })

  it('is that of the experiment, as long as nobody has chosen another one', async () => {
    port.trouble = { error: 'COM3', at: START, wasOpen: false }
    port.suggest('COM3')
    expect([port.name, port.trouble]).toEqual(['COM3', expect.anything()])
    port.suggest('COM5')
    expect([port.name, port.trouble]).toEqual(['COM5', null])
    await open()
    port.suggest('COM3')
    expect(port.name).toBe('COM5')
    sockets[0]!.onclose()
    port.choose('COM7')
    port.suggest('COM3')
    expect([port.name, port.trouble]).toEqual(['COM7', null])
    // Somebody chooses another port for the ball on the page of an experiment: that is the newer word
    port.follow()
    port.suggest('COM3')
    expect(port.name).toBe('COM3')
  })

  it.each([[' com12 ', 'COM12'], ['\\\\.\\com4', 'COM4'], ['\\\\.\\CNCA0', '\\\\.\\CNCA0'], ['/dev/ttyUSB0', '/dev/ttyUSB0']])('typed as %j stands there as %j, as in the list of Windows', (text, as) => {
    port.choose(text)
    expect(port.name).toBe(as)
  })

  it('that does not open says why, and leaves no connection behind', async () => {
    const opened = port.open()
    await pass()
    sockets[0]!.onopen()
    await pass()
    tell('serial_error', { error: 'could not open port \'COM3\'' }, 'serial_init')
    expect(await opened).toBe(false)
    expect([port.state, port.trouble, sockets[0]!.closed, texts()]).toEqual(['closed', { error: 'could not open port \'COM3\'', at: START, wasOpen: false }, true, []])
    const again = port.open()
    expect(port.trouble).toBe(null)
    await pass()
    sockets[1]!.onerror(new Error('ERR_CONNECTION_REFUSED'))
    expect([await again, port.trouble!.error]).toEqual([false, 'The backend does not answer'])
  })

  it('may take its driver 30 s. One that opens later must not stay open with nobody there', async () => {
    void port.open()
    await pass()
    sockets[0]!.onopen()
    await pass(29_900)
    expect([port.state, sockets[0]!.closed]).toEqual(['opening', false])
    await pass(200)
    // The backend closes it with the connection
    expect([port.state, port.trouble!.error, sockets[0]!.closed]).toEqual(['closed', 'Windows has not opened it within 30 s', true])
    // One that never gets as far as a connection
    void port.open()
    await pass(30_100)
    expect([port.state, port.trouble!.error]).toEqual(['closed', 'The backend does not answer'])
  })

  it('whose device has gone is closed, and keeps its last lines', async () => {
    await open()
    tell('serial_lines', { timestamp: START, lines: ['1,2,3'] })
    tell('serial_closed', { error: 'ClearCommError failed' })
    expect([port.isOpen, port.trouble, texts(), sockets[0]!.closed]).toEqual([false, { error: 'ClearCommError failed', at: START, wasOpen: true }, ['[port] COM3 is gone', '1,2,3', '[port] COM3 opened at 115200 baud'], true])
  })

  it('that was opened again hears nothing of the connection before', async () => {
    await open()
    tell('serial_closed', { error: 'ClearCommError failed' })
    await open()
    tell('serial_closed', {}, '', sockets[0]) // a late answer
    sockets[0]!.onclose()
    expect([port.isOpen, port.trouble, sockets[1]!.closed]).toEqual([true, null, false])
  })

  it('closes with a backend that stops, and does not look for another one by itself', async () => {
    await open()
    sockets[0]!.onclose()
    expect([port.isOpen, port.trouble!.wasOpen, texts()[0]]).toEqual([false, true, '[port] COM3 closed: the backend has stopped'])
    await pass(10_000)
    expect(sockets).toHaveLength(1)
    await open()
    expect([port.trouble, texts()]).toEqual([null, ['[port] COM3 opened at 115200 baud']])
  })
})

describe('giving it back', () => {
  it('waits for the word of the backend, and keeps the lines', async () => {
    await open()
    tell('serial_lines', { timestamp: START, lines: ['1,2,3'] })
    let isBack = false
    const closed = port.close('for the session').then((was) => { isBack = true; return was })
    const again = port.close() // somebody presses the button as well
    await pass(100)
    expect([port.state, isBack, port.isOpen, asked().filter(([type]) => type === 'serial_close').length]).toEqual(['closing', false, true, 1])
    tell('serial_closed', {}, 'serial_close')
    expect([await closed, await again]).toEqual([true, true])
    expect([port.isOpen, port.trouble, texts().slice(0, 2), sockets[0]!.closed]).toEqual([false, null, ['[port] COM3 closed for the session', '1,2,3'], true])
    expect(await port.close()).toBe(false)
  })

  it('ends what was wrong with a line: nobody has to do anything about a port that is closed', async () => {
    await open()
    const sent = port.send()
    tell('serial_error', { error: 'Write timeout' }, 'serial_write')
    await sent
    const closed = port.close()
    await pass()
    tell('serial_closed', {}, 'serial_close')
    expect([await closed, port.trouble]).toEqual([true, null])
  })

  it('of one that is still being opened waits until it is open', async () => {
    void port.open()
    await pass()
    sockets[0]!.onopen()
    await pass()
    const closed = port.close()
    await pass(5000)
    expect([asked().at(-1)![0], port.state]).toEqual(['serial_init', 'opening']) // which it is: the page does not call it open
    tell('serial_initialized', { port: 'COM3' }, 'serial_init')
    await pass()
    expect([port.state, asked().at(-1)![0]]).toEqual(['closing', 'serial_close'])
    tell('serial_closed', {}, 'serial_close')
    expect([await closed, port.isOpen]).toEqual([true, false])
  })

  it('has nothing to wait for if it does not open after all', async () => {
    void port.open()
    await pass()
    sockets[0]!.onopen()
    await pass()
    const closed = port.close()
    tell('serial_error', { error: 'could not open port \'COM3\'' }, 'serial_init')
    expect(await closed).toBe(false)
  })

  it('is done at once if its device goes meanwhile: the backend has closed it then', async () => {
    await open()
    const closed = port.close('for the session')
    await pass()
    tell('serial_closed', { error: 'ClearCommError failed' })
    await pass()
    expect(await Promise.race([closed, 'still waiting'])).toBe(true)
    expect([port.trouble!.error, texts()[0]]).toEqual(['ClearCommError failed', '[port] COM3 is gone'])
  })

  it('fails if the backend hangs: a session that began all the same would find the port taken', async () => {
    await open()
    const closed = port.close().catch((error: Error) => error)
    await pass(5100)
    const { message } = await closed as Error
    expect(message).toBe('The serial monitor cannot give COM3 back: the backend does not answer')
    expect(failureOf(message).advice).toMatch(/^Try again\. If the backend stays silent/)
    expect([port.isOpen, sockets[0]!.closed]).toEqual([false, true])
  })
})

describe('what comes', () => {
  const send = (lines: string[], at = Date.now()) => tell('serial_lines', { timestamp: at, lines })

  it('is counted, and the last hundred lines are kept, the newest first', async () => {
    await open()
    expect(port.read()).toMatchObject({ count: 0, from: null, lastAt: null, rate: null })
    send(['a', 'b'], START + 40)
    send(Array.from({ length: 250 }, (_, i) => `line ${i}`), START + 60)
    const { count, from, lastAt, lines } = port.read()
    expect([count, from! - START, lastAt! - START, lines.length, lines[0]!.text, lines.at(-1)!.text]).toEqual([252, 40, 60, 100, 'line 249', 'line 150'])
    expect(new Set(lines.map(({ id }) => id)).size).toBe(100)
    port.clear()
    expect([port.read().count, port.read().lines]).toEqual([252, []])
  })

  it.each([[20, 50, 1], [1000, 20, 20], [2, 500, 1]])('gives %i lines a second, however they come', async (perSecond, everyMs, together) => {
    await open()
    for (let at = 0; at < 8000; at += everyMs) send(Array(together).fill('x'), START + at + (at / everyMs % 2) * 8)
    expect(port.read().rate! / perSecond).toBeCloseTo(1, 1)
    // After a pause it is that of the new lines, as soon as they have come for a second: a greeting has none
    for (let at = 20_000; at < 21_000; at += 100) send(['x'], START + at)
    expect(port.read().rate).toBe(null)
    send(['x'], START + 21_000)
    expect(port.read().rate).toBeCloseTo(10)
  })

  it('without a line end is cut: at a wrong baud rate one line can be as long as all that comes', async () => {
    await open()
    send(['x'.repeat(60_000), 'y'.repeat(1000)])
    expect(port.read().lines.slice(0, 2).map(({ text }) => text.length)).toEqual([1000, 1001])
    expect(port.read().lines[1]!.text.at(-1)).toBe('\u2026')
  })

  it('tells Vue nothing: the page looks when it draws', async () => {
    await open()
    let runs = 0
    effect(() => { runs++; JSON.stringify([port.$state, port.isOpen]) })
    for (let i = 0; i < 500; i++) send(['1,2,3'])
    await pass(1000)
    expect([runs, port.read().count]).toEqual([1, 500])
  })
})

describe('the line for the device', () => {
  it('goes only when somebody sends it, to a port that is open', async () => {
    await port.send()
    expect(sockets).toHaveLength(0)
    await open()
    await pass(3000)
    expect(asked().map(([type]) => type)).toEqual(['connect', 'serial_init'])
    port.line = ' '
    await port.send()
    port.line = '10000,50,10,1'
    const sent = port.send()
    expect([asked().at(-1), texts()[0], port.read().sentAt]).toEqual([['serial_write', { line: '10000,50,10,1' }], '[sent] 10000,50,10,1', null])
    tell('serial_written', {}, 'serial_write')
    await sent
    expect(port.read().sentAt).toBe(START + 3000)
  })

  it('that could not be sent is not said to have gone', async () => {
    await open()
    const sent = port.send()
    tell('serial_error', { error: 'Write timeout' }, 'serial_write')
    await sent
    expect([texts()[0], port.read().sentAt, port.trouble!.error, port.isOpen]).toEqual(['[not sent] 10000,50,10,1', null, 'Write timeout', true])
    const again = port.send()
    tell('serial_written', {}, 'serial_write')
    await again
    expect(port.trouble).toBe(null)
  })

  it('that nobody has answered can have gone all the same: the port is still open', async () => {
    await open()
    const sent = port.send()
    await pass(5100)
    await sent
    expect([texts()[0], port.isOpen, port.read().sentAt, port.trouble]).toEqual(['[no answer] 10000,50,10,1', true, null, { error: 'The backend does not answer', at: START, wasOpen: true }])
    const last = port.send()
    await pass(1000)
    sockets[0]!.onclose()
    await last
    expect(texts().slice(0, 2)).toEqual(['[port] COM3 closed: the backend has stopped', '[no answer] 10000,50,10,1'])
    expect(port.trouble!.at).toBe(START + 6100) // when it closed, and not when the line was sent
  })

  it('that finds the connection closing has not gone', async () => {
    await open()
    Object.assign(sockets[0]!, { readyState: 2 }) // closing
    await port.send()
    expect([texts()[0], port.trouble!.error, asked().at(-1)![0]]).toEqual(['[not sent] 10000,50,10,1', 'The backend does not answer', 'serial_init'])
  })
})
