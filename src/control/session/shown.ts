// What the parts of a session draw from, wherever they stand: its picture from above, its trials, its outcomes and its events are the same on the page
// of the control window while it runs and in the window of its results (../results/). Each of the two provides it; what only the control window has, such
// as the steps, is in useControl().
import { inject } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import type { Design } from '../../console/design.ts'
import type { SeenSession } from '../../console/watch.ts'
import type { ShownScene } from '../../electron.d.ts'
import type { View } from '../view.ts'
import type { Size } from './size.ts'

export interface Shown {
  session: Readonly<Ref<SeenSession | null>>
  isRunning: Readonly<Ref<boolean>>
  /** The time that the page shows */
  now: Readonly<Ref<number>>
  /** Its maze or its worlds, as the stimulus window was given them; null as long as nobody knows them */
  scene: Readonly<Ref<ShownScene | null>>
  /** What a person has picked or chosen of it */
  view: Pick<View, 'picked' | 'pickedAt' | 'pointed' | 'eventsAs' | 'outcomesBy' | 'picture' | 'closing'>
  /** Of the page, CSS pixels */
  size: Readonly<Ref<Size>>
  /** Rises with every position of a session that runs (src/stores/session.js) */
  trackChanges(): number
  /** A short message at the foot of the page */
  tell(text: string): void
}

/** The experiment of v1 in a scene, as the live view and the maps take it: the same object as long as it is the same; null for a maze of v0.3 */
export const designOf = (scene: ShownScene | null): (NonNullable<ShownScene['design']> & Design) | null => scene?.design?.content ? scene.design as NonNullable<ShownScene['design']> & Design : null

export const SHOWN: InjectionKey<Shown> = Symbol('the session on the page')
export function useShown(): Shown {
  const shown = inject(SHOWN)
  if (!shown) throw new Error('useShown() outside a window that shows a session')
  return shown
}
