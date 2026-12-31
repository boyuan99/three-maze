// What all drawing tools have in common. A tool says what it shows for a place of the pointer and what a
// press, a release and Enter do; the rest is here, once: the pen it draws with, typed numbers, Escape
// (drops what was begun, then goes back to the select tool), a release that follows an Escape and must
// not count, and what was begun in a world that is no longer the one on the plate.
import type { Stage, ToolFactory, ToolHandler, ToolPointer } from '../stage.ts'
import { createPen } from './pen.ts'
import type { Pen, PenOptions } from './pen.ts'

/**
 * One use of a tool, from choosing it to leaving it. All but follow() and press() is only called while
 * something is begun.
 */
export interface Drawing {
  /** Shows what there is so far for a place of the pointer. */
  follow(pointer: ToolPointer): void
  /**
   * Shows only what stands: the pointer has left the plate between two clicks, on its way to the view
   * cube for one, and what followed it would stray over the maze when that turns.
   */
  rest?(): void
  /** The button goes down; false if nothing can be begun here. */
  press(pointer: ToolPointer): boolean
  release(pointer: ToolPointer): void
  doubleClick?(pointer: ToolPointer): void
  /** Enter: what is shown now is right. */
  enter?(pointer: ToolPointer): void
  /** A key that belongs to no number; true if it was used. */
  key?(event: KeyboardEvent, pointer: ToolPointer): boolean
}

/**
 * Tells whether another world is being edited than when it was asked last, or a world of another
 * experiment. An experiment is known by its store of images, which is a new one with every file that is
 * opened: two worlds may have the same name.
 */
function watchWorld({ model }: Stage): () => boolean {
  let world = model.doc.worldId
  let images = model.assets
  return () => {
    if (model.doc.worldId === world && model.assets === images) return false
    world = model.doc.worldId
    images = model.assets
    return true
  }
}

export function drawingTool<Begun>(
  options: PenOptions,
  draw: (stage: Stage, pen: Pen<Begun>) => Drawing,
): ToolFactory {
  return stage => {
    // New with every use of the tool: nothing is called before enter() or after leave()
    let pen: Pen<Begun>
    let drawing: Drawing
    let isElsewhere: () => boolean
    /** Where the pointer was last; it has been somewhere as soon as something is begun. */
    let last: ToolPointer
    /** The pointer is on the plate. */
    let isOver = false
    /** 'spent': it is down, but what it was pressed for has been dropped. */
    let button: 'up' | 'down' | 'spent' = 'up'

    function drop(): void {
      pen.end()
      pen.wipe()
      if (button === 'down') button = 'spent'
    }
    /** What was begun, as far as it has come; a number that is typed counts wherever the pointer is. */
    function show(): void {
      if (isOver || pen.entry.text || !drawing.rest) drawing.follow(last)
      else drawing.rest()
    }
    const tool: ToolHandler = {
      enter() {
        pen = createPen(stage, options)
        drawing = draw(stage, pen)
        isElsewhere = watchWorld(stage)
        button = 'up'
        isOver = false
        stage.setCursor('crosshair')
      },
      leave() {
        pen.put()
      },
      move(pointer) {
        last = pointer
        isOver = true
        if (button !== 'spent') drawing.follow(pointer)
      },
      down(pointer) {
        last = pointer
        isOver = true
        button = drawing.press(pointer) ? 'down' : 'up'
        if (button === 'down') drawing.follow(pointer)
        return button === 'down'
      },
      up(pointer) {
        last = pointer
        button = 'up'
        if (pen.begun) drawing.release(pointer)
      },
      doubleClick(pointer) {
        if (pen.begun) drawing.doubleClick?.(pointer)
      },
      key(event) {
        if (event.key === 'Escape') return tool.cancel()
        if (!pen.begun) return false
        if (event.key === 'Enter' && drawing.enter) {
          if (!pen.refuse(last)) drawing.enter(last)
          return true
        }
        if (!pen.entry.key(event)) return drawing.key?.(event, last) ?? false
        drawing.follow(last)
        return true
      },
      cancel() {
        if (pen.begun) drop()
        else if (button !== 'spent') stage.events.onTool('select')
        return true
      },
      refresh() {
        if (isElsewhere()) {
          pen.forget()
          drop()
        } else if (pen.begun) show()
      },
      away() {
        isOver = false
        if (pen.begun) show()
        else pen.wipe()
      },
    }
    return tool
  }
}
