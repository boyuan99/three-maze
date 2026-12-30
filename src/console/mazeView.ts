// What the live view of a session (liveView.ts) and a look round a maze (look.ts) have in common: an element with a
// picture, and words over it. What is drawn, and how, is the part of a Picture: of a maze of v0.3 (mazePicture.ts) as its
// stimulus window does it, of an experiment file (designPicture.ts) as the render host does.
//
// The graphics card is asked for nothing before somebody can see the element, and close() gives everything back, the
// graphics context at once: Chromium keeps 16 of them, in the one process that also draws the stimulus.
import type { Box3, Camera, PerspectiveCamera } from 'three'
import type { V0RendererOptions } from '../compat/v0/index.ts'

/** Where the animal is and which way it looks, as a row of positions says it: cm and rad */
export interface Standing { x: number, y: number, z: number, heading: number }

/** The stay of the animal in one world of an experiment. A maze of v0.3 is one stay without a name */
export interface Visit {
  world: string | null
  /** When it left the one before, ms since 1970, null for the first; and where it was then, null if nobody knows */
  since: number | null
  from: Standing & { world: string | null } | null
  /** What the stimulus shows of the way there, with its `duration` in seconds; null as long as nobody has told */
  transition: { type: 'cut' } | { type: 'blank' | 'fade', duration: number, color: string } | null
  /** The animal was not put anywhere: the world has changed around it */
  isInPlace: boolean
}

export interface Picture {
  /** Reads what it shows. It rejects if that cannot be drawn */
  load(): Promise<void>
  /** The part of loading that the graphics card does */
  start(canvas: HTMLCanvasElement, width: number, height: number): Promise<unknown>
  /** Of an experiment, a world that will be seen soon: what has to be read for it can be read now */
  expect(world: string | null): void
  /** ... and the stay of which something is to be seen from now on, at a time in ms since 1970 */
  turnTo(visit: Visit, time: number): void
  /** Whether everything is there that is to be seen now */
  readonly isThere: boolean
  /** In words, which images are missing; '' if none is */
  readonly missing: string
  /** The stimulus is black, or no longer */
  darken(isBlack: boolean): void
  /** Draws what the animal sees from there, at a time in ms since 1970 */
  show(at: Standing, time: number, visit: Visit): void
  /** The next picture is another one, even if the animal stands still */
  readonly isChanging: boolean
  /** The eye of an animal that stands there and looks `tilt` rad up, for a picture `shape` times as wide as high */
  eyeAt(at: Standing, tilt: number, shape: number): PerspectiveCamera
  /** Draws what a camera sees that somebody moves */
  draw(camera: Camera, isOutside: boolean): void
  /** Round each thing that is drawn */
  boxes(): Box3[]
  setSize(width: number, height: number): void
  /** The graphics card has restored the context, but nothing that was in it */
  renew(): void
  /** Gives back all that the graphics card holds of it, and the context */
  free(): void
}

/** Tests pass a stand-in, since Node has no WebGL */
export type RendererClass = V0RendererOptions['WebGLRenderer']

export interface MazeViewOptions {
  picture: Picture
  /** Class of the element; its words have the class <name>__words */
  name: string
  /** How the element lies in the page */
  style: string
  /** The size of the picture, px of the screen */
  width: number
  height: number
  /** Something has changed that decides whether there can be a picture */
  onChange?: () => void
}

export function createMazeView(place: HTMLElement, options: MazeViewOptions) {
  const { picture, name, style, width, height, onChange } = options
  const frame = document.createElement('div')
  frame.className = name
  frame.style.cssText = `position: relative; ${style}; background: #000; overflow: hidden`
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display: block; width: 100%; height: 100%'
  const note = document.createElement('p')
  note.className = `${name}__words`
  note.style.cssText = 'position: absolute; inset: 0; margin: 0; padding: 1em; display: grid; ' +
    'text-align: center; color: #fff; text-shadow: 0 0 4px #000; pointer-events: none'
  frame.append(canvas, note)
  place.append(frame)

  let isLoaded = false
  /** Its shaders are being compiled; three.js asks for them until they are, so nothing may be freed before */
  let warmUp: Promise<unknown> | null = null
  let isReady = false
  let isLost = false
  let isInView = true
  let isClosed = false
  /** Whether the last picture may be gone from the canvas */
  let isGone = true
  let trouble = ''

  const fail = (error: unknown) => {
    trouble = `The maze cannot be drawn: ${error instanceof Error ? error.message : String(error)}`
    onChange?.()
  }

  async function load(): Promise<void> {
    await picture.load()
    isLoaded = true
    if (!isClosed) onChange?.()
  }

  const onLost = () => {
    isLost = true
    onChange?.()
  }
  const onRestored = () => {
    isLost = false
    isGone = true
    picture.renew()
    onChange?.()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  const observer = new IntersectionObserver((entries) => {
    isInView = entries.at(-1)!.isIntersecting
    onChange?.()
  })
  observer.observe(frame)
  load().catch(fail)

  return {
    frame,
    canvas,
    /** Why there will be no picture; '' if nothing has gone wrong */
    get trouble() { return trouble },
    /** Why there is no picture yet, or not now; '' if there can be one */
    get waitsFor() { return isLost ? 'The graphics card has dropped the picture' : isReady && picture.isThere ? '' : 'Loading the maze' },
    get missing() { return isLoaded ? picture.missing : '' },
    get isGone() { return isGone },

    /** Whether somebody can see it. What was drawn before nobody could may be gone */
    isSeen(): boolean {
      if (document.hidden || !isInView) isGone = true
      return !document.hidden && isInView
    },
    /** Whether a picture can be drawn. The first time that it is asked, the graphics card makes ready for the maze */
    canDraw(): boolean {
      if (!isLoaded || trouble || isClosed) return false
      try {
        warmUp ??= picture.start(canvas, width, height).then(() => {
          isReady = true
          onChange?.()
        }, fail)
      } catch (error) {
        fail(error)
      }
      return isReady && !isLost && picture.isThere
    },
    /** Lets the picture draw; after an error there will be no other */
    draw(paint: () => void): void {
      try {
        paint()
        isGone = false
      } catch (error) {
        fail(error)
      }
    },
    setSize(width: number, height: number): void {
      picture.setSize(width, height)
      isGone = true
    },
    /** Words over the picture. With a reason why it is not right it is dimmed, or left out if it must not be seen */
    say(why: string, more = '', isHidden = false): void {
      note.textContent = [why, more].filter(Boolean).join('. ')
      note.style.placeContent = why ? 'center' : 'end center'
      canvas.style.opacity = isHidden ? '0' : why ? '0.25' : '1'
    },
    close(): void {
      if (isClosed) return
      isClosed = true
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      frame.remove()
      if (warmUp) warmUp.finally(picture.free)
      else picture.free()
    }
  }
}
