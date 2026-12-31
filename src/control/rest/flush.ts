// Flushing the line of the valve of the rig, before the first animal of a day: the main process opens the valve once, while no session is on
// (electron/flush.cjs). The panel of it is FlushLine.vue; how it stands is kept here, because nothing starts meanwhile (control.ts), and because
// what came of it counts also when the panel has gone: the valve may be open.
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { capital } from '../../console/words.ts'
import type { Flushed } from '../../electron.d.ts'
import { long } from './onRig.ts'

/** What came of it, in words */
export function flushedInWords({ outcome, ms, why }: Flushed): { text: string, isBad: boolean } {
  if (outcome === 'done') return { text: ms === null ? 'The time is over.' : `The valve was open for ${long(ms)}.`, isBad: false }
  const words = `${capital(why)}${/[.!?]$/.test(why) ? '' : '.'}`
  return { text: outcome === 'refused' ? `The valve was not opened. ${words}` : words, isBad: outcome !== 'truncated' }
}

/** `inDoubt`: nobody has said that the valve is closed */
export function createFlush(inDoubt: () => void) {
  const isOn = ref(false), came = shallowRef<Flushed | null>(null), isClosing = ref(false)
  const end = window.electron?.onValve?.((news) => { if (news.what === 'flush' && 'isClosing' in news) isClosing.value = isOn.value })
  onScopeDispose(() => end?.())
  return {
    /** From the press until the valve is closed */
    isOn,
    /** The program that had opened it is gone without a word, and another one is closing it */
    isClosing,
    /** What came of the last one, in words; null as long as nothing has */
    said: computed(() => came.value && flushedInWords(came.value)),
    async start(ms: number): Promise<void> {
      if (isOn.value) return
      isOn.value = true
      came.value = null
      try {
        came.value = await window.electron?.flushLine?.(ms) ?? { outcome: 'refused', ms: null, why: 'Only the program itself can do that, and not a browser.', mayBeOpen: false }
      } catch (error) {
        console.error('What came of the flush is not known:', error)
        came.value = { outcome: 'unresolved', ms: null, why: 'Nobody has said what came of it.', mayBeOpen: true }
      }
      isOn.value = isClosing.value = false
      if (came.value.mayBeOpen) inDoubt()
    },
    /** Closes the valve at once, if one is on */
    stop(): void { if (isOn.value) void window.electron?.stopFlush?.() },
    forget(): void { came.value = null }
  }
}
