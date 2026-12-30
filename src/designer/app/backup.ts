// The backup of work that is not saved. A few seconds after a change the experiment goes to the file
// service as a draft, so that it can be brought back when the window or the computer goes away
// (DesignerModel.recover); once it is saved or given up, the draft goes.
//
// Writing and removing are done one after the other: a removal that overtakes the backup before it would
// leave a draft of work that is saved, and the start screen would offer it for ever.
import { reasonOf } from '../core/words.ts'
import type { DraftRecord, FileService } from '../files/service.ts'

export const DRAFT_INTERVAL_MS = 5000

/** Does some work after a time, unless the function it gives is called before. */
export type After = (ms: number, work: () => void) => () => void

export interface Backup {
  /** Something has changed: a backup follows in a moment, if none is waited for already. */
  due(): void
  /** Makes one at once: the last one no longer says what is unsaved. */
  renew(): void
  /** Drops the backup, if there is one. */
  forget(): Promise<void>
  /** Makes no more backups. The last one stays: the work may still be wanted. */
  stop(): void
}

export interface BackupOptions {
  files: Pick<FileService, 'writeDraft' | 'removeDraft'>
  after: After
  /** The name of the drafts of this experiment: each takes the place of the one before. */
  id: string
  /** The draft the work was brought back from, under the same name: it stays until there is a newer one. */
  found?: DraftRecord
  /** What is needed to bring the work back, as it is now; null when nothing is unsaved. */
  record(): Promise<Omit<DraftRecord, 'id'>> | null
  /** A backup could not be written; told once, until one can be again. */
  onFailed?(reason: string): void
}

export function createBackup({ files, after, id, found, record, onFailed }: BackupOptions): Backup {
  let cancel: (() => void) | null = null
  let stopped = false
  let isThere = found !== undefined
  let hasFailed = false
  // Written once more, or the main process would not know which window it belongs to now: a window that is
  // closed without saving takes its draft along (electron/designer.cjs)
  let last: Promise<void> = found ? files.writeDraft(found).catch(() => {}) : Promise.resolve()
  const stopWaiting = () => {
    cancel?.()
    cancel = null
  }
  function write(): void {
    stopWaiting()
    const now = record()
    if (!now) return
    isThere = true
    last = last.then(async () => files.writeDraft({ id, ...await now })).then(() => { hasFailed = false }, (error: unknown) => {
      console.warn('Scene designer: the backup of unsaved changes failed:', error)
      if (!hasFailed) onFailed?.(reasonOf(error))
      hasFailed = true
    })
  }
  return {
    due() { if (!cancel && !stopped) cancel = after(DRAFT_INTERVAL_MS, write) },
    renew() { if (!stopped) write() },
    forget() {
      stopWaiting()
      if (!isThere) return Promise.resolve()
      isThere = false
      const removed = last.then(() => files.removeDraft(id))
      last = removed.catch(() => {})
      return removed
    },
    stop() {
      stopped = true
      stopWaiting()
    },
  }
}

const texts = new WeakMap<Uint8Array, string>()

/** Bytes as text; a picture is written with every backup, so its text is kept. */
export function toBase64(bytes: Uint8Array): string {
  const known = texts.get(bytes)
  if (known !== undefined) return known
  let raw = ''
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  const text = btoa(raw)
  texts.set(bytes, text)
  return text
}

export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), ch => ch.charCodeAt(0))
