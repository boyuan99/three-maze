// The scene window's side of the render host (plan items REN-10, REN-11): what the host itself may
// not touch, because it must also run in a worker (src/render never names the document, DOM events
// or a port; test/frontend/render/domScan.test.ts). The v1 experiment scene (plan items MOT-12,
// REN-5) calls these; nothing here is wired into the v0.3 scene.
//
// - watchStimulusPage: the document's visibility and the canvas's WebGL context events, for the
//   frame log's hidden and context-lost flags (REN-11: the session record does not wait for the
//   render-fault events of REN-24). A page that turns hidden also sends what the frame log holds,
//   since no frame callback runs while it is hidden.
// - connectRenderPort: the render port (the MessagePort to the motion worker) to the host's link
//   (src/render/portLink.ts).
import type { FrameLog } from '../../render/frameLog.ts'
import { createHostLink } from '../../render/portLink.ts'
import type { HostLink, HostLinkOptions, ReportMessage } from '../../render/portLink.ts'
import type { RenderHost } from '../../render/RenderHost.ts'

/** The document, or a stand-in: its visibility and its visibilitychange event */
export interface PageDocument extends EventTarget {
  readonly hidden: boolean
}

/**
 * Notes the page's visibility and WebGL context in the frame log, now and on every change, until
 * the returned function is called.
 */
export function watchStimulusPage(
  page: { document: PageDocument, canvas: EventTarget },
  log: Pick<FrameLog, 'noteHidden' | 'noteContextLost' | 'flush'>
): () => void {
  const { document: doc, canvas } = page
  const onVisibility = () => {
    log.noteHidden(doc.hidden)
    if (doc.hidden) log.flush()
  }
  const onLost = () => log.noteContextLost(true)
  const onRestored = () => log.noteContextLost(false)
  log.noteHidden(doc.hidden)
  doc.addEventListener('visibilitychange', onVisibility)
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    canvas.removeEventListener('webglcontextlost', onLost)
    canvas.removeEventListener('webglcontextrestored', onRestored)
  }
}

/** A MessagePort, or a stand-in: what connectRenderPort uses of it */
export interface RenderPort {
  postMessage(message: ReportMessage): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  start(): void
}

export interface RenderPortConnection {
  link: HostLink
  /** Stops listening (the port stays open: its owner closes it) */
  disconnect(): void
}

/**
 * Feeds the host the motion worker's messages from the render port, and gives the host's reports
 * to the port (the link's `report` is the frame log's `send`). `wrap` lets the caller time the
 * message handler (REN-12).
 */
export function connectRenderPort(
  port: RenderPort,
  host: Pick<RenderHost, 'handleMessage'>,
  options: Pick<HostLinkOptions, 'onRefused'> & { wrap?: (handler: (data: unknown) => void) => (data: unknown) => void } = {}
): RenderPortConnection {
  const link = createHostLink(host, { post: message => port.postMessage(message), onRefused: options.onRefused })
  const receive = options.wrap ? options.wrap(link.receive) : link.receive
  const listener = (event: MessageEvent) => receive(event.data)
  port.addEventListener('message', listener)
  port.start()
  return { link, disconnect: () => port.removeEventListener('message', listener) }
}
