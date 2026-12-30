// What a start of the experiment of v0.3 that is chosen would open and give (session.describe), and which ports Windows has: asked before somebody
// presses Run, and again whenever it may have changed. That is with another choice, with an edit of the file, when the window gets the focus, and after a
// session. A cable can come out while nobody touches the window, so for the ports alone it is asked every few seconds. While a session starts or runs
// nothing is asked, because that comes first.
//
// An answer holds as long as the file is the same, so that the page does not jump from one question to the next.
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import type { ExperimentDescription } from '../../console/sessionLink.js'
import type { Look } from '../../console/voice.ts'
import type { Port } from '../../console/words.ts'
import type { useSessionStore } from '../../stores/session.js'

export type Description = ExperimentDescription
export interface Described {
  /** null if there is no answer */
  description: Description | null
  /** Why a start would fail, in the words of the backend; '' if it says nothing of that */
  why: string
}
/** An experiment file, and the version of it: another one as soon as somebody has edited it */
interface FileOfNow { file: string, hash: string }

/** Along the list with the arrow keys not every experiment is asked for: its file runs for the answer. ms */
const APART_MS = 150
/** What was known of the choice before stands for the new one for so long, or the first line of the page would flicker. ms */
const HOLDS_MS = 400
/** For so long at most the page calls a rig ready whose cable is out, or misses one that is in again. Windows tells its ports in some ms. ms */
const PORTS_MS = 3000
/** Words of the link itself (src/console/sessionLink.js): they say nothing of the file */
const NO_ANSWER = /^(?:There is no link to the backend|The backend has not answered|The connection broke before|The backend failed: )/

/** Whether the data can be written, as far as Windows says: a start makes a folder that is not there, unless there is no such disk */
export function canWrite({ path, isThere, freeBytes, canWrite: isTried }: Description['folder']): boolean | null {
  return isTried ?? (path === null || isThere === null ? null : isThere || freeBytes !== null)
}

/** `isOn`: whether a session starts or runs, for which nothing is asked. `chosen`: the file of what is chosen, unless it is of v1. Then `portsOnly` says
 *  whether a rig file names a port */
export function createDescriptions(session: ReturnType<typeof useSessionStore>, isOn: () => boolean, chosen: () => FileOfNow | null, portsOnly: () => boolean) {
  const answers = shallowRef<ReadonlyMap<string, Described & { hash: string }>>(new Map())
  /** They hold for every experiment, so the newest counts, whichever was asked for. undefined until somebody has looked, null if Windows does not say */
  const ports = shallowRef<readonly Port[] | null | undefined>()
  const canAsk = () => session.link.state === 'observing' && !isOn()
  /** Without a file it answers what holds for the rig alone */
  const describe = session.describe as (file?: string) => Promise<{ description: Description | null, words: string }>

  let next: ReturnType<typeof setTimeout> | undefined, askedAt = -Infinity
  function askSoon(): void {
    clearTimeout(next)
    next = setTimeout(ask, Math.max(0, askedAt + APART_MS - performance.now()))
  }
  async function askPorts(): Promise<void> {
    const { description } = await describe()
    if (description) ports.value = description.ports
  }
  async function ask(): Promise<void> {
    const its = chosen()
    if (!canAsk()) return
    if (!its) return portsOnly() ? askPorts() : undefined
    askedAt = performance.now()
    const { file, hash } = its, { description, words } = await describe(file)
    if (isOn()) return // it may have been refused for that, which says nothing of the file
    if (description) ports.value = description.ports
    const isNoAnswer = !description && NO_ANSWER.test(words), before = answers.value.get(file)
    if (isNoAnswer && before?.hash === hash) return
    answers.value = new Map(answers.value).set(file, { hash, description, why: description || isNoAnswer ? '' : words })
  }
  watch([() => chosen()?.file, () => chosen()?.hash, portsOnly, () => session.link.state === 'observing', isOn], askSoon, { immediate: true })
  window.addEventListener('focus', askSoon)

  /** Of an experiment, as its file is now; null until the answer is there */
  function of({ file, hash }: FileOfNow): Described | null {
    const answer = answers.value.get(file)
    return answer?.hash === hash ? answer : null
  }
  const own = computed((): Look | null => {
    const its = chosen(), answer = its && of(its)
    if (!answer) return null
    const { description } = answer
    return { port: description?.port ?? null, ports: ports.value ?? null, canWrite: description && canWrite(description.folder) }
  })

  const held = shallowRef<Look | null>(null)
  let letGo: ReturnType<typeof setTimeout> | undefined
  watch(own, (now) => {
    clearTimeout(letGo)
    if (now) held.value = now
    else letGo = setTimeout(() => { held.value = null }, HOLDS_MS)
  }, { flush: 'sync' })
  const look = computed(() => own.value ?? held.value)

  const looking = setInterval(() => {
    if ((own.value?.port || portsOnly()) && canAsk() && !document.hidden) void askPorts()
  }, PORTS_MS)

  onScopeDispose(() => {
    window.removeEventListener('focus', askSoon)
    clearTimeout(next)
    clearTimeout(letGo)
    clearInterval(looking)
  })
  return {
    of,
    ports,
    /** What the voice line says of the rig (src/console/voice.ts); null as long as nobody has looked */
    look,
    /** Its answer is on the way: the cells have nothing to say yet */
    isAsking: computed(() => chosen() !== null && own.value === null && canAsk())
  }
}
