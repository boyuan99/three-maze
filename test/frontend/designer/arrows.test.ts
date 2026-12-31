// The rules of the scene designer (docs/scene-designer.md: Rules, Modules) that one careless line breaks,
// kept by reading the imports of the source tree, as test/frontend/render/domScan.test.ts does for the
// render host and test/frontend/experiment/arrows.test.ts for what lies below the designer:
//
// - the arrows between the modules go one way, so that each can be understood, tested and used in tools
//   without what is above it;
// - below the interface nothing knows Vue or the page, and what is plain TypeScript runs in Node;
// - there is one compiler, and the rest of the program does not need the designer;
// - nothing the designer remembers for itself gets into the experiment file.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { createModel } from '../../../src/designer/app/model.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'
import { memoryFiles } from './app/fakes.ts'
import { fixture } from './core/fixture.ts'

const SRC = path.join(REPO_ROOT, 'src')
/** 'src/designer/core/tree.ts' */
const nameOf = (file: string) => path.relative(REPO_ROOT, file).split(path.sep).join('/')

/**
 * What each module of the designer may import from, types and code alike, besides itself: folders of
 * src/designer by their name, others with 'src/'; of some folders one file only. The table "Modules"
 * of docs/scene-designer.md says the same in words.
 */
const MAY_READ: Record<string, readonly string[]> = {
  // What changes an experiment
  core: ['src/experiment', 'src/compiler/units.ts'],
  generators: ['src/experiment'],
  skies: ['src/experiment', 'generators/color.ts', 'generators/random.ts'],
  files: ['src/experiment'],
  gallery: ['src/experiment'],
  // What looks at a compiled one
  analysis: ['src/experiment', 'src/compiler', 'src/motion'],
  // A rehearsal goes the ways of the walker, which are found on the walkable map alone, and an animal in it that knows the
  // task sees ahead as the walker does, with the task engine alone
  task: [
    'src/experiment', 'src/compiler', 'src/motion', 'src/task', 'core', 'analysis', 'generators', 'walk/ways.ts', 'walk/prospects.ts',
    'walk/events.ts',
  ],
  // The experiment that is open, with everything that follows from it; a check between two worlds follows from the task, and in
  // which world a session begins is something that its rules have to know
  app: ['src/experiment', 'src/compiler', 'src/compat/v0', 'core', 'files', 'analysis', 'task/stays.ts', 'task/waits.ts', 'task/rules.ts'],
  // What shows it and walks through it, with the renderer, the mover and the task engine of a session
  viewport: ['src/experiment', 'src/compiler', 'src/motion', 'src/render', 'core', 'files', 'analysis', 'app'],
  walk: ['src/experiment', 'src/compiler', 'src/motion', 'src/render', 'src/task', 'core', 'analysis'],
}
/** How numbers are typed and read is the same in the whole program. */
const EVERYBODY = ['src/ui/numbers.ts']
const PLAIN = ['core', 'generators', 'skies', 'files', 'gallery', 'analysis', 'task', 'app']
const PACKAGES: Record<string, readonly string[]> = { viewport: ['three'], walk: ['three'] }

/** What belongs to the page. files/ and skies/ work with what Node has as well: fetch, File, Blob, URL. */
const OF_THE_PAGE = new Set([
  'document', 'navigator', 'location', 'localStorage', 'sessionStorage', 'matchMedia', 'getComputedStyle', 'devicePixelRatio', 'innerWidth', 'innerHeight',
  'Image', 'Element', 'HTMLElement', 'HTMLCanvasElement', 'HTMLImageElement', 'OffscreenCanvas', 'createImageBitmap', 'createElement', 'createElementNS',
  'addEventListener', 'removeEventListener', 'KeyboardEvent', 'PointerEvent', 'MouseEvent', 'WheelEvent', 'ResizeObserver', 'MutationObserver',
  'requestAnimationFrame', 'cancelAnimationFrame',
])

const filesIn = (folder: string): string[] => readdirSync(path.join(SRC, folder), { recursive: true, encoding: 'utf8' })
  .filter(name => /\.(?:ts|js|vue)$/.test(name) && !name.endsWith('.d.ts')).map(name => path.join(SRC, folder, name))

/** The code of a file; of a component what is in its <script>. */
const codeOf = (file: string): string => {
  const text = readFileSync(file, 'utf8')
  return file.endsWith('.vue') ? [...text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n') : text
}
/** Every module a file imports, for its types or its code: 'src/designer/core/tree.ts', or a package. */
const importsOf = (file: string): string[] => ts.preProcessFile(codeOf(file), true, true).importedFiles
  .map(({ fileName }) => fileName.startsWith('.') ? nameOf(path.resolve(path.dirname(file), fileName)) : fileName)

const designer = filesIn('designer')
const imports = new Map(designer.map(file => [nameOf(file), importsOf(file)]))
/** 'core', 'ui/world', '' for the shell */
const moduleOf = (name: string) => /^src\/designer\/(ui\/[^/.]+(?=\/)|[^/.]+(?=\/))/.exec(name)?.[1] ?? ''

describe('the modules of the scene designer', () => {
  it('are all in the table', () => {
    const folders = new Set([...imports.keys()].map(name => moduleOf(name).split('/')[0]!).filter(Boolean))
    expect([...folders].sort()).toEqual([...Object.keys(MAY_READ), 'ui'].sort())
  })

  it.each(Object.entries(MAY_READ))('%s imports only from %j', (module, others) => {
    const allowed = [module, ...others, ...EVERYBODY].map(other => other.startsWith('src/') ? other : `src/designer/${other}`)
    const isAllowed = (target: string) => target.startsWith('src/')
      ? allowed.some(other => target === other || target.startsWith(`${other}/`)) : (PACKAGES[module] ?? []).includes(target)
    const strays = [...imports].filter(([name]) => moduleOf(name) === module).flatMap(([name, targets]) => targets.filter(target => !isAllowed(target))
      .map(target => `${name}: ${target}`))
    expect(strays).toEqual([])
  })

  it('import with the ending of the file, so that Node can run them as they are', () => {
    const bare = [...imports].flatMap(([name, targets]) => targets.filter(target => target.startsWith('src/') && !/\.\w+$/.test(target)).map(target => `${name}: ${target}`))
    expect(bare).toEqual([])
  })

  it('leave the page to the interface: no names of the DOM in plain modules', () => {
    const found = designer.filter(file => PLAIN.includes(moduleOf(nameOf(file)))).flatMap((file) => {
      const names: string[] = []
      const visit = (node: ts.Node): void => {
        // Of `at.location` and `{ location: 1 }` only what is on the left can be the page's
        const isKey = ts.isIdentifier(node) && ((ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          || ((ts.isPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent)) && node.parent.name === node))
        if (ts.isIdentifier(node) && !isKey && OF_THE_PAGE.has(node.text)) names.push(`${nameOf(file)}: ${node.text}`)
        ts.forEachChild(node, visit)
      }
      visit(ts.createSourceFile(file, codeOf(file), ts.ScriptTarget.Latest, true))
      return names
    })
    expect(found).toEqual([])
  })
})

it('no file of the designer imports itself round a circle', () => {
  // Types may refer to each other; of code, one file of a circle would run before what it needs
  const code = new Map(designer.map((file) => {
    const source = ts.createSourceFile(file, codeOf(file), ts.ScriptTarget.Latest)
    const targets = source.statements.filter(ts.isImportDeclaration).filter(node => !node.importClause?.isTypeOnly)
      .map(node => (node.moduleSpecifier as ts.StringLiteral).text).filter(target => target.startsWith('.'))
    return [nameOf(file), targets.map(target => nameOf(path.resolve(path.dirname(file), target)))] as const
  }))
  const circles: string[] = []
  const done = new Set<string>()
  const visit = (name: string, way: readonly string[]): void => {
    if (way.includes(name)) return void circles.push([...way.slice(way.indexOf(name)), name].join(' > '))
    if (done.has(name)) return
    for (const next of code.get(name) ?? []) visit(next, [...way, name])
    done.add(name)
  }
  for (const name of code.keys()) visit(name, [])
  expect(circles).toEqual([])
})

it('the look of the program and its basic parts know nothing of what is shown with them', () => {
  const strays = filesIn('ui').flatMap(file => importsOf(file).filter(target => target !== 'vue' && !target.startsWith('src/ui/')).map(target => `${nameOf(file)}: ${target}`))
  expect(strays).toEqual([])
})

describe('one compiler', () => {
  it('is called for the experiment that is open and for the previews of generated mazes, nowhere else', () => {
    const callers = designer.filter(file => /import \{[^}]*\bcompileExperiment\b[^}]*\} from/.test(codeOf(file))).map(nameOf)
    expect(callers.sort()).toEqual(['src/designer/app/model.ts', 'src/designer/ui/start/plans.ts'])
  })

  it('and the mover, the task engine and the render host of a session are what one walks with', () => {
    const used = new Set([...imports].filter(([name]) => moduleOf(name) === 'walk').flatMap(([, targets]) => targets))
    for (const own of ['src/motion/core.ts', 'src/task/coreTask.ts', 'src/render/index.ts']) expect(used, own).toContain(own)
  })
})

it('the program runs without the designer: only its route leads there; the map of an experiment takes its drawing from it, and a rehearsal its walker', () => {
  const others = readdirSync(SRC, { withFileTypes: true }).filter(entry => entry.name !== 'designer')
    .flatMap(entry => entry.isDirectory() ? filesIn(entry.name) : /\.(?:ts|js|vue)$/.test(entry.name) ? [path.join(SRC, entry.name)] : [])
  expect(others.length).toBeGreaterThan(50)
  const leading = others.flatMap(file => importsOf(file).filter(target => /^(?:src|@)\/designer\//.test(target)).map(target => `${nameOf(file)}: ${target}`))
  expect([...new Set(leading)].sort()).toEqual([
    'src/console/designMap.ts: src/designer/analysis/outline.ts', 'src/console/designMap.ts: src/designer/analysis/plan.ts',
    'src/console/designMap.ts: src/designer/analysis/rig.ts',
    'src/console/water.ts: src/designer/task/parts.ts', 'src/console/water.ts: src/designer/task/situation.ts',
    'src/rehearsal/port.ts: src/designer/walk/prospects.ts', 'src/rehearsal/port.ts: src/designer/walk/walker.ts',
    'src/rehearsal/walkerSide.ts: src/designer/analysis/rig.ts', 'src/rehearsal/walkerSide.ts: src/designer/analysis/walkable.ts',
    'src/rehearsal/walkerSide.ts: src/designer/walk/prospects.ts', 'src/rehearsal/walkerSide.ts: src/designer/walk/walker.ts',
    'src/rehearsal/walkerSide.ts: src/designer/walk/ways.ts', 'src/rehearsal/witness.ts: src/designer/walk/prospects.ts',
    'src/scenes/index.js: @/designer/DesignerApp.vue'
  ])
})

it('what the designer remembers for itself never gets into the experiment', () => {
  const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file: fixture(), after: () => () => {} })
  const { file } = model.doc
  const text = model.text()
  model.setHidden(['object:ball'], true)
  model.setLocked(['zone:goalLeft'], true)
  model.placeState('run', [10, 20])
  model.rememberView({ kind: 'top', position: [0, 100, 0], target: [0, 0, 0], zoom: 2 })
  model.rememberGenerated('maze', { generator: 'tMaze', values: { stemLength: 100 } })
  model.wantWalkable(true)
  model.doc.select(['object:floor'])
  expect([model.doc.file === file, model.text() === text, model.doc.dirty, model.doc.undoLabel]).toEqual([true, true, false, null])
})
