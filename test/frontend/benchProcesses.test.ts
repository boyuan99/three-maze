// How the end-to-end bench tells whether a process of its own still runs (test/e2e/lib/proc.mjs): by its number, which
// Windows soon gives to another one, its program and its time.
import { expect, it } from 'vitest'
import { isSameProcess } from '../e2e/lib/proc.mjs'

const RUN = 1000 // began then, s
/** Whether a pythonw.exe that was created then is taken for the one of the bench */
const isTaken = (created: number | null, of: object, exe = 'pythonw.exe') => isSameProcess({ exe, created }, { exe: 'PythonW.exe', created: null, ...of }, RUN)

it('a process of the bench is known by the time of its creation', () => {
  expect([isTaken(1010.2, { created: 1010 }), isTaken(1050, { created: 1010 }), isTaken(1010, { created: 1010 }, 'electron.exe')]).toEqual([true, false, false])
  expect(isSameProcess(null, { exe: 'pythonw.exe', created: 1010 }, RUN)).toBe(false)
})

it('a monitor, which notes only when it ends, is no process from before the run, nor one that came after its end', () => {
  expect([990, 1010, 1080].map(created => isTaken(created, { endedAt: 1070 }))).toEqual([false, true, false])
  expect(isTaken(1080, {})).toBe(true) // it was stopped before it could note anything
})
