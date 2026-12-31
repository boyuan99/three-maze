// The JSON Schema of the experiment format (schema/experiment-v1.schema.json): it says the same as the
// types and as the vocabulary, closes every object, and carries what editors show: a description of
// every key, and the defaults the compiler applies.
import { fileURLToPath } from 'node:url'
import Ajv2020 from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../../../src/compiler/compileExperiment.ts'
import { SWITCH_DEFAULTS } from '../../../src/compiler/task.ts'
import { formatExperiment, pointerToken, valueAt } from '../../../src/experiment/index.ts'
import {
  EXPERIMENT_SCHEMA, kindOf, memberSchema, schemaAt, schemaErrors, schemaFor,
} from '../../../src/experiment/schema.ts'
import type { SchemaNode } from '../../../src/experiment/schema.ts'
import {
  ACTION_OPERATIONS, IDENTIFIER_PATTERN, PHASE1_ACTIONS, PHASE1_EVENT_PATTERN,
} from '../../../src/experiment/vocabulary.generated.ts'
import { adrExample, changedTmaze, contexts, pointersOf, readText, tmaze } from './helpers.ts'
import type { Json } from './helpers.ts'
import { differences } from './schemaTypes.ts'

const definitions = EXPERIMENT_SCHEMA.$defs
const TYPES = fileURLToPath(new URL('../../../src/experiment/types.ts', import.meta.url)).replace(/\\/g, '/')
const typesText = readText('../../../src/experiment/types.ts')

const NAMED = ['properties', '$defs']
const LISTED = ['allOf', 'anyOf', 'oneOf']
const SINGLE = ['items', 'additionalProperties', 'propertyNames', 'if', 'then', 'else', 'not']

/** Every schema in the schema, with its JSON Pointer. */
function* parts(node: SchemaNode, at = ''): Generator<[string, SchemaNode]> {
  yield [at, node]
  for (const [keyword, value] of Object.entries(node)) {
    if (SINGLE.includes(keyword) && value) yield* parts(value as SchemaNode, `${at}/${keyword}`)
    if (!NAMED.includes(keyword) && !LISTED.includes(keyword)) continue
    for (const [key, part] of Object.entries(value as Record<string, SchemaNode>)) {
      yield* parts(part, `${at}/${keyword}/${pointerToken(key)}`)
    }
  }
}
const allParts = [...parts(EXPERIMENT_SCHEMA)]
/** The keys that authors write: properties, but not those of conditions, which only select a kind. */
const allProperties = allParts.filter(([at]) => !/\/(?:if|not)$/.test(at)).flatMap(([at, { properties }]) =>
  Object.entries(properties ?? {}).map(([key, property]) => ({ at: `${at}/properties/${key}`, property })))

describe('the schema and the types', () => {
  it('agree key by key', () => {
    expect(differences(EXPERIMENT_SCHEMA, TYPES, typesText, 'ExperimentFile')).toEqual([])
  })

  it.each<[string, (schema: Json) => void, string]>([
    ['gains a key', (s) => { s.$defs.box.properties.visible = { type: 'boolean' } },
      '<"box">/visible: only in the schema'],
    ['loses a key', (s) => { delete s.$defs.texture.properties.filter },
      '/textures/*/filter: only in the types'],
    ['requires another key', (s) => { s.$defs.spawn.required.push('heading') },
      '/heading: required only in the schema'],
    ['requires a key no more', (s) => { s.$defs.units.required = [] },
      '/units/length: required only in the types'],
    ['knows another value', (s) => { s.$defs.fog.properties.type.enum.push('height') },
      '/fog/type: the type is "linear" | "exp2", the schema says "linear" | "exp2" | "height"'],
    ['opens an object', (s) => { delete s.$defs.end.additionalProperties },
      '/end: the schema leaves the object open'],
    ['takes a longer vector', (s) => { s.$defs.vec2.maxItems = 3 },
      'the type has 2 entries, the schema another number'],
    ['gains an action', (s) => { s.$defs.action.properties.setGain = { type: 'number' } },
      '/setGain: only in the schema'],
    ['takes a text for a duration', (s) => { s.$defs.duration.else.type = 'string' },
      '/timer/duration: the type is number, the schema says string'],
    ['knows another transition', (s) => { s.$defs.worldTransition.properties.type.enum.push('wipe') },
      '/transition/type: the type is "cut" | "blank" | "fade", '
      + 'the schema says "cut" | "blank" | "fade" | "wipe"'],
    ['fades without a colour', (s) => { delete s.$defs.fadeTransition.properties.color },
      '/transition<"fade">/color: only in the types'],
    ['counts without saying in how many', (s) => { s.$defs.trialCount.required.pop() },
      '/variables/*<countOf>/inLast: required only in the types'],
    ['counts one outcome only', (s) => { s.$defs.countOf = { type: 'string' } },
      '/countOf: the type is string | string[], the schema has one form'],
  ])('would not agree if the schema %s', (_, change, line) => {
    const schema = structuredClone(EXPERIMENT_SCHEMA)
    change(schema)
    expect(differences(schema, TYPES, typesText, 'ExperimentFile').join('\n')).toContain(line)
  })

  it.each<[string, [string, string], string]>([
    ['gained a key', ["  type: 'box'\n", "  type: 'box'\n  visible?: boolean\n"],
      '<"box">/visible: only in the types'],
    ['lost a key', ['  heading?: number\n', ''], '/heading: only in the schema'],
    ['made a key optional', ["  fall: 'gravity' | 'none'\n", "  fall?: 'gravity' | 'none'\n"],
      '/fall: required only in the schema'],
    ['knew another node', ['ShapeNode | GroupNode\n', "ShapeNode | GroupNode | { type: 'mesh', id: Id }\n"],
      '/type: the type is'],
    ['gained an action', ['  | { freeze: boolean }\n', '  | { freeze: boolean }\n  | { setGain: number }\n'],
      '/setGain: only in the types'],
    ['knew another transition', ["    type: 'blank' | 'fade'\n", "    type: 'blank' | 'fade' | 'wipe'\n"],
      '/transition/type: the type is'],
    ['let a count begin somewhere', ['  among?: Id[]\n', '  among?: Id[]\n  initial?: number\n'],
      '/variables/*<countOf>/initial: only in the types'],
  ])('would not agree if the types %s', (_, [before, after], line) => {
    expect(typesText).toContain(before)
    // The two lists of node types are checked against each other in types.ts; here only the types count
    const changed = typesText.replace(before, after).replace(' as const satisfies readonly NodeType[]', '')
    expect(differences(EXPERIMENT_SCHEMA, TYPES, changed, 'ExperimentFile').join('\n')).toContain(line)
  })
})

describe('the schema and the vocabulary (schema/vocabulary.json)', () => {
  it('have the same names', () => {
    const { id, event, action, timer, trial, trialEnd } = definitions
    const keys = (node: SchemaNode | undefined) => Object.keys(node!.properties!)
    expect(id!.pattern).toBe(IDENTIFIER_PATTERN)
    expect(event!.pattern).toBe(PHASE1_EVENT_PATTERN)
    expect(keys(action)).toEqual([...PHASE1_ACTIONS])
    expect(action!.properties!.display!.enum).toEqual([...ACTION_OPERATIONS.display])
    expect(keys(timer).filter(key => !key.startsWith('duration'))).toEqual([...ACTION_OPERATIONS.timer])
    expect([trial!.else!.const, ...keys(trialEnd)]).toEqual([...ACTION_OPERATIONS.trial])
  })
})

describe('the schema', () => {
  it('is valid JSON Schema 2020-12, and Ajv compiles it in strict mode', () => {
    const text = readText('../../../schema/experiment-v1.schema.json')
    expect(JSON.parse(text).$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    const ajv = new Ajv2020({ strict: true, strictRequired: false, allowUnionTypes: true })
    expect(ajv.validateSchema(EXPERIMENT_SCHEMA)).toBe(true)
    expect(schemaErrors('', adrExample())).toEqual([])
    expect(schemaErrors('', tmaze())).toEqual([])
    expect(schemaErrors('', contexts())).toEqual([])
  })

  it('uses every definition, and refers to none that is missing', () => {
    const used = new Set(allParts.flatMap(([, { $ref }]) => ($ref ? [$ref] : [])))
    expect([...used].sort()).toEqual(Object.keys(definitions).map(name => `#/$defs/${name}`).sort())
  })

  it('describes every key, where editors look for it', () => {
    expect(allProperties.length).toBeGreaterThan(140)
    for (const { at, property } of allProperties) {
      expect(property.description, at).toMatch(/^.{6,}\.$/s)
      // Editors merge a definition into the place that refers to it, and its description would win
      if (!property.$ref) continue
      const { description, default: preset } = schemaAt(property.$ref.slice(1))
      expect({ description, preset }, `what ${at} refers to`).toEqual({})
    }
  })

  it('declares the defaults, which are valid and those the compiler applies', () => {
    const declared = new Map(allProperties.flatMap(({ at, property }) =>
      (property.default === undefined ? [] : [[at, property.default] as const])))
    for (const [at, value] of declared) expect(schemaErrors(at, value), at).toEqual([])
    const at = (place: string) => {
      expect(declared.has(place), place).toBe(true)
      return declared.get(place)
    }
    // These two depend on the file's unit, so the schema says them in words
    const { gravity, wallThickness, ...others } = DEFAULTS
    const { world, wall } = definitions
    expect(world!.properties!.gravity!.description).toContain(`${gravity} cm/s²`)
    expect(wall!.properties!.thickness!.description).toContain(`${wallThickness} cm`)
    expect([...declared.keys()].filter(key => /\/(?:gravity|thickness)$/.test(key))).toEqual([])
    expect({
      shadows: at('/$defs/renderer/properties/shadows'),
      anisotropy: at('/$defs/renderer/properties/anisotropy'),
      antialias: at('/$defs/renderer/properties/antialias'),
      background: at('/$defs/environment/properties/background'),
      skyYaw: at('/$defs/skybox/properties/yaw'),
      skyLighting: at('/$defs/skybox/properties/lighting'),
      lightColor: at('/$defs/pointLight/properties/color'),
      intensity: at('/$defs/ambientLight/properties/intensity'),
      lightTarget: at('/$defs/directionalLight/properties/target'),
      castShadow: at('/$defs/directionalLight/properties/castShadow'),
      lightDistance: at('/$defs/pointLight/properties/distance'),
      decay: at('/$defs/pointLight/properties/decay'),
      filter: at('/$defs/texture/properties/filter'),
      shading: at('/$defs/material/properties/shading'),
      color: at('/$defs/material/properties/color'),
      opacity: at('/$defs/material/properties/opacity'),
      side: at('/$defs/material/properties/side'),
      emissive: at('/$defs/material/properties/emissive'),
      roughness: at('/$defs/material/properties/roughness'),
      metalness: at('/$defs/material/properties/metalness'),
      wallBase: at('/$defs/wall/properties/base'),
      edgeTimes: at('/$defs/edge/properties/times'),
    }).toEqual(others)
    const { transition, ...ofSwitch } = SWITCH_DEFAULTS
    expect(definitions.worldSwitch!.properties!.transition!.description).toContain(`Default: a ${transition}`)
    for (const kind of ['blankTransition', 'fadeTransition']) {
      expect({
        keep: at('/$defs/worldSwitch/properties/keep'),
        spawn: at('/$defs/worldSwitch/properties/spawn'),
        color: at(`/$defs/${kind}/properties/color`),
        motion: at(`/$defs/${kind}/properties/motion`),
      }).toEqual(ofSwitch)
    }
  })

  it('gives no object a key it does not describe: each kind refuses one, with one error there', () => {
    // The T-maze has every kind of object of 1.0 but the second kind of fog; the other file has those of 1.1
    const exp2 = { type: 'exp2', color: '#000000', density: 0.1 }
    const files = [tmaze(), changedTmaze(({ world }) => { world.environment.fog = exp2 }), contexts()]
    const seen = new Set<string>()
    for (const file of files) {
      for (const at of ['', ...pointersOf(file)]) {
        const value = valueAt(file, at)
        if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
        const kind = kindOf(schemaFor(file, at)!, value)
        if (schemaAt(kind).additionalProperties !== false) continue
        const changed = structuredClone(file)
        const target = valueAt(changed, at) as Json
        // An action, a reward and a source hold one key only, so there it takes the place of the other
        if (schemaAt(kind).maxProperties === 1) for (const key of Object.keys(target)) delete target[key]
        target.surprise = 1
        const errors = schemaErrors('', changed)
        const refused = errors.map(({ params }) => params.additionalProperty).filter(Boolean)
        expect(refused, `${at} (${kind})`).toEqual(['surprise'])
        expect(errors.every(e => e.where === at), `${at} (${kind})`).toBe(true)
        seen.add(kind)
      }
    }
    const objects = allParts.filter(([at]) => !/\/(?:if|not)$/.test(at))
    const closed = objects.filter(([, node]) => node.additionalProperties === false)
    expect([...seen].sort()).toEqual(closed.map(([at]) => at).sort())
    // and there is no object that is neither closed, nor a collection, nor a set of kinds that are
    const open = objects.filter(([, { type, additionalProperties }]) =>
      type === 'object' && additionalProperties === undefined)
    expect(open.map(([at]) => at).sort())
      .toEqual(['/$defs/fog', '/$defs/light', '/$defs/node', '/$defs/variable', '/$defs/worldTransition'])
    // A variable is told by its keys: the one kind has all of those that `if` names, the other none
    const { if: hasOne, then: one, else: other } = definitions.variable!
    const keysOf = (kind: SchemaNode) => Object.keys(schemaAt(kind.$ref!.slice(1)).properties!)
    expect(hasOne!.anyOf!.flatMap(({ required }) => required!)).toEqual(keysOf(one!))
    expect(keysOf(other!).filter(key => keysOf(one!).includes(key))).toEqual([])
    for (const [at, node] of open.filter(([, { allOf }]) => allOf)) {
      const kinds = node.allOf!.map(({ if: condition, then }) => {
        const { additionalProperties, properties } = schemaAt(then!.$ref!.slice(1))
        expect([additionalProperties, properties!.type!.const], at)
          .toEqual([false, condition!.properties!.type!.const])
        return properties!.type!.const
      })
      expect(kinds, at).toEqual(node.properties!.type!.enum)
    }
  })
})

describe('the way from a value to its part of the schema', () => {
  it.each([['a T-maze', tmaze], ['several worlds', contexts]])('leads to a definition for every value of %s',
    (_, read) => {
    const file = read()
    for (const at of pointersOf(file)) {
      const schema = schemaFor(file, at)
      expect(schema, at).not.toBeNull()
      expect(schemaErrors(schema!, valueAt(file, at)), at).toEqual([])
    }
  })

  it('takes the kind that `type` names, and the form a value has', () => {
    expect(memberSchema('/$defs/node', { type: 'wall' }, 'from')).toBe('/$defs/vec2')
    expect(memberSchema('/$defs/node', { type: 'box' }, 'from')).toBeNull()
    expect(kindOf('/$defs/node', { type: 'cube' })).toBe('/$defs/node')
    expect(kindOf('/$defs/guardRef', 'isCorrect')).toBe('/$defs/id')
    expect(kindOf('/$defs/guardRef', { not: 'isCorrect' })).toBe('/$defs/guard')
    expect(kindOf('/$defs/switchWorld', 'rest')).toBe('/$defs/id')
    expect(kindOf('/$defs/switchWorld', { world: 'rest' })).toBe('/$defs/worldSwitch')
    expect(kindOf('/$defs/assigned', { add: 1 })).toBe('/$defs/assignment')
    expect(kindOf('/$defs/countOf', 'correct')).toBe('/$defs/id')
    expect(kindOf('/$defs/countOf', ['correct'])).toBe('/$defs/outcomes')
    expect(kindOf('/$defs/variable', { initial: 0 })).toBe('/$defs/plainVariable')
    // also where only one of its keys is there
    for (const count of [{ countOf: 'correct' }, { inLast: 10 }, { among: [] }]) {
      expect(kindOf('/$defs/variable', count)).toBe('/$defs/trialCount')
    }
    expect(kindOf('/$defs/timer', { cancel: 'iti' })).toBe('/$defs/timer')
    expect(schemaFor(tmaze(), '/task/stateMachine/states/run/on/enter:goalLeft/0/goto')).toBe('/$defs/id')
    expect(schemaFor(tmaze(), '/worlds/tMaze/walls')).toBeNull()
  })

  it('has the keys in the order in which the formatter writes them', () => {
    // The order is the schema's, so it is right once `type` and `id` lead and the rest reads well
    for (const kind of ['box', 'plane', 'cylinder', 'sphere', 'wall', 'group']) {
      expect(Object.keys(definitions[kind]!.properties!).slice(0, 3)).toEqual(['type', 'id', 'label'])
    }
    expect(Object.keys(EXPERIMENT_SCHEMA.properties!)).toEqual([
      '$schema', 'format', 'version', 'meta', 'units', 'renderer', 'worlds', 'initialWorld', 'task',
    ])
    expect(formatExperiment(adrExample())).toMatch(/^\{\n {2}"format"/)
  })
})
