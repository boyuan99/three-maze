// The JSON Schema of experiment files (schema/experiment-v1.schema.json; plan item TS-03) as the code
// uses it: compiled with Ajv, as src/protocol/validate.js does for the link protocol, and as a tree
// that says which part of it a value has to satisfy. The validator (./validate.ts) turns Ajv's errors
// into diagnostics; the formatter (./format.ts) takes the order of the keys from it.
//
// Parts of the schema are named by their JSON Pointer: '/$defs/box', '/$defs/world/properties/fall'.
// Ajv compiles the schema when it is first needed (about 80 ms), and a part of it when a diagnostic
// asks whether a value would fit under another key (all of them together about 50 ms). A program that
// has a user waiting does both beforehand, when nobody does (compileSchema()).
import Ajv2020 from 'ajv/dist/2020.js'
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js'
import json from '../../schema/experiment-v1.schema.json' with { type: 'json' }
import { pointerKeys, pointerToken } from './diagnostics.ts'

/** The keywords the experiment schema uses. */
export interface SchemaNode {
  $id?: string
  $ref?: string
  $defs?: Record<string, SchemaNode>
  description?: string
  default?: unknown
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  exclusiveMaximum?: number
  items?: SchemaNode
  minItems?: number
  maxItems?: number
  required?: string[]
  dependentRequired?: Record<string, string[]>
  properties?: Record<string, SchemaNode>
  propertyNames?: SchemaNode
  additionalProperties?: SchemaNode | false
  minProperties?: number
  maxProperties?: number
  allOf?: SchemaNode[]
  anyOf?: SchemaNode[]
  oneOf?: SchemaNode[]
  not?: SchemaNode
  if?: SchemaNode
  then?: SchemaNode
  else?: SchemaNode
}

export const EXPERIMENT_SCHEMA = json as unknown as
  SchemaNode & { $id: string, $defs: Record<string, SchemaNode> }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parts = new Map<string, SchemaNode>()

/** The part of the schema at a pointer. */
export function schemaAt(pointer: string): SchemaNode {
  const known = parts.get(pointer)
  if (known) return known
  let node: unknown = EXPERIMENT_SCHEMA
  for (const key of pointerKeys(pointer)) node = (node as Record<string, unknown> | undefined)?.[key]
  if (!isObject(node)) throw new RangeError(`the experiment schema has nothing at ${pointer}`)
  parts.set(pointer, node)
  return node
}

/** The pointer of the definition that a part refers to, or the part's own. */
export function definitionOf(pointer: string): string {
  return schemaAt(pointer).$ref?.slice(1) ?? pointer
}

/** Whether a value has the form that an `if` of the schema asks for: its type, or one of some keys. */
const isOfForm = ({ type, anyOf }: SchemaNode, value: unknown): boolean =>
  (type === 'array' ? Array.isArray(value) : isObject(value))
  && (!anyOf || anyOf.some(({ required }) => required!.every(key => Object.hasOwn(value as object, key))))

/**
 * Where one definition covers several forms, the one that a value has: the kind its `type` names (a
 * box, a point light), or that of its own form: an object as against a plain value (a guard as against the
 * id of one), or an object with some keys as against one without them (a variable that counts). The
 * definition itself where the value fits no kind.
 */
export function kindOf(pointer: string, value: unknown): string {
  const definition = definitionOf(pointer)
  const node = schemaAt(definition)
  if (node.allOf) {
    const type = isObject(value) ? value.type : undefined
    const at = node.allOf.findIndex(kind => kind.if?.properties?.type?.const === type)
    return type === undefined || at < 0 ? definition : definitionOf(`${definition}/allOf/${at}/then`)
  }
  // Not where `if` only adds to what the definition says itself, as for a timer
  if (node.then?.$ref) return kindOf(`${definition}/${isOfForm(node.if!, value) ? 'then' : 'else'}`, value)
  return definition
}

/** The part of the schema for one member of a value, or null where the format has no such member. */
export function memberSchema(pointer: string, value: unknown, key: string): string | null {
  const kind = kindOf(pointer, value)
  const node = schemaAt(kind)
  if (Array.isArray(value)) return node.items ? definitionOf(`${kind}/items`) : null
  if (node.properties && Object.hasOwn(node.properties, key)) {
    return definitionOf(`${kind}/properties/${pointerToken(key)}`)
  }
  return node.additionalProperties ? definitionOf(`${kind}/additionalProperties`) : null
}

/** The part of the schema for the value at a pointer in a file; null where the format has none. */
export function schemaFor(file: unknown, pointer: string): string | null {
  let schema: string | null = ''
  let value = file
  for (const key of pointerKeys(pointer)) {
    schema = schema === null ? null : memberSchema(schema, value, key)
    value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined
  }
  return schema
}

/** One error of the schema check. */
export interface SchemaError {
  /** JSON Pointer of the value in the file. */
  where: string
  keyword: string
  params: Record<string, unknown>
  /** The key in question, where a key of `where` itself breaks a rule for names. */
  name?: string
}

let ajv: Ajv2020 | null = null

function validator(pointer: string): ValidateFunction {
  if (!ajv) {
    // strict: Ajv refuses a schema with unknown keywords or ambiguous types. strictRequired is off
    // because if/then conditions require keys that their parent defines. strictNumbers: NaN and
    // Infinity, which an object made in code can hold, fail every number check.
    ajv = new Ajv2020({
      strict: true, strictRequired: false, strictNumbers: true, allowUnionTypes: true, allErrors: true,
    })
    ajv.addSchema(json)
  }
  const validate = ajv.getSchema(EXPERIMENT_SCHEMA.$id + (pointer && `#${pointer}`))
  if (!validate) throw new RangeError(`the experiment schema has nothing at ${pointer}`)
  return validate as ValidateFunction
}

/** Compiles the schema and each of its definitions, as far as that has not been done. */
export function compileSchema(): void {
  validator('')
  for (const name of Object.keys(EXPERIMENT_SCHEMA.$defs)) validator(`/$defs/${pointerToken(name)}`)
}

/** An error that only repeats another: `if` says that a branch failed, one of `oneOf` or `anyOf` why. */
const isEcho = ({ keyword, schemaPath }: ErrorObject): boolean =>
  keyword === 'if' || /\/(?:oneOf|anyOf)\/\d+\//.test(schemaPath)

/** What breaks a part of the schema in a value, in the schema's order; '' is the schema of a whole file. */
export function schemaErrors(pointer: string, value: unknown): SchemaError[] {
  const validate = validator(pointer)
  if (validate(value)) return []
  return validate.errors!.filter(error => !isEcho(error)).map(error => ({
    where: error.instancePath,
    keyword: error.keyword,
    params: error.params as Record<string, unknown>,
    ...(error.propertyName === undefined ? {} : { name: error.propertyName }),
  }))
}

/**
 * Whether a value has the form a part of the schema asks for, whatever may be wrong further inside
 * it: no error at the value itself, and none of its entries of the wrong type or incomplete.
 */
export function hasForm(pointer: string, value: unknown): boolean {
  return !schemaErrors(pointer, value).some(({ where, keyword }) =>
    where === '' || ((keyword === 'type' || keyword === 'required') && where.lastIndexOf('/') === 0))
}
