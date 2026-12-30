// Finds what is certainly wrong in the components of the new interface, script and template, which tsc
// does not read: a module, an export or a name that is not there, a call with too few or too many
// arguments, and a prop that a component does not know. A renamed file breaks a page without a word
// otherwise.
//
//   npm run typecheck:vue [-- [--all] <folder or file> ...]        default: src/ui, src/designer, src/console, src/control
//
// Each component is compiled in memory by Vue's own compiler and the result given to TypeScript, with
// the types of its props put back where the compiler leaves `any`. The compiled form loses some types
// (narrowing by v-if, generic components), so other messages may be wrong; --all shows them, for the
// one who is writing a component. vue-tsc would tell them apart; it is a dependency the project has
// not decided on (ADR-0004), and this needs none. Exit code 1 if something was found.
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const slash = p => p.replace(/\\/g, '/')
const ROOT = slash(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))
const require = createRequire(`${ROOT}/package.json`)
const ts = require('typescript')
const sfc = require('@vue/compiler-sfc')

const all = []
const walk = (p) => {
  if (statSync(p).isDirectory()) { for (const n of readdirSync(p)) walk(path.join(p, n)) } else if (p.endsWith('.vue')) all.push(slash(p))
}
/** Where there are components in TypeScript; those of the older pages are JavaScript. */
const FOLDERS = ['src/ui', 'src/designer', 'src/console', 'src/control'].filter(folder => existsSync(`${ROOT}/${folder}`))
for (const folder of FOLDERS) walk(`${ROOT}/${folder}`)
const args = process.argv.slice(2)
const everything = args.includes('--all')
const given = args.filter(a => a !== '--all')
/**
 * No such module, name, export, member of a module, or property (with the name probably meant); another
 * number of arguments than a function takes
 */
const CERTAIN = new Set([2304, 2305, 2307, 2551, 2552, 2554, 2614, 2724])
/** In the script alone, where no type is lost: no such property, one too many in an object, one that is missing */
const CERTAIN_IN_SCRIPT = new Set([2339, 2353, 2741])
const mine = (given.length ? given : FOLDERS).map(p => slash(path.isAbsolute(p) ? p : path.join(ROOT, p)))
const isMine = f => mine.some(m => f.startsWith(m))

/** The text of the type argument of a macro: defineProps<{...}>() */
function typeArgument(source, macro) {
  const at = source.indexOf(`${macro}<`)
  if (at < 0) return null
  let depth = 0
  for (let i = at + macro.length; i < source.length; i++) {
    const c = source[i]
    if (c === '<') depth++
    else if (c === '>' && source[i - 1] !== '=') { depth--; if (!depth) return source.slice(at + macro.length + 1, i) }
  }
  return null
}

/** The names in the second argument of withDefaults */
function defaultsOf(source) {
  const at = source.indexOf('withDefaults(')
  if (at < 0) return []
  const file = ts.createSourceFile('x.ts', source.slice(at), ts.ScriptTarget.Latest, true)
  const object = file.statements[0].expression.arguments[1]
  return object.properties.map(p => p.name.text)
}

const virtual = new Map(), propsOf = new Map(), templates = new Map(), generic = new Set()
for (const file of all) {
  const source = readFileSync(file, 'utf8')
  const { descriptor, errors } = sfc.parse(source, { filename: file })
  if (errors.length) { console.log(file, errors); continue }
  try {
    const out = sfc.compileScript(descriptor, { id: 'x', inlineTemplate: true, isProd: false, fs: { fileExists: existsSync, readFile: p => readFileSync(p, 'utf8') } })
    let text = out.content
    const props = typeArgument(descriptor.scriptSetup?.content ?? '', 'defineProps')
    if (props) {
      // What has a default is never undefined; a flag without one is false
      const given = defaultsOf(descriptor.scriptSetup.content)
      const parameters = descriptor.scriptSetup.attrs.generic
      if (parameters) generic.add(`${file}.ts`)
      const sure = given.length ? `Omit<Given, ${given.map(k => `'${k}'`).join(' | ')}> & { ${given.map(k => `'${k}': NonNullable<Given['${k}']> | (null extends Given['${k}'] ? null : never)`).join('; ')} }` : 'Given'
      text = text.replace(/setup\(__props: any/, `setup(__props: Readonly<Sure>`)
      const before = `${parameters ? `type ${parameters.replace(/(\w+) extends (.+)/, '$1 = $2')}\n` : ''}type Given = Required<Pick<${props}, never>> & ${props}\ntype Sure = ${sure}\n`
      const cut = text.indexOf('export default')
      text = `${text.slice(0, cut)}${before}${text.slice(cut)}`
    }
    virtual.set(`${file}.ts`, text)
    // By their type too: a name of the script's own may hide a prop of that name from the bindings
    const members = props ? ts.createSourceFile('p.ts', `type P = ${props}`, ts.ScriptTarget.Latest, true).statements[0].type.members ?? [] : []
    const bound = Object.keys(out.bindings ?? {}).filter(k => out.bindings[k] === 'props' || out.bindings[k] === 'props-aliased')
    propsOf.set(file, [...new Set([...bound, ...members.flatMap(m => m.name?.text ?? [])])])
    templates.set(file, { ast: descriptor.template?.ast, imports: out.imports ?? {}, script: descriptor.scriptSetup?.content ?? '' })
  } catch (error) { console.log('COMPILE', file, String(error.message).split('\n')[0]) }
}

const config = ts.getParsedCommandLineOfConfigFile(`${ROOT}/tsconfig.json`, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: console.error })
const options = { ...config.options, noEmit: true, noUnusedLocals: true, noUnusedParameters: false, allowImportingTsExtensions: true }
const host = ts.createCompilerHost(options)
const { fileExists, readFile, getSourceFile } = host
host.fileExists = f => virtual.has(slash(f)) || fileExists.call(host, f)
host.readFile = f => virtual.get(slash(f)) ?? readFile.call(host, f)
host.getSourceFile = (f, target, ...rest) => virtual.has(slash(f)) ? ts.createSourceFile(f, virtual.get(slash(f)), target, true) : getSourceFile.call(host, f, target, ...rest)
const roots = [...virtual.keys()].filter(f => isMine(f)), shims = config.fileNames.filter(f => f.endsWith('.d.ts') && !f.endsWith('vue.d.ts'))
const program = ts.createProgram([...roots, ...shims], options, host)
let count = 0, lost = 0
for (const f of roots) {
  // Vue looks these up by their names when the page runs, and shows nothing if there are none
  for (const [, kind, name] of virtual.get(f).matchAll(/_resolve(Component|Directive)\("([^"]+)"\)/g)) {
    console.log(`${path.basename(f, '.ts')}: ${kind === 'Component' ? `<${name}>` : `v-${name}`} is used and not imported`)
    count++
  }
  const file = program.getSourceFile(f)
  for (const d of [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)]) {
    const words = ts.flattenDiagnosticMessageText(d.messageText, '\n').split('\n').slice(0, 3).join(' | ')
    if (/'(_[a-zA-Z]+|__\w+)' is declared but/.test(words) || d.code === 7006 || d.code === 7031) continue
    const template = file.text.indexOf('return (_ctx: any,_cache: any)'), isScript = template < 0 || d.start < template
    if (!everything && (generic.has(f) || !(CERTAIN.has(d.code) || (isScript && CERTAIN_IN_SCRIPT.has(d.code))))) continue
    const { line } = file.getLineAndCharacterOfPosition(d.start)
    // Narrowing by v-if is lost in the functions that slots and handlers are
    if ([18047, 18048, 18049].includes(d.code) && !isScript) { lost++; continue }
    // Nor is it known what another component exposes
    if (/SSRSlot|on type 'CreateComponentPublicInstance/.test(words)) continue
    console.log(`${path.basename(f)} ${d.code}: ${words}\n      ${file.text.split('\n')[line].trim().slice(0, 170)}`)
    count++
  }
}

// Props that a component does not know, and required ones that are missing
const camel = s => s.replace(/-(\w)/g, (_, c) => c.toUpperCase())
const FREE = new Set(['class', 'style', 'key', 'ref', 'id', 'role', 'tabindex', 'title', 'is'])
for (const [file, { ast, imports, script }] of templates) {
  if (!isMine(file) || !ast) continue
  const visit = (node) => {
    if (node.type === 1 && node.tagType === 1) {
      const name = node.tag, from = imports[name]?.source ?? imports[camel(name)]?.source
      const target = from?.endsWith('.vue') ? slash(path.resolve(path.dirname(file), from)) : null
      if (target && propsOf.has(target)) {
        const known = propsOf.get(target)
        for (const p of node.props) {
          const attr = p.type === 6 ? p.name : p.type === 7 && p.name === 'bind' && p.arg?.isStatic ? p.arg.content : null
          if (attr && !known.includes(camel(attr)) && !FREE.has(attr) && !attr.startsWith('data-') && !attr.startsWith('aria-')) {
            console.log(`${path.basename(file)}: <${name}> has no prop ${attr} (${known.join(', ')})`)
            count++
          }
        }
      }
    }
    for (const child of node.children ?? []) if (typeof child === 'object') visit(child)
    for (const b of node.branches ?? []) visit(b)
  }
  visit(ast)
}
console.log(`${roots.length} components, ${count} ${everything ? 'messages' : 'mistakes'}${everything ? ` (${lost} more about narrowed values left out)` : ''}`)
process.exit(count && !everything ? 1 : 0)
