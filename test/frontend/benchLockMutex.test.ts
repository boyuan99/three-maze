// Many runs that want the bench lock at once (test/e2e/lib/benchLock.mjs). Its mutex is a folder that every
// run creates and removes again: on Windows, creating it while another run is just removing it fails with
// EPERM, not EEXIST. And whoever has waited longest has the lock next, also a shared run.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { acquireBenchLock } from '../e2e/lib/benchLock.mjs'

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-mutex-')) })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** Lets the next `times` attempts to create the mutex fail with this error */
function refuse(code: string, times: number) {
  const mkdir = fs.mkdirSync
  return vi.spyOn(fs, 'mkdirSync').mockImplementation(((file: string, options: object) => {
    if (path.basename(file) === 'mutex' && times-- > 0) throw Object.assign(new Error(code), { code })
    return mkdir(file, options)
  }) as typeof fs.mkdirSync)
}

it('a run goes on trying while another one is removing the mutex', async () => {
  const mkdir = refuse('EPERM', 3)
  const lock = await acquireBenchLock({ dir, wait: false })
  expect(mkdir.mock.calls.filter(([file]) => path.basename(String(file)) === 'mutex')).toHaveLength(4)
  lock.release()
})

it('a run ends with the error if it may not write there at all', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
  refuse('EPERM', Infinity)
  const refused = expect(acquireBenchLock({ dir, wait: false })).rejects.toThrow('EPERM')
  await vi.advanceTimersByTimeAsync(11_000)
  await refused
  refuse('ENOSPC', 1)
  await expect(acquireBenchLock({ dir, wait: false })).rejects.toThrow('ENOSPC')
})

it('a shared run that waits has its turn before an exclusive one that came later', async () => {
  const holder = await acquireBenchLock({ dir })
  const order: string[] = []
  /** Asks for the lock every pollMs, and gives it back at once */
  const run = async (mode: 'exclusive' | 'shared', pollMs: number) => {
    const lock = await acquireBenchLock({ dir, mode, pollMs })
    order.push(mode)
    lock.release()
  }
  const later = () => new Promise(resolve => { setTimeout(resolve, 20) })
  const shared = run('shared', 60)
  await later()
  const exclusive = run('exclusive', 5)
  await later()
  holder.release()
  await Promise.all([shared, exclusive])
  expect(order).toEqual(['shared', 'exclusive'])
})
