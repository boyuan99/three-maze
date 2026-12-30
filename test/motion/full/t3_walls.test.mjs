// Full tier: re-runs the study's vertical-wall suite t3 (reference/t3_walls.mjs, unchanged) with the
// archived settings and compares its whole output with archive/t3_walls_top415_out.txt. Two processes
// run about half of it each, side by side.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { RAPIER_VERSION } from '../reference/lib/rapier.mjs'
import { runReference } from './runReference.mjs'

// The settings of the archived run (proto/verify/inclined/mover_fix/run_all.sh, step 6).
const SETTINGS = { TOP: '4.15', MOVERS: '[["adopted",{"fix":false}],["U+RS",{"fix":true}]]' }
const ARCHIVE = new URL('../reference/archive/t3_walls_top415_out.txt', import.meta.url)

// The S1 rows' sixth field is the mean time per sample, the only value that differs between runs.
function maskTiming(line) {
  if (!/^ {2}L\d+ split /.test(line)) return line
  const fields = line.split(' / ')
  fields[5] = '*'
  return fields.join(' / ')
}
const rows = (text) => text.replace(/\n$/, '').split('\n').map(maskTiming)

// An output ends with its totals: an empty line, a heading and a line per mover, such as
// '  U+RS     2 / 1661  max |dpos| 4.08e+2  guard reverts 7187  recoveries 3352 (383)'. In those of
// the whole study every number is the sum of the parts', but the largest pose difference.
const NUMBER = /\d[\d.]*(e[+-]\d+)?/g
function addUp(a, b) {
  const others = b.match(NUMBER)
  return a.replace(NUMBER, (n) => {
    const m = others.shift()
    return n.includes('e') ? (+n > +m ? n : m) : String(+n + +m)
  })
}
const join = (a, b) =>
  [...a.slice(0, -4), ...b.slice(0, -2), ...a.slice(-2).map((line, i) => addUp(line, b.at(i - 2)))]

it('t3 at cylinder top 4.15 (movers adopted and U+RS) reproduces the archived output on Rapier 0.14.0', async () => {
  expect(RAPIER_VERSION).toBe('0.14.0')
  const parts = await Promise.all(['s1,s2', 's3,s3g']
    .map((sections) => runReference('t3_walls.mjs', SETTINGS, sections)))
  expect(join(...parts.map(rows))).toEqual(rows(readFileSync(ARCHIVE, 'utf8')))
})
