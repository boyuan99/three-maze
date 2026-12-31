// The version of the experiment that was opened or saved last (DesignerModel.since), to say what has
// changed since then.
import type { ExperimentFile } from '../../experiment/types.ts'

export interface SavedVersion {
  readonly file: ExperimentFile
  /**
   * 'saved': it is what is on the disk. 'opened': it is on no disk, as a new experiment, a ready-made
   * design or work that was brought back. 'mended': the file could not be read when it was opened; it
   * is its first readable form.
   */
  readonly how: 'saved' | 'opened' | 'mended'
}

/** 'Changed since it was saved': since when, in words. */
export const SINCE: Readonly<Record<SavedVersion['how'], string>> = {
  saved: 'since it was saved', opened: 'since it was opened', mended: 'since it could be read',
}
