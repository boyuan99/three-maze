// Plain words for the messages of diagnostics about experiment files (plan item TS-03): what a place
// in the file is called (box "floor", state "run"), what a value should have been, and how a value or
// a list of names is quoted. The readers are experimenters, so no message names a JSON Schema keyword, and a
// guard is called what the scene designer calls it, a condition; the key "guards" keeps its name.
import { pointerKeys, pointerToken, valueAt } from './diagnostics.ts'
import { oneLine } from './format.ts'
import { isRecord } from './mend.ts'
import { definitionOf, schemaAt } from './schema.ts'
import type { SchemaNode } from './schema.ts'
import { TIMER_UNITS } from './timers.ts'
import { NODE_TYPES } from './types.ts'

/** "floor": a name or key in a message. */
export const quoted = (name: unknown): string => JSON.stringify(name)

/** A value as the file writes it, or what it is if that is too long for a message. */
export function shown(value: unknown): string {
  if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return String(value)
  let line: string | null
  try {
    line = oneLine(value, 60)
  } catch {
    line = null // NaN or undefined somewhere inside, which a value made in code can hold
  }
  if (line !== null) return line
  if (typeof value === 'string') return `${quoted(value.slice(0, 44))} …`
  if (Array.isArray(value)) return `a list of ${value.length === 1 ? '1 entry' : `${value.length} entries`}`
  return `an object with ${listed(Object.keys(value as object).slice(0, 4))}`
}

/** a, b and c */
export const enumerated = (texts: readonly string[], last = 'and'): string =>
  (texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')} ${last} ${texts.at(-1)}`)

/** "a", "b" and "c" */
export const listed = (names: readonly unknown[], last = 'and'): string => enumerated(names.map(quoted), last)

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Named collections of a world and of the task, and what one entry is called. */
const WORLD_ENTRIES = new Map([
  ['materials', 'material'], ['textures', 'texture'], ['spawns', 'spawn point'], ['zones', 'zone'],
])
const TASK_ENTRIES = new Map([['variables', 'variable'], ['buttons', 'button'], ['guards', 'condition']])
/** What the entries of a list are called, by the list's key. */
const LIST_ENTRIES = new Map([
  ['entry', 'an action'], ['exit', 'an action'], ['do', 'an action'], ['always', 'a transition'],
  ['all', 'a condition'], ['any', 'a condition'],
])

/** What the object or value at a pointer is called, with the named thing it belongs to. */
export function placeOf(root: unknown, pointer: string): string {
  const keys = pointerKeys(pointer)
  if (!keys.length) return 'the file'
  // The innermost thing with a name of its own on the way, and how many keys lead to it
  let place = ''
  let used = 0
  const name = (text: string, length: number) => {
    place = text
    used = length
  }
  const [top, second, third, fourth] = keys
  if (top === 'worlds' && second !== undefined) {
    name(`world ${quoted(second)}`, 2)
    const entry = WORLD_ENTRIES.get(third ?? '')
    if (entry && fourth !== undefined) name(`${entry} ${quoted(fourth)}`, 4)
    if (third === 'lights' && fourth !== undefined) name(`light ${Number(fourth) + 1}`, 4)
    if (third === 'environment' && (fourth === 'fog' || fourth === 'skybox')) name(`the ${fourth}`, 4)
    if (third === 'objects') {
      let length = 4
      while (keys.length >= length) {
        const node = valueAt(root, `/${keys.slice(0, length).map(pointerToken).join('/')}`)
        const { type, id } = isRecord(node) ? node : {}
        const kind = (NODE_TYPES as readonly unknown[]).includes(type) ? type : 'object'
        const which = typeof id === 'string' ? quoted(id) : `number ${Number(keys[length - 1]) + 1}`
        name(`${kind} ${which}`, length)
        if (keys[length] !== 'children') break
        length += 2
      }
    }
  } else if (top === 'task') {
    name('the task', 1)
    const entry = TASK_ENTRIES.get(second ?? '')
    if (entry && third !== undefined) name(`${entry} ${quoted(third)}`, 3)
    if (second === 'stateMachine') {
      name('the state machine', 2)
      if (third === 'states' && fourth !== undefined) name(`state ${quoted(fourth)}`, 4)
    }
    if (second === 'trials' && fourth !== undefined) {
      if (third === 'factors') name(`factor ${quoted(fourth)}`, 4)
      if (third === 'blocks') {
        const id = valueAt(root, `/task/trials/blocks/${pointerToken(fourth)}/id`)
        name(`block ${typeof id === 'string' ? quoted(id) : Number(fourth) + 1}`, 4)
      }
    }
  }
  // The parts of a condition with a name have no names of their own
  if (used === keys.length || place.startsWith('condition ')) return place
  const last = keys.at(-1)!
  const list = keys.at(-2)
  let part = quoted(last)
  if (/^\d+$/.test(last) && list !== undefined) {
    // /task/stateMachine/states/run/on/enter:goal/0, where the name of the list is the event's
    const atEvent = second === 'stateMachine' && keys.length === 7 && keys[4] === 'on'
    part = atEvent ? 'a transition' : LIST_ENTRIES.get(list) ?? `entry ${Number(last) + 1} of ${quoted(list)}`
  }
  return place ? `${part} of ${place}` : part
}

const underItsId = (one: string, example: string): string =>
  `an object with every ${one} under its id, such as ${example}`

/** What a value has to be, for the parts of the schema whose keywords do not say it well enough. */
const EXPECTED: Record<string, string> = {
  '/$defs/id': 'a name: a letter, then letters, digits or _',
  '/$defs/color': 'a colour written "#rrggbb"',
  '/$defs/assetPath': 'a path from the folder of this file, with forward slashes, such as "assets/wall.png"',
  '/$defs/vec3': 'three numbers, [x, y, z]',
  '/$defs/size3': 'three numbers above 0, [x, y, z]',
  '/$defs/size2': 'two numbers above 0, [across, up]',
  '/$defs/scalar': 'a text, a number, true or false',
  '/$defs/operand': 'a text, a number, true, false, or where to read one, such as {"var": "choice"}',
  '/$defs/addend': 'a number, or where to read one, such as {"factor": "bonus"}',
  '/$defs/assigned':
    'a text, a number, true, false, where to read one, such as {"var": "choice"}, or {"add": 1}',
  '/$defs/assignment': '{"var": "<variable>"}, {"param": "<parameter>"}, {"factor": "<factor>"} or {"add": 1}',
  '/$defs/worldRef': 'the id of a world, or where to read it, such as {"param": "context"}',
  '/$defs/switchWorld':
    'the id of a world, or an object such as {"world": "B", "transition": {"type": "blank", "duration": 2}}',
  '/$defs/worldSwitch': 'an object such as {"world": "B", "transition": {"type": "blank", "duration": 2}}',
  '/$defs/worldTransition': '{"type": "cut"}, or a blank or a fade such as {"type": "blank", "duration": 2}',
  '/$defs/source': '{"var": "<variable>"}, {"param": "<parameter>"} or {"factor": "<factor>"}',
  '/$defs/guardRef': 'a condition, such as {"var": "choice", "eq": "left"}, or the id of one',
  '/$defs/guard': 'written like {"var": "choice", "eq": "left"}',
  '/$defs/guard/properties/all': 'a list of conditions, such as [{"var": "choice", "eq": "left"}]',
  '/$defs/guard/properties/any': 'a list of conditions, such as [{"var": "choice", "eq": "left"}]',
  '/$defs/action': 'written like {"teleport": "start"}, with the name of one action',
  '/$defs/actions': 'a list of actions, such as [{"teleport": "start"}]',
  '/$defs/transition': 'written like {"do": [{"teleport": "start"}], "goto": "run"}',
  '/$defs/state/properties/on/additionalProperties': 'a list of transitions, such as [{"goto": "run"}]',
  '/$defs/state/properties/always': 'a list of transitions, such as [{"goto": "run"}]',
  '/$defs/reward': '{"durationMs": <milliseconds>} or {"volumeUl": <microlitres>}',
  '/$defs/timer':
    '{"start": "<timer>", "duration": <seconds>}, or "durationMs" in its place, or {"cancel": "<timer>"}',
  '/$defs/trial': '"start" or {"end": "<outcome>"}',
  '/$defs/action/properties/endSession': '{}',
  '/$defs/action/properties/set': 'an object with the new value of every variable, such as {"choice": "left"}',
  '/$defs/units': '{"length": "cm"}, "mm" or "m"',
  '/$defs/factor': '{"uniform": [low, high]}, {"choice": […]} or {"balancedShuffle": […]}',
  '/$defs/node': 'an object such as {"type": "box", "id": "floor", "size": [40, 1, 200]}',
  '/$defs/material': 'an object such as {"color": "#808080"}',
  '/$defs/texture': 'an object such as {"image": "assets/wall.png"}',
  '/$defs/spawn': 'an object such as {"position": [0, 0, 0], "heading": 0}',
  '/$defs/zone': 'an object such as {"position": [0, 5, 0], "size": [10, 10, 10]}',
  '/$defs/edges': 'an object with the sides that a setting moves, such as {"-x": {"var": "trialEndCm"}}',
  '/$defs/edge': 'an object such as {"var": "trialEndCm", "times": -1}',
  '/$defs/variable': 'an object such as {"initial": "none"}, or {"countOf": "correct", "inLast": 10}',
  '/$defs/plainVariable/properties/enum': 'a list of values, such as ["left", "right"]',
  '/$defs/countOf': 'an outcome, such as "correct", or a list of them',
  '/$defs/outcomes': 'a list of outcomes, such as ["correct", "error"]',
  '/$defs/setting': 'an object such as {"label": "Reward", "unit": "ms", "min": 40, "max": 300}',
  '/$defs/setting/properties/unit': 'a text of up to 10 characters',
  '/$defs/label': 'a text of 1 to 40 characters',
  '/$defs/button': 'an object such as {"label": "Give a reward", "do": [{"reward": {"durationMs": 70}}]}',
  '/$defs/values': 'a list of values, such as ["left", "right"]',
  '/$defs/factor/properties/weights': 'a list with a number for every value, such as [1, 3]',
  '/$defs/block': 'an object such as {"id": "main", "trials": 100}',
  '/$defs/block/properties/params': underItsId('parameter', '{"rewardMs": 70}'),
  '/$defs/state': 'an object such as {"entry": [], "on": {}}',
  '/$defs/skybox': 'an object such as {"image": "assets/sky.exr"}',
  '/$defs/light': 'an object such as {"type": "ambient", "intensity": 0.5}',
  '/$defs/fog': 'an object such as {"type": "exp2", "color": "#000000", "density": 0.02}',
  '/$defs/environment': 'an object such as {"background": "#808080"}',
  '/$defs/meta': 'an object such as {"title": "Linear track"}',
  '/$defs/renderer': 'an object such as {"shadows": true}',
  '/$defs/world': 'an object with "fall", "objects" and "spawns" at least',
  '/$defs/group/properties/children':
    'a list of objects, such as [{"type": "box", "id": "step", "size": [5, 1, 5]}]',
  '/$defs/task': 'an object with a "stateMachine" at least',
  '/$defs/stateMachine': 'an object such as {"initial": "run", "states": {"run": {"on": {}}}}',
  '/$defs/trials': 'an object such as {"blocks": [{"id": "main", "trials": 100}]}',
  '/$defs/end': 'an object such as {"maxTrials": 100}',
  '/$defs/record': 'an object such as {"perTrial": ["choice"]}',
  '/$defs/record/properties/perTrial': 'a list of names, such as ["choice"]',
  '/$defs/world/properties/objects':
    'a list of objects, such as [{"type": "box", "id": "floor", "size": [40, 1, 200]}]',
  '/$defs/world/properties/lights': 'a list of lights, such as [{"type": "ambient", "intensity": 0.5}]',
  '/$defs/trials/properties/blocks': 'a list of blocks, such as [{"id": "main", "trials": 100}]',
  // Named collections: people and language models write them as lists of objects with ids
  '/properties/worlds': 'an object with every world under its id, {"main": { … }}',
  '/$defs/world/properties/textures': underItsId('texture', '{"dots": {"image": "assets/dots.png"}}'),
  '/$defs/world/properties/materials': underItsId('material', '{"wall": {"color": "#808080"}}'),
  '/$defs/world/properties/spawns': underItsId('spawn point', '{"start": {"position": [0, 0, 0]}}'),
  '/$defs/world/properties/zones':
    underItsId('zone', '{"goal": {"position": [0, 5, 0], "size": [10, 10, 10]}}'),
  '/$defs/world/properties/taskParams': underItsId('parameter', '{"rewardMs": 70}'),
  '/$defs/task/properties/variables': underItsId('variable', '{"choice": {"initial": "none"}}'),
  '/$defs/task/properties/buttons':
    underItsId('button', '{"stop": {"label": "End the session", "do": [{"endSession": {}}]}}'),
  '/$defs/task/properties/guards': underItsId('condition', '{"isLeft": {"var": "choice", "eq": "left"}}'),
  '/$defs/trials/properties/factors': underItsId('factor', '{"iti": {"uniform": [2, 4]}}'),
  '/$defs/stateMachine/properties/states': underItsId('state', '{"run": {"on": {}}}'),
  '/$defs/state/properties/on':
    'an object with a list of transitions under every event, such as {"enter:goal": [{"goto": "run"}]}',
}

/** What the id under a key names; elsewhere an id is only a name of the right form. */
const ID_OF: Record<string, string> = {
  material: 'the id of a material', texture: 'the id of a texture', teleport: 'the id of a spawn point',
  goto: 'the id of a state', initial: 'the id of a state', initialWorld: 'the id of a world',
  spawn: 'the id of a spawn point',
  var: 'the id of a variable', param: 'the id of a parameter', factor: 'the id of a factor',
  start: 'the name of a timer', cancel: 'the name of a timer', end: 'an outcome, such as "rewarded"',
}

/** What the value of a part of the schema has to be: "three numbers, [x, y, z]". */
export function expected(schema: string, key?: string): string {
  const pointer = definitionOf(schema)
  if (pointer === '/$defs/vec2') return key === 'uniform' ? 'two numbers, [low, high]' : 'two numbers, [x, z]'
  if (pointer === '/$defs/amount') {
    const units = key === 'volumeUl' ? 'microlitres' : 'milliseconds'
    return `a number of ${units} above 0, or where to read it, such as {"param": "rewardSize"}`
  }
  if (pointer === '/$defs/duration') {
    return `a number of ${TIMER_UNITS[key === 'durationMs' ? key : 'duration'].words}, or where to read it, such as {"factor": "iti"}`
  }
  if (pointer === '/$defs/id' && key !== undefined && Object.hasOwn(ID_OF, key)) return ID_OF[key]!
  const phrase = EXPECTED[pointer]
  if (phrase) return phrase
  const node = schemaAt(pointer)
  if (node.enum) return listed(node.enum, 'or')
  if (node.const !== undefined) return quoted(node.const)
  switch (node.type) {
    case 'number': case 'integer': return numberRange(node)
    case 'boolean': return 'true or false'
    case 'string': return 'a text'
    case 'array': return 'a list, [ … ]'
    case 'object': return node.propertyNames ? 'an object with every one under its name, { "<name>": … }'
      : 'an object, { … }'
  }
  return 'another value'
}

function numberRange(node: SchemaNode): string {
  const noun = node.type === 'integer' ? 'a whole number' : 'a number'
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = node
  if (minimum !== undefined && maximum !== undefined) return `${noun} from ${minimum} to ${maximum}`
  if (exclusiveMinimum !== undefined) return `${noun} above ${exclusiveMinimum}`
  if (exclusiveMaximum !== undefined) return `${noun} below ${exclusiveMaximum}`
  return minimum === undefined ? noun : `${noun}, ${minimum} or more`
}
