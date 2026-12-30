// The order of the folders (docs/scene-designer.md, Modules: "The arrows go one way"): the file format is
// at the bottom and knows nobody, the compiler reads it, and the task engine and the render content read
// what the compiler makes. An import the other way would tie them into one lump that cannot be loaded, or
// understood, in parts; it happens by one careless line, so a test reads the imports.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('../../../src', import.meta.url))

/** The folders that each folder may import from, besides itself: types and code alike. */
const MAY_READ: Record<string, readonly string[]> = {
  experiment: [],
  // The motion core's types, and its limits for colliders
  compiler: ['experiment', 'motion'],
  task: ['compiler', 'experiment', 'motion'],
}
/** The colliders of v0 mazes, which no experiment file describes: read by the v1 scene for now. */
const EXCEPTIONS: Record<string, string> = { 'compiler/physics/fromV0.ts': 'src/compat/v0/' }

const sources = (folder: string): string[] =>
  readdirSync(path.join(SRC, folder), { recursive: true, encoding: 'utf8' })
    .filter(name => /\.(?:ts|mts|js|vue)$/.test(name)).map(name => path.join(SRC, folder, name))

/** Every module that a file imports, for its types or its code, now or later. */
const importsOf = (file: string): string[] =>
  ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map(({ fileName }) => fileName)

/** 'src/experiment/types.ts' for './types.ts' in a file of that folder; null for a package. */
const targetOf = (file: string, specifier: string): string | null => (!specifier.startsWith('.') ? null
  : path.relative(path.dirname(SRC), path.resolve(path.dirname(file), specifier)).split(path.sep).join('/'))

describe.each(Object.entries(MAY_READ))('src/%s', (folder, others) => {
  const files = sources(folder)

  it(`imports only from ${['itself', ...others].join(', ')}, and the schema`, () => {
    expect(files.length).toBeGreaterThan(3)
    const strays = files.flatMap(file => importsOf(file).flatMap((specifier) => {
      const target = targetOf(file, specifier)
      if (target === null || target === 'schema/experiment-v1.schema.json') return []
      const name = path.relative(SRC, file).split(path.sep).join('/')
      const allowed = [folder, ...others].map(other => `src/${other}/`).concat(EXCEPTIONS[name] ?? [])
      return allowed.some(start => target.startsWith(start)) ? [] : [`${name}: ${specifier}`]
    }))
    expect(strays).toEqual([])
  })

  it('imports with the ending of the file, so that Node can run it as it is', () => {
    const without = files.flatMap(file => importsOf(file)
      .filter(specifier => specifier.startsWith('.') && !/\.(?:ts|js|json)$/.test(specifier)))
    expect(without).toEqual([])
  })
})

it('finds an import in any of its forms', () => {
  const text = "import type { A } from './a.ts'\nexport * from '../b.ts'\nconst c = await import('../c.ts')\n"
  expect(ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName))
    .toEqual(['./a.ts', '../b.ts', '../c.ts'])
})
