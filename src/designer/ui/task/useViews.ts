// The one renderer for the pictures of the page (./views.ts): made when the first picture is wanted and
// given up when the last component that shows any has gone, so that the World workspace and the walk
// have the graphics card to themselves.
import { onBeforeUnmount } from 'vue'
import { useDesigner } from '../context.ts'
import type { DesignerUi } from '../context.ts'
import { createViews } from './views.ts'
import type { AnimalViews } from './views.ts'

const shared = new WeakMap<DesignerUi, { views: AnimalViews, users: number }>()

export function useViews(): AnimalViews {
  const ui = useDesigner()
  let there = shared.get(ui)
  if (!there) shared.set(ui, there = { views: createViews(ui.model), users: 0 })
  const mine = there
  mine.users++
  onBeforeUnmount(() => {
    mine.users--
    // In a moment another may have come: a state's block is replaced, the workspace is not left
    setTimeout(() => {
      if (mine.users > 0 || shared.get(ui) !== mine) return
      shared.delete(ui)
      mine.views.dispose()
    }, 1000)
  })
  return mine.views
}
