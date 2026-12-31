// When the designer draws: with every frame of the display, but beside a scene window at most some 20 times a second.
// All windows of the program share one process for the graphics card, and the picture in front of the animal comes
// first. The live view of the control window gives way as well (src/console/liveView.ts); docs/scene-designer.md says
// what that is worth.
//
// Nobody tells the designer that such a window opens or closes. So it asks while it draws, once a second.

/** From one picture to the next beside a scene, ms: a little less than three frames of 60 Hz, which vary. */
const LEAST_MS = 45
const ASK_MS = 1000

let isSceneOpen: () => Promise<boolean> = async () => false
let asked = -Infinity
let givesWay = false

/** `isOpen` tells whether a scene window is open. */
export function giveWayTo(isOpen: () => Promise<boolean>): void {
  isSceneOpen = isOpen
  asked = -Infinity
}

export interface Frames {
  request(work: (now: number) => void): number
  cancel(): void
}

/** requestAnimationFrame() for something that is drawn again and again, one picture after the other. */
export function createFrames(): Frames {
  let handle = 0
  let last = -Infinity
  return {
    request(work) {
      const due = (now: number): void => {
        if (now - asked >= ASK_MS) {
          asked = now
          isSceneOpen().then((is) => { givesWay = is }, () => {})
        }
        if (givesWay && now - last < LEAST_MS) handle = requestAnimationFrame(due)
        else work(last = now)
      }
      return handle = requestAnimationFrame(due)
    },
    cancel: () => cancelAnimationFrame(handle),
  }
}
