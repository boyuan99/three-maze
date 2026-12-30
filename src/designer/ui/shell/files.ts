// Opening, saving, exporting and closing as a person meets them: the questions before something is
// lost, the messages after something happened, the lists of recent and rescued work. The work itself
// is the model's (src/designer/app/model.ts) and the file service's (src/designer/files/service.ts).
import { shallowRef } from 'vue'
import type { ShallowRef } from 'vue'
import type { ExperimentFile } from '../../../experiment/types.ts'
import { planDrawing, planSvg } from '../../analysis/index.ts'
import type { DesignerModel, Generated } from '../../app/model.ts'
import { listed, plural, reasonOf } from '../../core/words.ts'
import type { AssetData } from '../../files/assets.ts'
import { openExample } from '../../files/service.ts'
import type { DraftRecord, FileService, Opened, RecentFile, SaveOutcome } from '../../files/service.ts'
import type { DesignerUi } from '../context.ts'

export interface FileActions {
  recent: ShallowRef<readonly RecentFile[]>
  drafts: ShallowRef<readonly DraftRecord[]>
  refresh(): Promise<void>
  /** Each asks first when there are unsaved changes. True once it is open, if it can be worked with. */
  open(): Promise<boolean>
  openPath(path: string): Promise<boolean>
  openDropped(file: File): Promise<boolean>
  openExample(url: string): Promise<boolean>
  create(file: ExperimentFile, options?: { generated?: Generated, images?: Record<string, AssetData> }): Promise<void>
  recover(draft: DraftRecord): Promise<void>
  discardDraft(draft: DraftRecord): Promise<void>
  forgetRecent(path: string): Promise<void>
  save(as?: boolean): Promise<boolean>
  /** Lets a person choose images (a sky: one EXR file); an empty list if they did not, or if they cannot be read, which is said. */
  chooseImages(options?: { sky?: boolean }): Promise<Array<AssetData & { name: string }>>
  /** Puts its file on the control window's list, from which sessions start; null in a browser, which has none. */
  addToList: (() => Promise<void>) | null
  /** Every world of the experiment becomes a maze of that list, for a Python experiment. */
  addAsMazes(): Promise<void>
  exportV0(): Promise<void>
  exportDrawing(): Promise<void>
  /** Back to the start screen. */
  close(): Promise<void>
}

const withoutEnding = (name: string) => name.replace(/(\.experiment)?\.json$/i, '')

/** An SVG drawing as a PNG of a width, on white. */
async function pngOf(svg: string, width: number): Promise<Uint8Array> {
  const image = new Image()
  image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    await image.decode()
    const height = Math.round(width * image.naturalHeight / image.naturalWidth)
    const canvas = new OffscreenCanvas(width, height)
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#ffffff'
    pen.fillRect(0, 0, width, height)
    pen.drawImage(image, 0, 0, width, height)
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

/** What is said and asked, and where one is on the page. */
type Page = Pick<DesignerUi, 'bench' | 'messages' | 'notify' | 'dismiss' | 'ask'>

/** `hasList`: whether the program has a list that can take an experiment. */
export function createFileActions(
  model: DesignerModel, files: FileService, { bench, messages, notify, dismiss, ask }: Page, hasList: boolean,
): FileActions {
  const recent = shallowRef<readonly RecentFile[]>([])
  const drafts = shallowRef<readonly DraftRecord[]>([])

  async function refresh(): Promise<void> {
    const [list, rescued] = await Promise.all([files.recent().catch(() => []), files.drafts().catch(() => [])])
    recent.value = list
    drafts.value = rescued.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }

  /** Whether the experiment that is open may go: saved, or given up on purpose. */
  async function mayLeave(): Promise<boolean> {
    if (bench.screen === 'start') return true
    // What is being typed in a field is the experiment's as soon as the field is left
    const field = document.activeElement
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur()
    if (!model.unsaved) return true
    const name = withoutEnding(model.name)
    if (model.typed !== null) {
      const answer = await ask({
        title: 'Give up what you have typed?',
        text: `The text of ${name} cannot be read as an experiment yet, so it cannot be saved as it is.`,
        answers: [{ value: 'drop', label: 'Give it up', danger: true }, { value: 'stay', label: 'Back to the text' }],
      })
      if (answer !== 'drop') {
        bench.workspace = 'file'
        if (field instanceof HTMLElement) field.focus({ preventScroll: true })
        return false
      }
      if (!model.changed) return true
    }
    const answer = await ask({
      title: `Save ${name}?`,
      text: model.origin.kind === 'file' ? 'It has changes that are not saved yet.' : 'It is in no file yet.',
      answers: [
        { value: 'drop', label: 'Do not save', danger: true }, { value: 'stay', label: 'Cancel' }, { value: 'save', label: 'Save' },
      ],
    })
    // A save that could not take all of it has said why, and nobody is led away from the rest. The backup goes
    // when something else is open: whoever then chooses no file goes on with it
    return answer === 'save' ? await save() && !model.changed : answer === 'drop'
  }

  /** Counts what was asked for and what was shown: a file that is still being read then is not wanted any more. */
  let asked = 0

  /** Shows what was just opened or made. What was said about the experiment before is about nothing now. */
  function show(workspace: 'world' | 'file' = 'world'): void {
    asked++
    for (const { id } of [...messages]) dismiss(id)
    Object.assign(bench, { screen: 'edit', workspace, tool: 'select', dialog: null, palette: false, renaming: null })
  }

  /** Puts it on the list of recent files; one that cannot be read has neither a title nor a plan. */
  function remember(): void {
    const { origin, doc } = model
    if (origin.kind !== 'file') return
    files.addRecent(origin.path, doc.file.meta?.title ?? '', model.thumbnail()).then(refresh, () => {})
  }

  /**
   * True once it is open, if it can be worked with. `byDialog`: a person chooses the file while this reads it, so
   * nothing can have been asked for later.
   */
  async function take(read: () => Promise<Opened | null>, byDialog = false): Promise<boolean> {
    const mine = ++asked
    if (!await mayLeave()) return false
    const workNow = () => [model.doc.file, model.typed, model.sidecar.states], left = workNow()
    let opened: Opened | null
    try {
      opened = await read()
    } catch (error) {
      notify(`It could not be opened: ${reasonOf(error)}`, { tone: 'bad' })
      return false
    }
    if (!opened || (!byDialog && mine !== asked)) return false
    // A file on a slow drive takes its time, and somebody may have gone on working meanwhile
    if (workNow().some((part, i) => part !== left[i]) && !await mayLeave()) return false
    const outcome = model.open(opened)
    show(outcome.kind === 'broken' ? 'file' : 'world')
    if (outcome.kind === 'migrated') bench.dialog = { name: 'import-notes', notes: outcome.notes }
    if (outcome.kind === 'broken' && outcome.notes) {
      notify(`This maze cannot be brought over: ${outcome.notes[0]!.message}`, { tone: 'bad' })
    }
    remember()
    return outcome.kind !== 'broken'
  }

  /** Says how a save went: what is not on the disk now, and what is called otherwise. */
  function tellSaved({ missing, changed = [], renamed = {}, notBeside }: Extract<SaveOutcome, { status: 'saved' }>): void {
    const [other, ...more] = Object.entries(renamed)
    const faults = [
      ...missing.length ? [`Saved without ${listed(missing)}, which could not be found`] : [],
      ...changed.length ? [`Saved, but another program has changed ${listed(changed)} in the folder. `
        + 'Open the experiment again to see what is there now'] : [],
      ...model.typed === null ? []
        : ['Saved as it could be read last. What you have written in the text since then is not in it'],
      ...notBeside ? [`Saved, but not where the states stand and what is hidden or locked: ${notBeside}`] : [],
    ]
    const names = more.length ? `${more.length + 1} images have other names now: the folder has other pictures under theirs`
      : other ? `${other[0]} is called ${other[1]} now: the folder has another picture of that name` : ''
    for (const fault of faults) notify(fault, { tone: 'bad' })
    if (!faults.length) notify(names ? `Saved. ${names}` : 'Saved', { tone: 'good' })
    else if (names) notify(names)
  }

  async function save(as = false, force = false): Promise<boolean> {
    // 'Saved' is about the save before; beside a question about this one it would be taken for an answer
    for (const { id, tone, undo } of [...messages]) if (tone === 'good' && !undo) dismiss(id)
    try {
      const outcome = as ? await model.saveAs() : await model.save({ force })
      if (outcome.status === 'cancelled') return false
      if (outcome.status === 'conflict') {
        const answer = await ask({
          title: 'The file has changed',
          text: `${withoutEnding(model.name)} was changed by another program since you opened or saved it here. `
            + 'Saving would replace those changes.',
          answers: [{ value: 'replace', label: 'Replace it', danger: true }, { value: 'stay', label: 'Cancel' }, { value: 'other', label: 'Save under another name' }],
        })
        return answer === 'replace' ? save(false, true) : answer === 'other' ? save(true) : false
      }
      tellSaved(outcome)
      remember()
      return true
    } catch (error) {
      notify(`It could not be saved: ${reasonOf(error)}`, { tone: 'bad' })
      return false
    }
  }

  /** The images of the experiment, for what is made of it for the program. */
  const images = { read: async (path: string) => new Uint8Array((await model.assets.bytes(path)).bytes).slice().buffer }
  /** What looks different in the program, in the list that an import shows. */
  function tellDifferences(notes: readonly string[]): void {
    if (notes.length) bench.dialog = { name: 'import-notes', notes: notes.map(message => ({ severity: 'warning', pointer: '', message })) }
  }

  /** What an export takes: the world being edited, but not the empty one that stands in for a file that cannot be read. */
  const sceneNow = () => model.brokenText === null ? model.scene.ir : null
  /** What an export is called: each world is one of its own, and must not take the place of another. */
  function nameNow(): string {
    const name = withoutEnding(model.name)
    return Object.keys(model.doc.file.worlds).length > 1 ? `${name}-${model.doc.worldId}` : name
  }

  return {
    recent, drafts, refresh,
    open: () => take(() => files.open(), true),
    openPath: path => take(() => files.openPath(path)),
    openDropped: file => take(() => files.openDropped(file)),
    openExample: url => take(() => openExample(url)),
    async create(file, options) {
      if (!await mayLeave()) return
      model.create(file, options)
      show()
    },
    async recover(draft) {
      if (!await mayLeave()) return
      try {
        const opened = draft.path ? await files.openPath(draft.path).catch(() => undefined) : undefined
        model.recover(draft, opened)
        show(model.typed === null && model.brokenText === null ? 'world' : 'file')
        const isGone = draft.path !== null && !opened
        const next = isGone ? 'Its file cannot be opened any more: save it to another' : 'Save it to keep it'
        const words = model.unsaved ? `Your unsaved work is back. ${next}` : 'This work is in its file already'
        notify(words, { tone: 'good' })
      } catch (error) {
        notify(`It could not be brought back: ${reasonOf(error)}`, { tone: 'bad' })
      }
      await refresh()
    },
    async discardDraft(draft) {
      await files.removeDraft(draft.id)
      await refresh()
    },
    async forgetRecent(path) {
      await files.removeRecent(path)
      await refresh()
    },
    save,
    async chooseImages(options) {
      try {
        return await files.chooseImages(options)
      } catch (error) {
        notify(reasonOf(error), { tone: 'bad' })
        return []
      }
    },
    addToList: !hasList ? null : async () => {
      // The list keeps no copy: what is on the page has to be in the file
      if ((model.unsaved || model.origin.kind !== 'file') && !await save()) return
      const { origin } = model
      if (origin.kind !== 'file') return
      try {
        const { addToList } = await import('./program.ts')
        await addToList(origin.path)
        notify('It is on the program\'s list now. A session runs the file as it is at the start', { tone: 'good' })
      } catch (error) {
        notify(`It could not be put on the program's list: ${reasonOf(error)}`, { tone: 'bad' })
      }
    },
    async addAsMazes() {
      if (!sceneNow()) return notify('Repair the errors first: the program cannot show it yet', { tone: 'bad' })
      // The program keeps what it is given, so the file has to say the same
      if (model.unsaved && !await save()) return
      try {
        const { addAsMazes, titled } = await import('./program.ts')
        const { scenes, notes } = await addAsMazes(JSON.stringify(titled(model.doc.file, withoutEnding(model.name))), images)
        tellDifferences(notes)
        notify(`Added to the program's list${scenes > 1 ? `: ${plural(scenes, 'maze')}, one for each world` : ''}`, { tone: 'good' })
      } catch (error) {
        notify(`It could not be added to the program's list: ${reasonOf(error)}`, { tone: 'bad' })
      }
    },
    async exportV0() {
      if (!sceneNow()) return notify('Repair the errors first: there is nothing to export yet', { tone: 'bad' })
      try {
        const { mazeFile, titled } = await import('./program.ts')
        const { worldId, world } = model.doc, { task, ...rest } = titled(model.doc.file, withoutEnding(model.name))
        const maze = await mazeFile(JSON.stringify({ ...rest, worlds: { [worldId]: world }, initialWorld: worldId }), images)
        const path = await files.exportV0(nameNow(), maze.text, maze.images)
        if (!path) return
        tellDifferences(maze.notes)
        notify(`Exported to ${path}`, { tone: 'good' })
      } catch (error) {
        notify(`It could not be exported: ${reasonOf(error)}`, { tone: 'bad' })
      }
    },
    async exportDrawing() {
      const ir = sceneNow()
      if (!ir) return notify('Repair the errors first: there is nothing to draw yet', { tone: 'bad' })
      try {
        const svg = planSvg(planDrawing(ir), { style: 'figure' })
        const path = await files.saveDrawing(`${nameNow()} plan`, svg, await pngOf(svg, 2400))
        if (path) notify(`Drawing saved to ${path}`, { tone: 'good' })
      } catch (error) {
        notify(`The drawing could not be saved: ${reasonOf(error)}`, { tone: 'bad' })
      }
    },
    async close() {
      if (!await mayLeave()) return
      await model.forgetDraft().catch(() => {}) // one that cannot be removed now is offered once more
      Object.assign(bench, { screen: 'start', dialog: null, palette: false })
      await refresh()
    },
  }
}
