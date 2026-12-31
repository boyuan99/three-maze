// The pretended Teensy behind the port of the serial monitor: silent until it gets a line, then it writes one for every sample of the ball.
import { RIG } from './rig.ts'

const wave = (k: number) => Math.round(13 + 4 * Math.sin(k / 41) + 3 * Math.sin(k / 13 + 1) + 2 * Math.sin(k / 5))
const side = (k: number) => Math.round(1.6 * Math.sin(k / 23) + 1.1 * Math.sin(k / 7 + 2)), turn = (k: number) => Math.round(1.3 * Math.sin(k / 31 + 0.6))
/** The line of a sample (_parse_serial_line in backend/src/hallway_base.py) */
const sampleLine = (k: number) => [50_000 * k, side(k), wave(k) - 1, 50_000, side(k), wave(k) + 1, 50_000, side(k), wave(k), turn(k), 0, 0, k].join(',')

/** It answers so soon, and what comes within this time the backend sends together (backend/src/monitor_port.py), ms */
const ANSWERS_MS = 40, BATCH_MS = 20

export function createDevice() {
  let from: number | null = null, told = 0
  const device = {
    /** Lines a second, what stands in the one of this number, and from when on none comes */
    perSecond: RIG.samples,
    line: sampleLine,
    stopsAt: Infinity,
    /** Its port was opened: it waits for its line */
    wake(): void { from = null },
    hear(): void {
      if (from !== null && Date.now() < device.stopsAt) return
      if (from !== null) device.stopsAt = Infinity // it was asked to go on
      from = Date.now() + ANSWERS_MS
      told = 0
    },
    /** What it has written since it was asked last, as the backend sends it */
    read(): Array<{ timestamp: number, lines: string[] }> {
      if (from === null) return []
      const count = Math.floor((Math.min(Date.now(), device.stopsAt) - from) * device.perSecond / 1000 + 1e-6), batches: Array<{ timestamp: number, lines: string[] }> = []
      while (told < count) {
        const at = from + 1000 * ++told / device.perSecond, last = batches.at(-1)
        if (last && at - last.timestamp < BATCH_MS) last.lines.push(device.line(told))
        else batches.push({ timestamp: at, lines: [device.line(told)] })
      }
      return batches
    },
  }
  return device
}
