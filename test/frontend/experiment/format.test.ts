// The text form of experiment files (src/experiment/format.ts): one text for one content, nothing lost,
// and a layout that reads like the example of ADR-0005.
import { describe, expect, it } from 'vitest'
import {
  formatExperiment, isKnownVersion, neededVersion, parseExperimentText, pointerToken, validateExperiment,
  valueAt,
} from '../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../src/experiment/index.ts'
import { kindOf, schemaAt, schemaFor } from '../../../src/experiment/schema.ts'
import {
  adrExample, adrText, changedContexts, changedTmaze, contexts, contextsText, createRandom, hallway,
  lastKey, parentOf, pointersOf, readText, tmaze, tmazeText,
} from './helpers.ts'
import type { Json, Random } from './helpers.ts'

const parsed = (text: string): Json => {
  const { value, diagnostics } = parseExperimentText(text)
  expect(diagnostics).toEqual([])
  return value
}

/**
 * Parsing gives the content back, and formatting that gives the same text. The version is the only thing
 * that the formatter works out itself (see "the version").
 */
function check(file: Json): string {
  const text = formatExperiment(file)
  expect(parsed(text)).toEqual(isKnownVersion(file.version) ? { ...file, version: neededVersion(file) } : file)
  expect(formatExperiment(parsed(text))).toBe(text)
  expect(text).toMatch(/[^\n]\n$/)
  return text
}

describe('the layout', () => {
  it('is that of the example in ADR-0005, but for the lines there that are too long', () => {
    const text = check(adrExample())
    const lines = text.split('\n')
    const kept = adrText.split('\n').filter(line => line.length <= 100 || /"type": "box"/.test(line))
    // Every other line of the example is there as the record has it, in the same order
    let at = 0
    for (const line of kept) {
      const found = lines.findIndex((other, i) => i >= at && [line, `${line},`].includes(other))
      expect(found, line).toBeGreaterThanOrEqual(at)
      at = found + 1
    }
    expect(adrText.split('\n').length - kept.length).toBe(4)
    expect(text.slice(text.indexOf('  "task"'))).toBe(`  "task": {
    "stateMachine": {
      "initial": "run",
      "states": {
        "run": {
          "entry": [{ "trial": "start" }],
          "on": {
            "enter:endNorth": [
              {
                "do": [{ "reward": { "durationMs": 70 } }, { "trial": { "end": "rewarded" } }],
                "goto": "interTrial"
              }
            ],
            "enter:endSouth": [
              {
                "do": [{ "reward": { "durationMs": 70 } }, { "trial": { "end": "rewarded" } }],
                "goto": "interTrial"
              }
            ]
          }
        },
        "interTrial": {
          "entry": [
            { "display": "blank" },
            { "freeze": true },
            { "teleport": "start" },
            { "timer": { "start": "iti", "duration": 2 } }
          ],
          "on": {
            "timer:iti": [{ "do": [{ "display": "on" }, { "freeze": false }], "goto": "run" }]
          }
        }
      }
    },
    "end": { "maxTrials": 100 }
  }
}
`)
  })

  it('leaves a formatted file as it is', () => {
    expect(check(tmaze())).toBe(tmazeText)
    expect(check(contexts())).toBe(contextsText)
  })

  it('keeps to 100 columns, and to 120 for an object of plain values', () => {
    for (const text of [check(adrExample()), tmazeText, contextsText]) {
      const long = text.split('\n').filter(line => line.length > 100 && !line.includes('"description"'))
      expect(long.length).toBeGreaterThan(0)
      for (const line of long) {
        expect(line.length, line).toBeLessThanOrEqual(120)
        expect(line, line).toMatch(/^ *(?:"\w+": )?\{ [^{}]* \},?$/)
      }
    }
  })

  it('puts the plain values of a longer object side by side, and gives everything else a line', () => {
    const file = hallway(({ world }) => {
      world.objects = [{
        type: 'group', id: 'leftArm', label: 'Left of the junction, with its cue',
        position: [-31, 0, -106], yaw: 0,
        children: [{
          type: 'wall', id: 'leftArmNearWall', from: [-56.25, -99.5], to: [-7.125, -99.5], height: 12.5,
          thickness: 0.75, material: 'track', collider: 'auto',
        }],
      }]
      world.materials = { track: { color: '#808080' } }
      delete world.zones.endSouth
    })
    expect(check(file)).toContain(`
      "materials": { "track": { "color": "#808080" } },
      "objects": [
        {
          "type": "group", "id": "leftArm", "label": "Left of the junction, with its cue",
          "position": [-31, 0, -106], "yaw": 0,
          "children": [
            {
              "type": "wall", "id": "leftArmNearWall", "from": [-56.25, -99.5],
              "to": [-7.125, -99.5], "height": 12.5, "thickness": 0.75, "material": "track",
              "collider": "auto"
            }
          ]
        }
      ],
      "spawns": { "start": { "position": [0, 0, 0], "heading": 0 } },
      "zones": { "endNorth": { "position": [0, 5, 85], "size": [40, 10, 30] } }
    }
  },
`)
  })

  it('gives each entry of a collection its line, however short, and fills lines with a list of values', () => {
    const file = changedTmaze(({ world, states, task }) => {
      task.trials.factors.rewardMs.balancedShuffle = Array.from({ length: 40 }, (_, i) => 50 + i)
      task.trials.blocks = [{ id: 'a', trials: 1 }, { id: 'b', trials: 2 }]
      world.lights = [{ type: 'ambient' }, { type: 'point', position: [0, 9, 0] }]
      world.materials = { a: {}, b: {} }
      states.evaluate.always = [{ if: 'isCorrect', goto: 'run' }, { goto: 'iti' }]
    })
    const text = check(file)
    expect(text).toContain(`
      "lights": [
        { "type": "ambient" },
        { "type": "point", "position": [0, 9, 0] }
      ],
`)
    expect(text).toContain(`
      "materials": {
        "a": {},
        "b": {}
      },
`)
    expect(text).toContain(`
          "always": [
            { "if": "isCorrect", "goto": "run" },
            { "goto": "iti" }
          ]
`)
    expect(text).toContain(`
        "rewardMs": {
          "balancedShuffle": [
            50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71,
            72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89
          ]
        }
      },
      "blocks": [
        { "id": "a", "trials": 1 },
        { "id": "b", "trials": 2 }
      ]
    },
`)
  })

  it('writes the smallest file so that one can go on writing', () => {
    const file: ExperimentFile = {
      format: 'three-maze-experiment',
      version: '1.0',
      units: { length: 'cm' },
      worlds: { main: { fall: 'gravity', objects: [], spawns: { start: { position: [0, 0, 0] } } } },
      initialWorld: 'main',
    }
    expect(check(file)).toBe(`{
  "format": "three-maze-experiment",
  "version": "1.0",
  "units": { "length": "cm" },
  "worlds": {
    "main": {
      "fall": "gravity",
      "objects": [],
      "spawns": { "start": { "position": [0, 0, 0] } }
    }
  },
  "initialWorld": "main"
}
`)
  })
})

describe('the version', () => {
  const version = (file: Json): string => parsed(formatExperiment(file)).version

  it('is written as the content needs it, whatever the file says', () => {
    expect(version({ ...contexts(), version: '1.0' })).toBe('1.1')
    expect(version({ ...tmaze(), version: '1.1' })).toBe('1.0')
  })

  it('goes up with a second world and down again when that is gone', () => {
    const file = hallway(({ file, world }) => { file.worlds.other = structuredClone(world) })
    const text = formatExperiment(file)
    expect(parsed(text)).toEqual({ ...file, version: '1.1' })
    const back = parsed(text)
    delete back.worlds.other
    expect(formatExperiment(back)).toBe(formatExperiment(adrExample()))
  })

  it.each<[string, (parts: { world: Json, states: Json }) => void]>([
    ['a world with taskParams', ({ world }) => { world.taskParams = {} }],
    ['a switch', ({ states }) => { states.run.exit = [{ switchWorld: 'hallway' }] }],
    ['a switch that keeps the place', ({ states }) => { states.run.exit = [{ switchWorld: { world: 'hallway', keep: 'pose' } }] }],
    ['a sum', ({ states }) => { states.run.on['enter:endNorth'][0].do.push({ set: { n: { add: -1 } } }) }],
    ['an amount from a factor',
      ({ states }) => { states.run.always = [{ do: [{ reward: { volumeUl: { factor: 'v' } } }] }] }],
    ['the event of a switch', ({ states }) => { states.interTrial.on['world:switched'] = [] }],
  ])('goes up with %s', (_, change) => {
    expect(version(hallway(change))).toBe('1.1')
  })

  it('stays with a variable read by "set", which 1.0 has, too, and with a sky that is turned', () => {
    const file = changedTmaze(({ world, states }) => {
      world.environment.skybox.yaw = 30
      states.run.entry.push({ set: { choice: { var: 'lastChoice' } } })
    })
    expect(version(file)).toBe('1.0')
  })

  it('that this program does not know is left alone', () => {
    for (const other of ['1.2', '2.0', 1, null]) {
      expect(version({ ...contexts(), version: other })).toEqual(other)
    }
  })
})

describe('the content', () => {
  /** The same content with the keys of every object in another order, but for names an author chose. */
  function shuffled(value: Json, random: Random, at = '', root = value): Json {
    if (typeof value !== 'object' || value === null) return value
    if (Array.isArray(value)) return value.map((item, i) => shuffled(item, random, `${at}/${i}`, root))
    const entries = Object.entries(value).map(([key, child]): [string, Json] =>
      [key, shuffled(child, random, `${at}/${pointerToken(key)}`, root)])
    const { propertyNames } = schemaAt(kindOf(schemaFor(root, at)!, value))
    if (propertyNames) return Object.fromEntries(entries)
    const drawn = entries.map(entry => ({ entry, by: random.next() })).sort((a, b) => a.by - b.by)
    return Object.fromEntries(drawn.map(({ entry }) => entry))
  }

  it('alone decides the text: the order of the keys in the source does not', () => {
    const random = createRandom(3)
    for (let n = 0; n < 20; n++) {
      const [read, text] = n % 2 ? [tmaze, tmazeText] : [contexts, contextsText]
      const other = shuffled(read(), random)
      expect(JSON.stringify(other)).not.toBe(JSON.stringify(read()))
      expect(formatExperiment(other)).toBe(text)
    }
  })

  it('keeps the order of names that the author chose', () => {
    const file = changedTmaze(({ world }) => {
      world.zones = { zebra: world.zones.goalLeft, ant: world.zones.goalRight }
    })
    expect(Object.keys(parsed(formatExperiment(file)).worlds.tMaze.zones)).toEqual(['zebra', 'ant'])
    const worlds = changedContexts(({ file }) => {
      const { familiar, novel, rest } = file.worlds
      file.worlds = { rest, novel, familiar }
    })
    expect(Object.keys(parsed(formatExperiment(worlds)).worlds)).toEqual(['rest', 'novel', 'familiar'])
  })

  it('is written with the numbers and texts of JSON.stringify', () => {
    const numbers = [0.1, 1e21, 1e-7, 123456789.125, 5e-324, -273.15, 1.7976931348623157e308, 2 ** 53 - 1]
    const texts = ['"quoted"', 'back\\slash', 'new\nline', '\u0007', '左墙 \ud83d\ude00', '\u2028', '\ud800', '']
    const file = hallway(({ file, world, task }) => {
      file.meta = { title: texts.join('|'), description: texts[0] }
      task.variables = { a: { enum: [...numbers, ...texts], initial: texts[1] } }
      const box = { type: 'box', size: [1, 1, 1] }
      world.objects = numbers.map((x, i) => ({ ...box, id: `b${i}`, position: [x, -x, 0] }))
    })
    const text = check(file)
    for (const value of [...numbers, ...texts]) expect(text).toContain(JSON.stringify(value))
    // A length has no negative zero, and JSON.stringify writes none
    const negative = hallway(({ world }) => { world.objects[0].position = [-0, 0, 0] })
    expect(formatExperiment(negative)).toContain('"position": [0, 0, 0]')
  })

  it('survives in every form it can take, valid or not', () => {
    const random = createRandom(11)
    const values: Json[] = [
      null, 1, 'x', [], {}, [[1, 2], [3]], [{}], { a: { b: [1, { c: 2 }] } }, { 'a key/with~signs': 1, 7: 2 },
      'x'.repeat(150), Array.from({ length: 60 }, (_, i) => `name${i}`),
    ]
    for (let n = 0; n < 400; n++) {
      const file = n % 2 ? tmaze() : contexts()
      for (let k = 0; k < 3; k++) {
        const at = random.pick(pointersOf(file))
        const holder = valueAt(file, parentOf(at)) as Json
        const key = random.next() < 0.5 ? lastKey(at) : Array.isArray(holder) ? 0 : 'unheardOf'
        holder[key] = structuredClone(random.pick(values))
      }
      check(file)
    }
  })

  it('of keys the format does not know comes last, so that nothing is lost', () => {
    const file = hallway(({ file, world }) => {
      Object.assign(file, { rig: 'a.json', agent: { radius: 1 }, anything: 1 })
      world.objects = [{ colour: 'red', id: 'a', type: 'cube', size: [1, 2, 3] }]
    })
    const text = check(file)
    expect(text).toMatch(/\n {2}"rig": "a\.json",\n {2}"agent": \{ "radius": 1 \},\n {2}"anything": 1\n\}\n$/)
    expect(text).toContain('{ "type": "cube", "colour": "red", "id": "a", "size": [1, 2, 3] }')
  })

  it('leaves out keys without a value, and never writes a number as null', () => {
    const file = tmaze()
    file.worlds.tMaze.objects[0].label = undefined
    file.renderer = undefined
    expect(formatExperiment(file)).toBe(tmazeText.replace(/\n {2}"renderer": .*/, ''))
    for (const value of [NaN, Infinity, undefined, () => 1]) {
      const broken = hallway(({ world }) => { world.objects[2].position[1] = value })
      const what = typeof value === 'function' ? 'function' : String(value)
      expect(() => formatExperiment(broken)).toThrow(`at /worlds/hallway/objects/2/position/1, ${what}`)
    }
  })
})

describe('the migrated mazes in public/mazes', () => {
  const mazes = ['Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog']
  it.each(mazes)('%s is valid and formatted', (name) => {
    const text = readText(`../../../public/mazes/${name}/${name}.experiment.json`)
    expect(validateExperiment(parsed(text))).toEqual([])
    expect(formatExperiment(parsed(text))).toBe(text)
  })
})

describe('speed', () => {
  it('a file with 300 objects is written in a few milliseconds', () => {
    const file = tmaze()
    const { objects } = file.worlds.tMaze
    const wall = { type: 'wall', height: 12, thickness: 1.5, material: 'stem' }
    while (objects.length < 300) {
      const x = objects.length
      objects.push({ ...wall, id: `wall${x}`, from: [x, 0.5], to: [x, -100.25] })
    }
    formatExperiment(file)
    const times = Array.from({ length: 20 }, () => {
      const start = performance.now()
      formatExperiment(file)
      return performance.now() - start
    }).sort((a, b) => a - b)
    expect(times[10]).toBeLessThan(20)
  })
})
