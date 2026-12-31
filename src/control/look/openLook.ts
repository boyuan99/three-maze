// A press on Look: what is chosen in the list is shown in a window of its own (electron/lookWindow.cjs, LookWindow.vue), as it is now. What
// somebody changes later, such as the file of a maze or the screen of the animal, the next press on Look shows. In a browser there is neither an
// experiment on the list nor such a window.
import type { LookedAt } from '../../electron.d.ts'
import type { Control } from '../control.ts'

function chosenIn({ rest, screens }: Control): LookedAt | null {
  // The picture at the start has the shape of the screen on which the animal sees it
  const { width, height } = screens.chosen.value?.bounds ?? { width: 16, height: 9 }, aspect = width / height, { entry: { value: entry }, maze: { value: maze } } = rest
  if (!entry?.design) return maze?.config ? { name: maze.name, aspect, maze: maze.config } : null
  const { content, basePath, worlds } = entry.design, { eyeHeight } = rest.rig.now.value?.picture ?? {}
  return content === null ? null : { name: entry.name, aspect, design: { content, basePath }, worlds: [...worlds], world: rest.worldOf(entry.id), ...eyeHeight && { eyeHeight } }
}

export async function openLook(control: Control): Promise<void> {
  const what = chosenIn(control), { why } = what && await window.electron?.openLook?.(what) || {}
  if (why) control.tell(why)
}
