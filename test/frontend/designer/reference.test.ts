// The list of everything the checks can say (docs/scene-designer.md, Diagnostics), to which the guide sends
// whoever meets a code: it has every code that the program uses, as an error, a warning or a note, and no
// other.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { REPO_ROOT } from '../v0Reference/harness.ts'

/** Where checks are: the format, the compiler, and the designer's own. */
const CHECKS = ['src/experiment', 'src/compiler', 'src/designer/analysis', 'src/designer/task', 'src/designer/app']
const source = CHECKS.flatMap(folder => readdirSync(path.join(REPO_ROOT, folder), { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.ts')).map(name => readFileSync(path.join(REPO_ROOT, folder, name), 'utf8'))).join('\n')
const table = [...readFileSync(path.join(REPO_ROOT, 'docs/scene-designer.md'), 'utf8')
  .matchAll(/^\| (TM\d{3}) \| (error|warning|info) \|/gm)].map(([, code, severity]) => `${code} ${severity}`)
const codesOf = (rows: string[]) => [...new Set(rows.map(row => row.slice(0, 5)))].sort()

it('the reference has every code of the checks, and no other', () => {
  const used = [...source.matchAll(/'(TM\d{3})'/g)].map(([, code]) => code!)
  expect(used.length).toBeGreaterThan(80)
  expect(codesOf(table)).toEqual(codesOf(used))
})

it('and says how bad each is', () => {
  // problem() and warning() are what most checks report with (src/experiment/diagnostics.ts)
  const said = [
    ...[...source.matchAll(/\b(problem|warning)\('(TM\d{3})'/g)].map(([, how, code]) => `${code} ${how === 'problem' ? 'error' : how}`),
    ...[...source.matchAll(/severity: '(error|warning|info)', code: '(TM\d{3})'/g)].map(([, severity, code]) => `${code} ${severity}`),
  ]
  expect(said.length).toBeGreaterThan(60)
  expect([...new Set(said)].filter(row => !table.includes(row))).toEqual([])
  expect(new Set(table).size).toBe(table.length)
})
