// Holds schema/experiment-v1.schema.json and src/experiment/types.ts together: reads the types with the
// TypeScript compiler and walks both at once, key by key. An editor checks a file against the
// schema and the code trusts the types, so a key that only one of them has is a file that opens and
// is then ignored, or one that cannot be written.
import ts from 'typescript'
import type { SchemaNode } from '../../../src/experiment/schema.ts'

type Root = SchemaNode & { $defs: Record<string, SchemaNode> }

const OPTIONS: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['lib.es2022.d.ts'],
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
}

/** The type checker for one file of the given text. */
function readTypes(fileName: string, text: string): { checker: ts.TypeChecker, source: ts.SourceFile } {
  const host = ts.createCompilerHost(OPTIONS)
  const { getSourceFile } = host
  host.getSourceFile = (name, version, ...rest) => (name === fileName
    ? ts.createSourceFile(name, text, version, true)
    : getSourceFile.call(host, name, version, ...rest))
  const program = ts.createProgram([fileName], OPTIONS, host)
  const problems = ts.getPreEmitDiagnostics(program)
  if (problems.length) throw new Error(ts.flattenDiagnosticMessageText(problems[0]!.messageText, '\n'))
  return { checker: program.getTypeChecker(), source: program.getSourceFile(fileName)! }
}

/**
 * Where a schema and the type `typeName` of a TypeScript file differ, one line each: keys that only one
 * of them has, keys that only one of them requires, and values of another kind.
 */
export function differences(schema: Root, fileName: string, text: string, typeName: string): string[] {
  const { checker, source } = readTypes(fileName, text)
  const found: string[] = []
  const compared = new Map<ts.Type, Set<SchemaNode>>()

  const follow = (node: SchemaNode): SchemaNode =>
    (node.$ref ? follow(schema.$defs[node.$ref.replace('#/$defs/', '')]!) : node)
  const differ = (at: string, what: string) => { found.push(`${at || 'the file'}: ${what}`) }
  const names = (type: ts.Type) => checker.typeToString(type)
  const isObject = (type: ts.Type) => (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0
  /** The members of a union, without undefined; true and false count as one boolean. */
  const members = (type: ts.Type): ts.Type[] => {
    const list = type.isUnion() ? type.types : [type]
    return list.filter(member => !(member.flags & ts.TypeFlags.Undefined))
  }
  /** What a plain value can be: 'string', 'number', 'boolean', or a literal as JSON. */
  const plain = (type: ts.Type): string => {
    if (type.isStringLiteral()) return JSON.stringify(type.value)
    if (type.flags & ts.TypeFlags.BooleanLike) return 'boolean'
    return names(type)
  }
  const typeOf = (symbol: ts.Symbol) => checker.getTypeOfSymbolAtLocation(symbol, source)
  const isList = (type: ts.Type) => checker.isArrayType(type) || checker.isTupleType(type)
  const sorted = (list: string[]) => [...new Set(list)].sort().join()

  function comparePlain(at: string, types: ts.Type[], node: SchemaNode): void {
    const wanted = [...new Set(types.map(plain))]
    const given = node.enum ? node.enum.map(v => JSON.stringify(v))
      : node.const !== undefined ? [JSON.stringify(node.const)]
        : [node.type ?? []].flat().map(type => (type === 'integer' ? 'number' : type))
    if (sorted(wanted) === sorted(given)) return
    differ(at, `the type is ${wanted.join(' | ')}, the schema says ${given.join(' | ') || 'nothing'}`)
  }

  /**
   * Object types that one closed definition covers: together they have its keys. `except`: a key that has
   * been compared before, by which the types are told apart.
   */
  function compareObjects(at: string, types: ts.Type[], node: SchemaNode, except?: string): void {
    const { type: kind, properties, additionalProperties: others } = node
    if (kind !== 'object' || others === undefined) differ(at, 'the schema leaves the object open')
    const [first] = types as [ts.Type]
    const entries = types.length === 1 ? checker.getIndexTypeOfType(first, ts.IndexKind.String) : undefined
    if (entries) {
      if (entries.flags & ts.TypeFlags.Never) {
        if (properties || others !== false) differ(at, 'the type has no keys, the schema allows some')
      } else if (!others || properties) differ(at, 'the type is a collection, the schema is not')
      else compare(`${at}/*`, entries, others)
      return
    }
    const keys = new Map<string, Array<{ type: ts.Type, optional: boolean }>>()
    for (const type of types) {
      for (const symbol of checker.getPropertiesOfType(type)) {
        const list = keys.get(symbol.name) ?? []
        list.push({ type: typeOf(symbol), optional: (symbol.flags & ts.SymbolFlags.Optional) !== 0 })
        keys.set(symbol.name, list)
      }
    }
    for (const key of Object.keys(properties ?? {})) {
      if (!keys.has(key)) differ(`${at}/${key}`, 'only in the schema')
    }
    for (const [key, uses] of keys) {
      const property = properties?.[key]
      if (!property) {
        differ(`${at}/${key}`, 'only in the types')
        continue
      }
      if (key === except) continue
      const required = uses.length === types.length && uses.every(({ optional }) => !optional)
      if (required !== (node.required?.includes(key) ?? false)) {
        differ(`${at}/${key}`, `required only in the ${required ? 'types' : 'schema'}`)
      }
      compare(`${at}/${key}`, checker.getNonNullableType(uses[0]!.type), property)
    }
  }

  function compare(at: string, type: ts.Type, unresolved: SchemaNode): void {
    const node = follow(unresolved)
    const done = compared.get(type) ?? new Set()
    if (done.has(node)) return // node trees and guards contain themselves
    compared.set(type, done.add(node))

    const all = members(type)
    const objects = all.filter(member => isObject(member) && !isList(member))
    const others = all.filter(member => !objects.includes(member))
    const list = others.find(isList)
    if (list && all.length > 1) {
      // One value or a list of them
      if (node.if?.type !== 'array') differ(at, `the type is ${names(type)}, the schema has one form`)
      else {
        compareList(at, list, follow(node.then!))
        comparePlain(at, others.filter(member => member !== list), follow(node.else!))
      }
      return
    }
    if (objects.length && !others.length) compareKinds(at, objects, node)
    else if (objects.length) {
      // A plain value or an object: the schema tells them apart by `type`
      if (node.if?.type !== 'object') differ(at, `the type is ${names(type)}, the schema has one form`)
      else {
        compareObjects(at, objects, follow(node.then!))
        comparePlain(at, others, follow(node.else!))
      }
    } else if (all.length === 1 && isList(all[0]!)) compareList(at, all[0]!, node)
    else comparePlain(at, all, node)
  }

  /**
   * Object types that the schema tells apart by the value of `type`, or by whether they have any of some keys, or
   * covers with one definition.
   */
  function compareKinds(at: string, types: ts.Type[], node: SchemaNode): void {
    const keys = node.then?.$ref ? node.if!.anyOf!.flatMap(({ required }) => required!) : []
    if (keys.length) {
      const isWith = (member: ts.Type) => keys.some(key => checker.getPropertyOfType(member, key))
      compareObjects(`${at}<${keys[0]}>`, types.filter(isWith), follow(node.then!))
      compareObjects(at, types.filter(member => !isWith(member)), follow(node.else!))
      return
    }
    if (!node.allOf) {
      compareObjects(at, types, node)
      return
    }
    // One type can stand for several kinds that have the same keys: { type: 'blank' | 'fade', ... }
    const kinds = types.map(member => members(typeOf(checker.getPropertyOfType(member, 'type')!)))
    comparePlain(`${at}/type`, kinds.flat(), node.properties!.type!)
    for (const { if: condition, then } of node.allOf) {
      const kind = JSON.stringify(condition!.properties!.type!.const)
      const member = types[kinds.findIndex(list => list.some(type => plain(type) === kind))]
      if (member) compareObjects(`${at}<${kind}>`, [member], follow(then!), 'type')
    }
  }

  function compareList(at: string, type: ts.Type, node: SchemaNode): void {
    if (node.type !== 'array' || !node.items) {
      differ(at, `the type is ${names(type)}, the schema is no list`)
      return
    }
    const entries = checker.getTypeArguments(type as ts.TypeReference)
    const length = checker.isTupleType(type) ? entries.length : undefined
    if (length === undefined) {
      if (node.maxItems !== undefined) differ(at, 'the schema limits the length, the type does not')
    } else if (node.minItems !== length || node.maxItems !== length) {
      differ(at, `the type has ${length} entries, the schema another number`)
    }
    compare(`${at}[]`, entries[0]!, node.items)
  }

  const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!)
  const symbol = exported.find(({ name }) => name === typeName)
  if (!symbol) throw new Error(`${fileName} exports no ${typeName}`)
  compare('', checker.getDeclaredTypeOfSymbol(symbol), schema)
  return found
}
