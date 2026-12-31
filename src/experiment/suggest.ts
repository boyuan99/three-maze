// Which name the author of an experiment file probably meant (ADR-0005 F4, F5; plan item TS-03): by
// edit distance over the names that are valid in the place, and by the words that people and language
// models bring from v0.3, from three.js and from plain English. A suggestion that is wrong costs more
// than none, so a name that is equally close to two others suggests neither.
import {
  FORMER_ACTION_NAMES, FORMER_EVENT_NAMES,
} from './vocabulary.generated.ts'

/**
 * Letter case and separators do not tell names apart when guessing: left_wall is leftWall. But what begins with one
 * keeps it: of the sides -x and +x of a zone, "x" says neither.
 */
const folded = (name: string): string => name.toLowerCase().replace(/(?<=.)[\s_-]+/g, '')
const sorted = (name: string): string => [...name].sort().join('')

/** Letters to insert, leave out, replace or swap with their neighbour to turn one text into another. */
export function editDistance(a: string, b: string): number {
  let beforeLast: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1))
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]
      if (swapped) cost = Math.min(cost, beforeLast[j - 2]! + 1)
      row.push(cost)
    }
    beforeLast = last
    last = row
  }
  return last[b.length]!
}

/** How far a name is from a candidate; null if they are no misspelling of each other. */
function distanceOf(name: string, candidate: string): number | null {
  const a = folded(name), b = folded(candidate)
  if (a === b) return 0
  const shorter = Math.min(a.length, b.length)
  if (shorter > 200) return null // no names but long texts, which would take long to compare
  // goal1 and goal2 are two things, not one of them misspelt
  if (a.replace(/\d+/g, '#') === b.replace(/\d+/g, '#')) return null
  // A word cut short, or with more behind it: "pos", "goalLeft" for goalL
  if (shorter >= 3 && (a.startsWith(b) || b.startsWith(a))) return Math.min(editDistance(a, b), 1.5)
  // The same letters in another order: "en" is "ne", although "eq" is one letter away, too
  const distance = editDistance(a, b) - (sorted(a) === sorted(b) ? 0.5 : 0)
  // By the shorter name: "lastChoice" is no misspelling of "choice", nor the other way round
  const limit = Math.max(1, Math.floor(0.4 * shorter))
  return distance <= limit && distance < shorter ? distance : null
}

/** The names closest to `name` among the candidates: none, one, or several that are equally close. */
export function closestAll(name: string, candidates: Iterable<string>): string[] {
  let best = Infinity
  let found: string[] = []
  for (const candidate of new Set(candidates)) {
    const distance = distanceOf(name, candidate)
    if (distance === null || distance > best) continue
    if (distance < best) found = []
    best = distance
    found.push(candidate)
  }
  return found
}

/** The one name that `name` is probably a misspelling of, or null. */
export function closest(name: string, candidates: Iterable<string>): string | null {
  const found = closestAll(name, candidates)
  return found.length === 1 ? found[0]! : null
}

/** Whether two names differ in one letter at most, so that one is surely a misspelling of the other. */
export function nearlySame(name: string, candidate: string): boolean {
  const distance = distanceOf(name, candidate)
  return distance !== null && distance <= 1
}

/** Whether an action had this name before (schema/vocabulary.json, formerNames): "water" was "reward". */
export const wasNamed = (action: string, former: string): boolean =>
  Object.entries(FORMER_ACTION_NAMES).some(([name, now]) => name === former && now === action)

/**
 * Words for keys that no misspelling explains, with what they may stand for, the likeliest first.
 * Only the names that are valid in the place count, so one word can serve several kinds of object.
 */
const KEY_WORDS: Record<string, readonly string[]> = {
  // objects, zones, spawns
  shape: ['type'], kind: ['type'], geometry: ['type'],
  name: ['id', 'label', 'title', 'start'], title: ['label'], text: ['label'], caption: ['label'],
  at: ['position'], center: ['position'], centre: ['position'], location: ['position'], origin: ['position'],
  translation: ['position'],
  angle: ['yaw', 'heading', 'rotation'], direction: ['heading', 'yaw'], euler: ['rotation'],
  facing: ['heading', 'yaw'],
  heading: ['yaw'], orientation: ['yaw', 'heading', 'rotation'], rotate: ['yaw', 'heading', 'rotation'],
  rotation: ['yaw', 'heading'], turn: ['yaw', 'heading'], yaw: ['heading', 'rotation'],
  dimensions: ['size'], extents: ['size'], scale: ['size'],
  r: ['radius'], h: ['height'], width: ['thickness'], depth: ['thickness'],
  sides: ['edges'], follows: ['edges', 'var'], factor: ['times'], multiply: ['times'], scaleby: ['times'],
  begin: ['from'], start: ['from', 'initial', 'initialWorld'], end: ['to', 'trial'], stop: ['to', 'cancel'],
  items: ['children'], members: ['children'], nodes: ['children', 'objects'], objects: ['children'],
  body: ['collider'], collide: ['collider'], collision: ['collider'], solid: ['collider'],
  // looks
  albedo: ['color'], diffuse: ['color'],
  map: ['texture', 'image'], file: ['image'], path: ['image'], source: ['image'], src: ['image'],
  url: ['image'],
  alpha: ['opacity'], brightness: ['intensity'], strength: ['intensity'], sky: ['skybox'],
  // task
  action: ['do'], actions: ['do'], then: ['do'],
  next: ['goto'], state: ['goto'], target: ['goto', 'world'], to: ['goto', 'world'],
  scene: ['world'], place: ['spawn', 'position'], locomotion: ['motion'], movement: ['motion'],
  stay: ['keep'], retain: ['keep'], preserve: ['keep'],
  plus: ['add'], increment: ['add'], increase: ['add'], by: ['add'],
  condition: ['if'], guard: ['if'], when: ['if'],
  enter: ['entry'], onenter: ['entry'], onentry: ['entry'], leave: ['exit'], onexit: ['exit'],
  events: ['on'], transitions: ['on'],
  default: ['initial'], value: ['initial'], options: ['enum', 'choice'], values: ['enum', 'choice'],
  reset: ['resetEachTrial'],
  delay: ['duration'], seconds: ['duration', 'maxDuration'], time: ['duration', 'maxDuration'],
  ms: ['durationMs'], ul: ['volumeUl'], volume: ['volumeUl'],
  id: ['start'], timer: ['start'], clear: ['cancel'],
  outcome: ['end', 'countOf'], result: ['end'], outcomes: ['countOf', 'among'],
  last: ['inLast'], of: ['inLast'], outof: ['inLast'], window: ['inLast'], only: ['among'],
  and: ['all'], or: ['any'], equals: ['eq'], is: ['eq'], variable: ['var'], parameter: ['param'],
  count: ['trials', 'countOf'], trials: ['maxTrials', 'inLast'], parameters: ['params'],
  low: ['min'], lowest: ['min'], high: ['max'], highest: ['max'], press: ['do'], onpress: ['do'],
  takeseffect: ['applies'], effective: ['applies'], from: ['applies'],
  operatorsetting: ['setting'], operatoractions: ['buttons'],
  random: ['choice'], range: ['uniform'], shuffle: ['balancedShuffle'], balanced: ['balancedShuffle'],
  maxrepeats: ['maxRun'], maxconsecutive: ['maxRun'], maxinarow: ['maxRun'], inarow: ['maxRun'],
  newseed: ['seedPerSession'], randomseed: ['seed', 'seedPerSession'],
  fsm: ['stateMachine'], machine: ['stateMachine'],
  ...Object.fromEntries(Object.entries(FORMER_ACTION_NAMES).map(([name, now]) => [folded(name), [now]])),
}

/** The same for values out of a fixed set. */
const VALUE_WORDS: Record<string, readonly string[]> = {
  cube: ['box'], cuboid: ['box'], block: ['box'],
  card: ['plane'], panel: ['plane'], poster: ['plane'], quad: ['plane'], rectangle: ['plane'],
  ball: ['sphere'], column: ['cylinder'], disc: ['cylinder'], disk: ['cylinder'], pillar: ['cylinder'],
  tube: ['cylinder'],
  centimeter: ['cm'], centimeters: ['cm'], centimetre: ['cm'], centimetres: ['cm'],
  millimeter: ['mm'], millimeters: ['mm'], millimetre: ['mm'], millimetres: ['mm'],
  meter: ['m'], meters: ['m'], metre: ['m'], metres: ['m'],
  basic: ['unlit'], meshbasicmaterial: ['unlit'], diffuse: ['lambert'], matt: ['lambert'], matte: ['lambert'],
  meshlambertmaterial: ['lambert'], pbr: ['standard'], meshstandardmaterial: ['standard'],
  both: ['double'], doubleside: ['double'], exponential: ['exp2'], bulb: ['point'], sun: ['directional'],
  bilinear: ['linear'], mipmap: ['trilinear'],
  fixed: ['auto'], solid: ['auto'], static: ['auto'], ghost: ['none'],
  black: ['blank'], off: ['blank', 'none'], show: ['on'],
  instant: ['cut'], immediate: ['cut'], jump: ['cut'],
  stop: ['freeze'], hold: ['freeze'], frozen: ['freeze'], run: ['continue'], move: ['continue'],
  place: ['pose'], position: ['pose'], location: ['pose'],
}

const wordsFor = (table: Record<string, readonly string[]>, name: string): readonly string[] => {
  const key = folded(name)
  return Object.hasOwn(table, key) ? table[key]! : []
}

/** How well a value would stand under a key: as it is, in another form, or not at all. */
export type Fit = 'as it is' | 'in another form' | 'not'

/**
 * The key that was meant by one the format does not know, among the keys that are valid there. Where
 * several come into question, the value decides: {"rotate": 90} is a yaw, {"rotate": [0, 90, 0]} a
 * rotation.
 */
export function meantKey(
  name: string, candidates: readonly string[], fit: (candidate: string) => Fit,
): string | null {
  const near = closestAll(name, candidates)
  // Nearly the same letters say more than any word list
  if (near.length === 1 && nearlySame(name, near[0]!)) return near[0]!
  const words = wordsFor(KEY_WORDS, name).filter(word => candidates.includes(word))
  const possible = [...new Set([...words, ...near])]
  const fits = possible.map(fit)
  for (const wanted of ['as it is', 'in another form'] as const) {
    if (fits.includes(wanted)) return possible[fits.indexOf(wanted)]!
  }
  // Nothing fits: a word still says what was meant, but not which of two names that are equally close
  return words[0] ?? (near.length === 1 ? near[0]! : null)
}

/** The key under which a value of the wrong form would be right: {"rotation": 45} is a yaw. */
export function otherKey(
  name: string, candidates: readonly string[], fit: (candidate: string) => Fit,
): string | null {
  return wordsFor(KEY_WORDS, name).find(word => candidates.includes(word) && fit(word) === 'as it is') ?? null
}

/** The value that was meant by one that is not among the allowed ones. */
export function meantValue(value: string, allowed: readonly string[]): string | null {
  return wordsFor(VALUE_WORDS, value).find(word => allowed.includes(word)) ?? closest(value, allowed)
}

/** Other words for the categories of task events; `zone_enter` was the prototypes' name for `enter`. */
const EVENT_WORDS: Record<string, string> = {
  leave: 'exit', left: 'exit', entered: 'enter', exited: 'exit', timeout: 'timer', elapsed: 'timer',
  ...Object.fromEntries(Object.entries(FORMER_EVENT_NAMES).map(([former, name]) => [folded(former), name])),
}

/** The category of a task event that was meant by one the format does not know. */
export function meantCategory(name: string, categories: readonly string[]): string | null {
  const word = folded(name)
  return Object.hasOwn(EVENT_WORDS, word) ? EVENT_WORDS[word]! : closest(name, categories)
}
