// What the interface remembers from one time to the next (src/designer/app/workbench.ts): how one likes to
// work, never what one was doing, and nothing that a broken or an older storage says.
import { describe, expect, it } from 'vitest'
import { defaultWorkbench, loadWorkbench, saveWorkbench, WORKBENCH_KEY } from '../../../../src/designer/app/workbench.ts'
import type { Workbench } from '../../../../src/designer/app/workbench.ts'

/** A storage as the page has it, with this text in it at first. */
function storage(text: string | null = null) {
  let kept = text
  return {
    getItem: (key: string) => key === WORKBENCH_KEY ? kept : null,
    setItem: (key: string, value: string) => { if (key === WORKBENCH_KEY) kept = value },
  }
}
const kept = (values: unknown) => loadWorkbench(storage(JSON.stringify(values)))

describe('the workbench', () => {
  it('comes back as one likes it, but with nothing of what one was doing', () => {
    const bench: Workbench = {
      ...defaultWorkbench(), screen: 'edit', workspace: 'task', tool: 'wall', view: 'back', dialog: { name: 'sky' },
      shading: 'stimulus', cutaway: false, theme: 'dark', smooth: true, scale: 1.1, panels: { tree: false, inspector: true, tray: true },
    }
    bench.overlays.zones = false
    bench.snap.grid = 5
    bench.sizes.tree = 300
    const memory = storage()
    saveWorkbench(bench, memory)
    const { shading, cutaway, theme, smooth, scale, panels, overlays, snap, sizes } = bench
    expect(loadWorkbench(memory)).toEqual({ ...defaultWorkbench(), shading, cutaway, theme, smooth, scale, panels, overlays, snap, sizes })
  })

  it('leaves at the default what no longer fits', () => {
    expect(kept({
      shading: 'drawn', cutaway: 'no', theme: 'blue', smooth: 1, scale: 9, snap: { grid: 0.3 }, sizes: { tree: 'wide', inspector: -4 }, overlays: null, more: true,
    })).toEqual(defaultWorkbench())
    for (const text of [null, '', '{', 'null', '7', '"text"']) expect(loadWorkbench(storage(text))).toEqual(defaultWorkbench())
  })

  it('does without a storage that is full or closed', () => {
    const closed = { setItem: () => { throw new Error('QuotaExceededError') } }
    expect(() => saveWorkbench(defaultWorkbench(), closed)).not.toThrow()
  })
})
