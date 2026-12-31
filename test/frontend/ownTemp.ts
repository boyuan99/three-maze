// Before any test: the folder for temporary files is one of this run, which goes with it. Some tests end while what they have begun still
// writes, and so leave theirs behind: thousands of them had come together in the temporary folder of the computer.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export default function setup(): () => void {
  const own = mkdtempSync(path.join(tmpdir(), 'three-maze-vitest-'))
  // The processes of the tests, and what they start, are begun with these
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = own
  return () => rmSync(own, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
