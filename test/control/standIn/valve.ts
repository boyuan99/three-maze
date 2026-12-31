// The valve of the pretended PC while somebody tests it (electron/valveTest.cjs): the program that opens it, a second or so after the press, what it says
// before and behind each pulse, and what can go wrong with it. Whether so many pulses may be given the page has to know itself; here nothing is refused for that.
import type { AskedOfValve, GivenByValve, ValveNews, ValveTested } from '../../../src/electron.d.ts'

/** Python starts, and the card is opened, ms */
const STARTS_MS = 900, CLOSES_MS = 1500

export function createValve(tell: (news: ValveNews) => void) {
  const world = {
    /** The pulses last so much longer than they should, one after the other, ms */
    late: [0.1, 0, 0.2, 0, 0.1, 0.4] as number[],
    timing: 'software' as GivenByValve['timing'],
    /** In the words of the program: it cannot open the valve */
    refuses: '',
    /** Its program is killed at this pulse; and another one cannot close the valve either */
    diesAt: null as number | null,
    staysOpen: false,
    /** Its device hangs at this pulse, and nobody has said yet that it has closed */
    hangsAt: null as number | null,
    /** The disk takes nothing of what the page wants to keep */
    isDiskFull: false,
    /** What the page has kept */
    kept: {} as object,
  }
  let stop = (): void => {}, isOn = false
  /** The timers of the page run by the time of the state */
  function test({ ms, pulses, everyMs }: AskedOfValve): Promise<ValveTested> {
    const given: GivenByValve = { given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null }, { refuses, diesAt, staysOpen, hangsAt, timing } = world
    const timers: Array<ReturnType<typeof setTimeout>> = [], after = (wait: number, act: () => void) => { timers.push(setTimeout(act, wait)) }
    let openedAt: number | null = null, pulse = 0
    isOn = true
    return new Promise((resolve) => {
      const end = (outcome: ValveTested['outcome'], why = '', mayBeOpen = false) => {
        timers.forEach(clearTimeout)
        isOn = false
        resolve({ outcome, why, mayBeOpen, ...given })
      }
      stop = () => {
        if (openedAt !== null) Object.assign(given, { isCut: true, openMs: given.openMs + Date.now() - openedAt, timing })
        if (openedAt !== null) tell({ what: 'test', pulse, isOpen: false, ...given })
        end('stopped')
      }
      if (refuses) return after(STARTS_MS, () => end('refused', refuses))
      for (let n = 1; n <= pulses; n++) {
        const width = ms + world.late[n % world.late.length]!, at = STARTS_MS + (n - 1) * everyMs
        after(at, () => {
          pulse = n
          openedAt = Date.now()
          tell({ what: 'test', pulse, isOpen: true, ...given })
          if (n === diesAt || n === hangsAt) timers.forEach(clearTimeout)
          if (n !== diesAt) return
          after(300, () => tell({ what: 'test', isClosing: true }))
          after(300 + CLOSES_MS, () => end('unresolved', `The program that had opened the valve was gone without a word. ${staysOpen ? 'Another program could not close the valve. The card has gone.' : 'Another program has closed the valve.'}`, staysOpen))
        })
        after(at + ms, () => {
          openedAt = null
          Object.assign(given, { given: n, openMs: given.openMs + width, ...timing !== 'unreported' && { leastMs: Math.min(given.leastMs ?? width, width), meanMs: (given.openMs + width) / n, mostMs: Math.max(given.mostMs ?? width, width) }, timing })
          tell({ what: 'test', pulse, isOpen: false, ...given })
          if (n === pulses) end('done')
        })
      }
    })
  }
  return Object.assign(world, { test, stop: () => stop(), isOn: () => isOn })
}
