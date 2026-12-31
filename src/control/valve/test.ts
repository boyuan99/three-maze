// A test of the valve while no session is on: which valve, which pulses, how it goes and what has come of it. The page is ValvePage.vue; it is kept here
// because no session starts meanwhile (control.ts), and because the valve may be open when the page has gone. The main process has the pulses given by a
// program of its own (electron/valveTest.cjs), which holds to the limits, too. What was typed and weighed stays on this PC.
//
// Whether an animal is at the spout is asked at every visit of the page, and kept nowhere: enter() and leave().
import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'
import type { AskedOfValve, GivenByValve, Rig, ValveTested } from '../../electron.d.ts'
import { namesOn } from '../rest/onRig.ts'
import { readNumber, whyNot } from './limits.ts'
import type { InTheWay } from './limits.ts'
import { dateOf, perPulse, rowsOf } from './points.ts'
import type { Point } from './points.ts'
import type { TestNow } from './said.ts'

export type Which = AskedOfValve['valve']
/** One that can be tested. `name`: the output or the port that opens it */
export interface Valve { which: Which, name: string, isSimulated: boolean }
/** One test, from the press on */
export interface Tested { valve: Valve, asked: AskedOfValve, isSeries: boolean, at: number }

/** Of a PC for which nobody has chosen another one, as in v0.3 (backend/src/hallway_base.py) */
const USUAL_OUTPUT = 'Dev1/ao0', MOST_VOLTS = 10
const USUAL = { volts: '5', ms: '70', pulses: '100', every: '500' }
const OUTPUT = /^\/?[\w-]{1,255}\/ao\d{1,3}$/i
/** So much of a text is kept, and so many points */
const LONGEST = 60, MOST_POINTS = 200
/** Nearer to each other than this the pulses cannot be told apart by eye, ms */
const BLINKS_MS = 400

interface Around {
  /** The chosen rig file: null if there is none, undefined until somebody has looked */
  rig(): Rig | null | undefined
  /** The output that is chosen for this PC in the place of the files'; null if none is */
  outputOfPc(): string | null
  /** What else keeps the valve, or the person: why nothing can be tested now, or '' */
  isInTheWay(): string
  /** Nobody has said that the valve is closed */
  inDoubt(): void
}

/** NI-DAQmx and Windows make no difference between capital letters */
const isSame = (one: string, other = ''): boolean => one.toLowerCase() === other.toLowerCase()
const isText = (one: unknown): one is string => typeof one === 'string' && one.length <= LONGEST
const isAbove0 = (one: unknown): one is number => typeof one === 'number' && Number.isFinite(one) && one > 0
const isPoint = (one: Partial<Point> | null): one is Point => !!one && isText(one.of) && isText(one.date) && [one.ms, one.ul, one.mg, one.pulses].every(isAbove0)

export function createValveTest({ rig, outputOfPc, isInTheWay, inDoubt }: Around) {
  // ---- what is typed, and kept ----
  /** As it was typed. `output` is '' as long as nobody has typed another one than that of this PC */
  const texts = reactive({ output: '', ...USUAL }), points = shallowRef<readonly Point[]>([])
  /** null as long as nobody has chosen: then it is that of the rig file, if this has one */
  const chosen = ref<Which | null>(null)
  /** What stands here is on the disk, too. What could not be read there is not written over: it has all that was weighed */
  const isKept = ref(true)
  let isRead = false
  async function keep(): Promise<void> {
    isKept.value = isRead && await window.electron?.keepValveTest?.({ valve: chosen.value, texts: { ...texts }, points: points.value }) === true
  }
  void window.electron?.getValveTest?.().then((kept) => {
    // Another version may have written it
    const { valve, texts: its = {}, points: those } = (kept ?? {}) as { valve?: Which, texts?: Record<string, unknown>, points?: Point[] }
    chosen.value ??= valve === 'rig' || valve === 'output' || valve === 'simulated' ? valve : null
    for (const name of Object.keys(texts) as Array<keyof typeof texts>) if (isText(its?.[name])) texts[name] = its[name]
    if (Array.isArray(those)) points.value = those.filter(isPoint)
    isRead = true
    if (!isKept.value) void keep()
  }).catch((error: unknown) => { console.error('What was tested before is not known:', error) })
  watch([chosen, texts, points], keep)

  // ---- which valve ----
  const isChosenForPc = computed(() => outputOfPc() !== null), ofPc = computed(() => outputOfPc() ?? USUAL_OUTPUT), typedOutput = computed(() => (texts.output || ofPc.value).trim().replace(/^\//, ''))
  const reward = computed(() => rig()?.devices.find(({ role }) => role === 'reward') ?? null)
  const ofRig = computed((): Valve | null => {
    const { what } = reward.value ?? {}
    return what === undefined ? null : { which: 'rig', name: namesOn(rig()).waterOutput ?? /^port ([^,]+)/.exec(what)?.[1] ?? what, isSimulated: what === 'simulated' }
  })
  /** Why there is no valve of the rig file; '' if there is one, or nobody knows yet */
  const noRig = computed(() => {
    const its = rig()
    if (its === undefined) return ''
    return its === null ? 'No rig file is chosen.' : its.problems.length ? `The rig file cannot be used. ${its.problems[0]}` : ofRig.value ? '' : 'The rig file has no valve.'
  })
  /** null until it is known whether the rig file has one */
  const which = computed((): Which | null => chosen.value ?? (rig() === undefined ? null : noRig.value ? 'output' : 'rig'))
  const valve = computed((): Valve | null => ({
    rig: noRig.value ? null : ofRig.value, output: { which: 'output' as const, name: typedOutput.value, isSimulated: false }, simulated: { which: 'simulated' as const, name: 'simulated', isSimulated: true }
  })[which.value ?? 'rig'])

  // ---- which pulses ----
  const read = computed(() => ({ ms: readNumber(texts.ms, 'ms'), pulses: readNumber(texts.pulses, 'pulses?', { isWhole: true }), every: readNumber(texts.every, 'ms'), volts: readNumber(texts.volts, 'V', { most: MOST_VOLTS }) }))
  /** What one pulse, or the series, would be, or what is in the way of it */
  function plan(isSeries: boolean): { asked: AskedOfValve } | { inTheWay: InTheWay | null } {
    const { ms, pulses, every, volts } = read.value
    if (!valve.value || !('value' in ms)) return { inTheWay: null }
    // As long as one of the others is no number, what is in the way of the length is told all the same
    const isWhole = !isSeries || ('value' in pulses && 'value' in every), its = { ms: ms.value, pulses: !isSeries ? 1 : 'value' in pulses ? pulses.value : 2, everyMs: 'value' in every ? every.value : Infinity }
    const water = rig()?.water, inTheWay = whyNot(its, which.value === 'rig' && water ? water : null), isOutput = 'value' in volts && OUTPUT.test(typedOutput.value)
    if (inTheWay || !isWhole || (which.value === 'output' && !isOutput)) return { inTheWay }
    if (!isSeries) its.everyMs = 1000 // it asks for no next one
    return { asked: { valve: which.value!, output: typedOutput.value, volts: 'value' in volts ? volts.value : 0, ...its } }
  }
  const one = computed(() => plan(false)), series = computed(() => plan(true))
  /** At each field why it cannot be so, '' if it can. What keeps only the series from being given is said there, too */
  const whys = computed(() => {
    const { ms, pulses, every, volts } = read.value, first = [one.value, series.value].flatMap(its => 'inTheWay' in its && its.inTheWay || [])[0], at = (field: InTheWay['field']) => first?.field === field ? first.why : ''
    return {
      ms: 'why' in ms ? ms.why : at('ms'), pulses: 'why' in pulses ? pulses.why : at('pulses'), every: 'why' in every ? every.why : at('every'), volts: 'why' in volts ? volts.why : '', output: OUTPUT.test(typedOutput.value) ? '' : 'The card and its output are needed, such as Dev1/ao0.'
    }
  })

  // ---- the test ----
  /** Somebody has said, at this visit, that no animal is at the spout */
  const isClear = ref(false)
  /** From the press until the valve is closed */
  const isOn = ref(false)
  /** The last one, or the one that is on; what it says of its pulses; and what came of it, null as long as it is on */
  const last = shallowRef<Tested | null>(null), given = shallowRef<GivenByValve | null>(null), came = shallowRef<ValveTested | null>(null)
  /** The pulse that is open or was the last; since when it is open, or null; when the first one would have begun if none had come late */
  const pulse = ref(0), openedAt = ref<number | null>(null), beganAt = ref<number | null>(null)
  /** The program that had opened the valve is gone, and another one closes it */
  const isClosing = ref(false)
  const end = window.electron?.onValve?.((news) => {
    if (news.what !== 'test' || !isOn.value) return
    if ('isClosing' in news) {
      isClosing.value = true
      return
    }
    const { what: _, pulse: its, isOpen: is, ...more } = news
    openedAt.value = is ? Date.now() : null
    if (is) beganAt.value = Date.now() - (its - 1) * last.value!.asked.everyMs
    pulse.value = its
    given.value = more
  })
  onScopeDispose(() => {
    stop()
    end?.()
  })

  const refused = (why: string): ValveTested => ({ outcome: 'refused', why, mayBeOpen: false, given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null })
  /** Gives one pulse, or the series, if nothing is in the way: that says the page before the press */
  async function start(isSeries: boolean): Promise<void> {
    const what = plan(isSeries)
    if (isOn.value || !isClear.value || isInTheWay() || !('asked' in what)) return
    last.value = { valve: valve.value!, asked: what.asked, isSeries, at: Date.now() }
    given.value = came.value = beganAt.value = openedAt.value = null
    pulse.value = 0
    isClosing.value = false
    weighed.value = ''
    isOn.value = true
    let its: ValveTested
    try {
      its = await window.electron?.testValve?.(what.asked) ?? refused('Only the program itself can do that, and not a browser.')
    } catch (error) {
      console.error('What came of the test of the valve is not known:', error)
      its = { ...refused('Nobody has said what came of it.'), ...given.value as GivenByValve | null, outcome: 'unresolved', mayBeOpen: true }
    }
    came.value = its
    given.value = its
    openedAt.value = null
    isOn.value = isClosing.value = false
    if (its.mayBeOpen) inDoubt()
  }
  function stop(): void { if (isOn.value) void window.electron?.stopValveTest?.() }

  /** The pulses come too fast to be seen one by one */
  const isFast = computed(() => !!last.value?.isSeries && last.value.asked.everyMs < BLINKS_MS)
  /** The last test was one of the valve that is chosen now */
  const isOfThis = computed(() => !!last.value && last.value.valve.which === valve.value?.which && isSame(last.value.valve.name, valve.value.name))
  /** For the page. What came of another valve says nothing of this one: behind a simulated one the next press may give water */
  const state = computed((): TestNow => {
    const its = isOn.value || isOfThis.value
    return {
      valve: valve.value, isOn: isOn.value, isClear: isClear.value, last: its ? last.value : null, given: its ? given.value : null, came: its ? came.value : null, pulse: its ? pulse.value : 0,
      openedAt: openedAt.value, isFast: isFast.value, isClosing: isClosing.value, beganAt: beganAt.value, isInTheWay: isInTheWay()
    }
  })

  // ---- what was weighed ----
  const weighed = ref('')
  /** Of the last test. As long as it is in the table its water is not weighed twice */
  const itsPoint = shallowRef<{ of: Tested, point: Point } | null>(null)
  /** The last test, if its water can be weighed: a series that was given as a whole, or was stopped between two pulses */
  const toWeigh = computed(() => {
    const its = last.value, end = came.value
    if (itsPoint.value && itsPoint.value.of === its && points.value.includes(itsPoint.value.point)) return null
    return isOfThis.value && its?.isSeries && !its.valve.isSimulated && end && ['done', 'stopped'].includes(end.outcome) && end.given > 1 && !end.isCut && !end.mayBeOpen ? { of: its.valve.name, ms: its.asked.ms, pulses: end.given, at: its.at } : null
  })
  /** In mg, also from a scale that shows g */
  const weight = computed(() => /[^m]g$/i.test(weighed.value.trim()) ? readNumber(weighed.value, 'g', { times: 1000 }) : readNumber(weighed.value, 'mg'))

  return {
    texts, chosen, which, valve, ofPc, isChosenForPc, noRig, whys, one, series,
    /** Another output than that of this PC was tested, and stands there still: it can be taken for all experiments */
    otherOutput: computed(() => {
      const its = last.value
      return its?.valve.which === 'output' && which.value === 'output' && (came.value?.given ?? 0) > 0 && its.asked.output === typedOutput.value && !isSame(typedOutput.value, ofPc.value) ? typedOutput.value : null
    }),
    /** The one that stands there is that of this PC */
    isOutputOfPc: computed(() => isSame(typedOutput.value, ofPc.value)),
    /** ... and changes with it */
    followPc(): void { texts.output = '' },
    /** The field is left: '70 ms' is 70 now, and the output of this PC follows what is chosen for that */
    tidy(name: keyof typeof texts): void {
      if (name === 'output') texts.output = isSame(typedOutput.value, ofPc.value) ? '' : typedOutput.value
      else if ('value' in read.value[name]) texts[name] = String((read.value[name] as { value: number }).value)
    },
    isClear, isOn, came, state, start, stop,
    /** Somebody comes to the page: nobody has said anything of an animal yet */
    enter(): void { isClear.value = false },
    /** ... and goes: that closes the valve. Whether it was open */
    leave(): boolean {
      const wasOn = isOn.value
      stop()
      isClear.value = false
      return wasOn
    },

    // ---- for the calibration ----
    toWeigh, weighed, isKept,
    /** What one pulse gave by what was typed, or why nobody can say */
    perPulse: computed(() => !toWeigh.value || !weighed.value.trim() ? null : 'why' in weight.value ? { why: weight.value.why } : { ul: perPulse(weight.value.value, toWeigh.value.pulses) }),
    keepPoint(): void {
      const its = toWeigh.value, mg = weight.value
      if (!its || !('value' in mg)) return
      const { at, ...more } = its, point = { ...more, ul: perPulse(mg.value, its.pulses), mg: mg.value, date: dateOf(at) }
      points.value = [...points.value, point].slice(-MOST_POINTS)
      itsPoint.value = { of: last.value!, point }
      weighed.value = ''
    },
    removePoint(point: Point): void { points.value = points.value.filter(one => one !== point) },
    /** Those of the valve that is chosen, and how many there are of others */
    rows: computed(() => rowsOf(points.value.filter(({ of }) => isSame(of, valve.value?.name)))),
    others: computed(() => points.value.filter(({ of }) => !isSame(of, valve.value?.name)).length),
    /** What the rig file calls its valve */
    device: computed(() => reward.value?.name ?? 'valve')
  }
}
export type ValveTest = ReturnType<typeof createValveTest>
