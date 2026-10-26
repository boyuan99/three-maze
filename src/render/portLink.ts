// The render host's end of the render port (ADR-0003 Decision 1a and 3; plan items REN-10, REN-11):
// the MessagePort between the motion worker and the render host. The worker posts stamped poses
// and render-state changes; the host posts its reports (frame-log batches, long-task entries, the
// warm-up and clock reports), which the worker forwards unchanged to the rig runtime as
// `render.report` (link protocol v1, section 11).
//
// The message shapes are the motion worker's (plan item MOT-12, src/motion/port.ts on its branch):
// `pose` and `render_state` are the host's own HostMessage shapes and go straight to
// handleMessage(); the host answers `{ type: 'render_report', report }`. This adapter is the one
// place to change if the integration aligns them differently.
//
// No port and no DOM here: the scene window (or a render worker) owns the MessagePort and passes
// `post` and the messages it receives (src/scenes/v1/renderWiring.ts, connectRenderPort).
import type { RenderReportData } from '../protocol/linkTypes.ts'
import type { HostMessage, RenderHost } from './RenderHost.ts'

/** What the render host posts to the motion worker: one report, forwarded as render.report data */
export interface ReportMessage {
  type: 'render_report'
  report: RenderReportData
}

export interface HostLinkOptions {
  /** Posts a message to the motion worker (the port's postMessage) */
  post(message: ReportMessage): void
  /**
   * A message the host refused (an unknown type, a pose out of order, a bad render-state change):
   * it is counted and given here, and the frame loop goes on. Default: nothing more.
   */
  onRefused?(error: unknown, message: unknown): void
}

export interface HostLink {
  /** A message from the motion worker (the port's message event data) */
  receive(message: unknown): void
  /** Sends one report to the motion worker: the frame log's and the long-task observer's `send` */
  report(report: RenderReportData): void
  /** Messages received, refused, and reports posted */
  readonly received: number
  readonly refused: number
  readonly reported: number
}

export function createHostLink(host: Pick<RenderHost, 'handleMessage'>, options: HostLinkOptions): HostLink {
  if (typeof options.post !== 'function') throw new TypeError('render port: post must be a function')
  let received = 0
  let refused = 0
  let reported = 0
  return {
    receive(message: unknown): void {
      received++
      try {
        host.handleMessage(message as HostMessage)
      } catch (error) {
        refused++
        options.onRefused?.(error, message)
      }
    },
    report(report: RenderReportData): void {
      options.post({ type: 'render_report', report })
      reported++
    },
    get received() { return received },
    get refused() { return refused },
    get reported() { return reported }
  }
}
