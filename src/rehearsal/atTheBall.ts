// The motion worker's part in a rehearsal: it lets the walker see (./witness.ts), and has ready for the next heartbeat what whoever rolls the
// ball wants last: the walker, over its port, or a person at the window of the stimulus. Nothing of it touches a pose.
//
// The walker is asked only while the rig runtime says that it rolls the ball: it gives way to a person at any window. Those at this one say
// 20 times a second how they want it, and once that it is to stop (src/console/drive.js).
import type { MotionLink, MotionLinkOptions } from '../motion/link.ts'
import type { ToRenderHost, WorkerStatus } from '../motion/port.ts'
import type { HeartbeatDrive } from '../protocol/linkTypes.ts'
import type { Turned } from './mouseLook.ts'
import type { FromWalker, Parts, Sight, ToWalker } from './port.ts'
import { witnessed } from './witness.ts'

/** A word that is older than this is not repeated, or the animal would run on for ever: whoever has said it hangs, or their last word was lost. ms */
const HOLDS_MS = 500
/** A walker that walks answers every sample. One that has said nothing for so long never will: its worker has died, or hangs. ms */
const SILENT_MS = 5000

type Port = Pick<MessagePort, 'postMessage' | 'onmessage'>

export function createAtTheBall(port: Port, link: () => Pick<MotionLink, 'tellTrouble'> | null, now: () => number) {
  const post = (message: ToWalker) => port.postMessage(message)
  let walks = false
  let wanted: Parts | null = null
  /** Of a person. `isLast`: it is to stop, which is said once */
  let byKeys: { parts: Parts, at: number, isLast: boolean } | null = null
  /** Since when a sample waits for the walker's answer, and whether somebody has been told that none comes */
  let askedAt: number | null = null, isTold = false
  /** Whether the runtime has said that this is a rehearsal, and what was turned by the last sample */
  let isRehearsal = false, turned: Turned | undefined

  port.onmessage = ({ data }: MessageEvent<FromWalker>) => {
    if (data.type === 'drive') {
      askedAt = null
      wanted = walks ? data.parts : null
    } else link()?.tellTrouble({ trouble: data.trouble === 'no way' ? 'no_way' : data.trouble === 'nothing to do' ? 'nothing_to_do' : data.trouble, ...data.zone !== null && { zone: data.zone }, gave_up: data.gaveUp })
  }

  /** After every sample. Without its answer the animal would stand, and nobody knew why */
  function show(sight: Sight, itsTurn: Turned): void {
    turned = itsTurn
    if (walks) askedAt ??= now()
    post({ type: 'sight', sight })
    if (askedAt === null || isTold || now() - askedAt <= SILENT_MS) return
    isTold = true
    link()?.tellTrouble({ trouble: 'silent', gave_up: true })
  }

  const rehearsal: NonNullable<MotionLinkOptions['rehearsal']> = {
    drive(): HeartbeatDrive | null {
      if (byKeys && now() - byKeys.at > HOLDS_MS) byKeys = null
      if (byKeys) {
        const { parts, isLast } = byKeys
        if (isLast) byKeys = null
        return { by: 'keys', ...parts }
      }
      if (askedAt !== null && now() - askedAt > HOLDS_MS) wanted = null
      return wanted && { by: 'walker', ...wanted }
    },
    driver(who) {
      if (walks === (who === 'walker')) return
      walks = !walks
      wanted = askedAt = null
      isTold = false
      post({ type: 'walk', on: walks })
    },
    isOne() { isRehearsal = true },
  }
  return {
    rehearsal,
    /** The core that the walker sees at work. `world`: the one that the session begins in */
    witnessed: (createCore: MotionLinkOptions['createCore'], world: string) => witnessed(createCore, world, show),
    /** The link has the welcome of the runtime: how often a sample comes is known */
    heard({ state, device }: WorkerStatus): void {
      if (state === 'running' && device?.period_us) post({ type: 'begin', periodUs: device.period_us })
    },
    /** A message to the render host. That of a pose also says what was turned by then, or nobody could draw the mouse ahead of it */
    withTurn: (message: ToRenderHost): ToRenderHost => (message.type === 'pose' && isRehearsal ? { ...message, turned } : message),
    /** A person at the window of the stimulus */
    drive(parts: Parts): void {
      byKeys = { parts, at: now(), isLast: !parts.forward && !parts.left && !parts.turn }
    },
  }
}
export type AtTheBall = ReturnType<typeof createAtTheBall>
