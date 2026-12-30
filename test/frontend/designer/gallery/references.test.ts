// The papers that the ready-made designs name (tools/gallery/designs): each one named in the comment at the
// head of a module has its reference there, "Names year, Journal volume:page, doi:...", and each reference is
// named. Whether a paper says what is said of it only a reader can check.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const DESIGNS = new URL('../../../../tools/gallery/designs/', import.meta.url)
const NAME = String.raw`\p{Lu}[\p{L}'-]+`
const NAMED = new RegExp(String.raw`(${NAME})(?:(?:, ${NAME})* & ${NAME}| et al\.)? \(?((?:(?:1[89]|20)\d\d(?:, )?)+)`, 'gu')
/** By the first name, without a `da` or `van` before it: so the text finds it, too. */
const REFERENCE = new RegExp(
  String.raw`^(?:\p{Ll}+ )?(${NAME}).* (\d{4}), .+ \d+:\w+(?:, doi:10\.\d{4,9}/\S+| \(it has no DOI\))`, 'u')

describe.each(readdirSync(DESIGNS).filter(name => name.endsWith('.ts')))('%s', (name) => {
  const head = readFileSync(new URL(name, DESIGNS), 'utf8').split('\n')
  const lines = head.slice(0, head.findIndex(line => !line.startsWith('//'))).map(line => line.slice(3))
  const references = lines.flatMap(line => REFERENCE.exec(line)?.slice(1, 3).join(' ') ?? [])
  const text = lines.filter(line => !REFERENCE.test(line)).join(' ')
  const named = [...text.matchAll(NAMED)].flatMap(([, first, years]) => years!.match(/\d{4}/g)!.map(year => `${first} ${year}`))

  it('has the reference of every paper it names, and names every paper it refers to', () => {
    expect([...new Set(named)].sort()).toEqual([...new Set(references)].sort())
  })
})
