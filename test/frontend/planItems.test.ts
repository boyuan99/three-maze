// The ids of the plan and of its decisions (MOT-12, D17, ...) that comments and documents use:
// docs/plan-items.md gives the meaning of each, and no text that a person can see carries one,
// because whoever reads a message does not have that page at hand.
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { read, repositoryFiles } from './repositoryFiles.ts'

const files = repositoryFiles()
  .filter(file => /\.(?:ts|js|mjs|cjs|vue|py|ps1|md|json|yml|html)$/.test(file) && file !== 'package-lock.json')

/** The ids in a text, spelt as the page's tables do. D1 to D11 are also rules of device protocol v1:
 * below D12 only what is called a decision counts */
function idsIn(text: string): string[] {
  const all = (pattern: RegExp) => [...text.matchAll(pattern)].map(match => match[1])
  return [
    ...all(/\b((?:DPR|MOT|REN|TS|REL|DOC|OA|OD|DEC)-\d+[a-z]?)\b/g),
    ...all(/\b(D(?:1[2-9]|[2-9]\d))\b/g), ...all(/\bdecisions? (D\d+)\b/g),
    ...all(/\breconciliations? R(\d+)\b/g).map(n => `reconciliation R${n}`),
    ...all(/\bdecision log, default (\d+)\b/g).map(n => `default ${n}`),
    ...all(/\bmay overturn, items? (\d+(?: and \d+)*)/g).flatMap(list => list.split(' and ')).map(n => `default ${n}`)
  ]
}

/** What a source file can show a person: its string literals, and the markup of a Vue component; of a
 * PowerShell script all but its comment lines, since Get-Help shows the block at its top */
function shownTexts(file: string): string[] {
  let source = read(file)
  if (!idsIn(source).length) return [] // most files, and parsing is what takes the time
  if (file.endsWith('.ps1')) return [source.replace(/^\s*#(?!>).*$/gm, '')]
  const texts: string[] = []
  if (file.endsWith('.vue')) {
    texts.push(source.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ''))
    source = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n')
  }
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) texts.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest))
  return texts
}

/** Texts that carry an id all the same: an entry goes when its text does */
const KEPT: Record<string, string[]> = {
  // Part of every collider manifest: without the ids each scene would get another hash
  'src/compiler/physics/manifest.ts': ['MOT-08', 'DEC-052'],
  'src/compiler/physics/partition.ts': ['DEC-052']
}

describe('ids of the plan and of its decisions', () => {
  it('are found as the files write them, and told from the rules of the device protocol', () => {
    expect(idsIn('plan item MOT-12; owner decision D7 a; D17 is open; rule D6; reconciliations R2 (poses); decision log, default 47'))
      .toEqual(['MOT-12', 'D17', 'D7', 'reconciliation R2', 'default 47'])
    expect(idsIn('H,threemaze-device,1.0*D6, Direct3D11, D3D11, ADR-0001 R2, D1 to D11')).toEqual([])
  })

  it('each have a row in docs/plan-items.md', () => {
    const rows = new Set([...read('docs/plan-items.md').matchAll(/^\| ([^|]+?) \|/gm)].map(match => match[1]))
    const missing = files.flatMap(file => idsIn(read(file)).filter(id => !rows.has(id)).map(id => `${id} in ${file}`))
    expect([...new Set(missing)]).toEqual([])
  })

  it('are not in what a person sees: messages, warnings and pages say it in words', () => {
    const sources = files.filter(file => /^(?:src|electron|scripts|setup|tools)\/.*\.(?:ts|js|mjs|cjs|vue|ps1)$|^start-dev\.js$/.test(file))
    const shown = new Map(sources.map(file => [file, shownTexts(file).flatMap(text => idsIn(text).map(id => ({ id, text })))]))
    const found = [...shown].flatMap(([file, ids]) => ids.filter(({ id }) => !KEPT[file]?.includes(id))
      .map(({ id, text }) => `${id} in ${file}: ${text.trim()}`))
    expect(found).toEqual([])
    const unneeded = Object.entries(KEPT).flatMap(([file, ids]) => ids.filter(kept => !shown.get(file)?.some(({ id }) => id === kept))
      .map(id => `${id} in ${file}`))
    expect(unneeded, 'entries of KEPT whose text has gone').toEqual([])
  })
})
