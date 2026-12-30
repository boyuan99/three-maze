// The screens of this PC, and the one on which the stimulus opens. They have numbers, by which the pages name them, in the order in
// which the system gives them; two of one name are told apart by where they stand.
import { onScopeDispose, shallowRef } from 'vue'
import type { Screen } from '../electron.d.ts'

export function createScreens() {
  /** Empty in a browser, and until the system has told them */
  const all = shallowRef<Screen[]>([])
  /** The one on which a stimulus would open now */
  const chosen = shallowRef<Screen | null>(null)
  async function look(): Promise<void> {
    const [screens = [], screen = null] = await Promise.all([window.electron?.getDisplays?.(), window.electron?.stimulusDisplay?.()])
    all.value = screens
    chosen.value = screens.find(({ id }) => id === screen?.id) ?? null
  }
  const ends = window.electron?.onDisplaysChanged?.(() => { void look() })
  onScopeDispose(() => ends?.())
  void look()

  const numberOf = (screen: Screen): number => all.value.findIndex(({ id }) => id === screen.id) + 1
  return {
    all,
    chosen,
    numberOf,
    async choose(id: number): Promise<void> {
      window.electron?.setPreferredDisplay?.(id)
      await look()
    },
    /** 'on screen 2', for a button; '' as long as nobody knows */
    inWords: (screen = chosen.value): string => !screen ? '' : screen.isOwn ? 'on this screen' : `on screen ${numberOf(screen)}`,
    /** 'left of this one' */
    whereIs(screen: Screen): string {
      const own = all.value.find(({ isOwn }) => isOwn)
      if (screen.isOwn || !own) return 'this one'
      const across = ({ bounds: { x, width } }: Screen) => x + width / 2, down = ({ bounds: { y, height } }: Screen) => y + height / 2
      const dx = across(screen) - across(own), dy = down(screen) - down(own)
      return `${Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left of' : 'right of') : dy < 0 ? 'above' : 'below'} this one`
    },
  }
}
