// The rig file that is chosen for the sessions of v1, as the main process says of it (electron/rig.cjs). It is asked for as soon as an experiment of
// v1 is chosen, and again when that may be another answer: after somebody was in another window, where he may have edited the file, and after a
// session, once its window has gone: before that the main process looks at nothing, and says what it knew, such as how much room the disk had. While
// one starts or runs nothing is asked: the check of a file takes the processor for about a second.
import { onScopeDispose, shallowRef, watch } from 'vue'
import type { Rig } from '../../electron.d.ts'

/** `isWanted`: whether what is chosen needs it. `isOn`: whether a session starts or runs */
export function createRig(isWanted: () => boolean, isOn: () => boolean) {
  /** undefined until somebody has looked, null if none is chosen */
  const now = shallowRef<Rig | null | undefined>()
  /** The paths of those that can be chosen without looking for them, the chosen one first */
  const files = shallowRef<readonly string[]>([])

  /** What an answer says holds until the next one: a page that knows nothing of the rig for a moment would flicker */
  async function take(answer: Promise<Rig | null> | undefined): Promise<void> {
    try {
      now.value = await answer ?? null
      files.value = await window.electron?.getRigFiles?.() ?? []
    } catch (error) {
      console.error('What the rig file says is not known:', error)
    }
  }
  async function look(): Promise<void> {
    if (isWanted() && !isOn()) await take(window.electron?.getRig?.())
  }
  const onFocus = () => { void look() }
  watch([isWanted, isOn], onFocus, { immediate: true })
  window.addEventListener('focus', onFocus)
  const ends = [
    window.electron?.onRigChanged?.((rig) => { now.value = rig }), window.electron?.onSceneWindowsChanged?.((isOpen) => { if (!isOpen) void look() })
  ]
  onScopeDispose(() => {
    window.removeEventListener('focus', onFocus)
    for (const end of ends) end?.()
  })
  return {
    now, files,
    /** One of `files`, or whichever a person finds in the dialog */
    choose: (file?: string): Promise<void> => take(file === undefined ? window.electron?.chooseRig?.() : window.electron?.chooseRig?.(file)),
  }
}
