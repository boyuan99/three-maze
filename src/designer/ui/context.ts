// The bridge between the scene designer's plain modules and its Vue components: reactive mirrors of
// the model (src/designer/app/model.ts), the workbench as a reactive object, the commands bound to
// both, opening and saving (shell/files.ts), and the small things only the interface has (messages, the
// hint of the current tool, the pointer). DesignerApp.vue provides it; every component gets it with
// useDesigner().
//
// The model's own objects stay plain: the experiment file and its compiled form are large and
// replaced as a whole with every change, so they are mirrored by shallow references, never made
// reactive inside.
import { computed, inject, onBeforeUnmount, reactive, shallowRef, watch } from 'vue'
import type { ComputedRef, InjectionKey, ShallowRef } from 'vue'
import type { CompileResult, WorldResult } from '../../compiler/ir.ts'
import type { ExperimentFile, World } from '../../experiment/types.ts'
import { commandById, commandForKey, findCommands, runCommand } from '../app/commands.ts'
import type { Command, CommandContext } from '../app/commands.ts'
import type { DesignerModel, Problem } from '../app/model.ts'
import type { Workbench } from '../app/workbench.ts'
import { KEPT, loadWorkbench, saveWorkbench } from '../app/workbench.ts'
import { setOnNodes } from '../core/commands.ts'
import type { Ref } from '../core/refs.ts'
import type { Sidecar } from '../core/sidecar.ts'
import { scopeOf } from '../core/tree.ts'
import type { Scope } from '../core/tree.ts'
import type { FileService, Origin } from '../files/service.ts'
import { giveWayTo } from '../viewport/frames.ts'
import type { Hint, PointerInfo, Viewport } from '../viewport/types.ts'
import { createFileActions } from './shell/files.ts'
import type { FileActions } from './shell/files.ts'
import { pageStorage } from './storage.ts'

export interface Message {
  id: number
  text: string
  tone: 'plain' | 'good' | 'bad'
  undo: boolean
  /** The version of the experiment it came with (DesignerDocument.revision). */
  revision: number
}

/** A question that needs an answer before going on (shell/AskDialog.vue). */
export interface Question {
  title: string
  text: string
  /** The last one is the one to expect: it gets the emphasis and the Enter key. Escape answers null. */
  answers: ReadonlyArray<{ value: string, label: string, danger?: boolean }>
}

export interface Status {
  name: string
  /** Something is not saved (DesignerModel.unsaved). */
  dirty: boolean
  undoLabel: string | null
  redoLabel: string | null
  /** The slower checks are still running. */
  checking: boolean
  origin: Origin
}

export interface DesignerUi {
  model: DesignerModel
  files: FileActions
  /** Reactive: components read and set it directly. */
  bench: Workbench
  file: ShallowRef<ExperimentFile>
  /** The world being edited, its name, and both with the file, as commands and descriptions take them. */
  world: ComputedRef<World>
  worldId: ShallowRef<string>
  scope: ComputedRef<Scope>
  selection: ShallowRef<readonly Ref[]>
  result: ShallowRef<CompileResult>
  /** The compiled form of the world being edited. */
  scene: ComputedRef<WorldResult>
  problems: ShallowRef<readonly Problem[]>
  sidecar: ShallowRef<Readonly<Sidecar>>
  /** Whether a thing, or a group it is in, is hidden or locked; for templates and computed values, which follow. */
  isHidden(ref: Ref): boolean
  isLocked(ref: Ref): boolean
  /** Goes up when an image arrives or fails; read it where images are shown. */
  assetsVersion: ShallowRef<number>
  /** The URL of an image of the experiment, or null until it is there; for templates and computed values, which follow. */
  imageUrl(path: string | null | undefined): string | null
  /** True in the middle of a gesture: panels may skip costly work. */
  live: ShallowRef<boolean>
  status: Status
  viewport: ShallowRef<Viewport | null>
  hint: ShallowRef<Hint | null>
  pointer: ShallowRef<PointerInfo | null>
  /** How far the strong lines of the grid stand apart in the view, cm; 0 while there is no view. */
  pitch: ShallowRef<number>
  messages: Message[]
  notify(text: string, options?: { undo?: boolean, tone?: Message['tone'] }): void
  dismiss(id: number): void
  question: ShallowRef<(Question & { answer(value: string | null): void }) | null>
  /** Asks something; the value of the answer chosen, or null if the question was closed. */
  ask(question: Question): Promise<string | null>
  /** The appearance in force: the chosen one, or the system's. */
  theme: ComputedRef<'light' | 'dark'>
  /** How wide the list and the data sheet are, CSS pixels: as somebody set them, or (0 in bench.sizes) as usual. */
  widths: ComputedRef<{ tree: number, inspector: number }>
  /** Gives things a material (null: the default one), as one undo step. */
  setMaterial(refs: readonly Ref[], material: string | null): void
  /** Runs a command by id if it applies now. */
  run(id: string): boolean
  can(id: string): boolean
  isOn(id: string): boolean
  command(id: string): Command
  find(query: string): Command[]
  /** A key pressed on the page: for the tool in the 3D view, or for a command. */
  onKey(event: KeyboardEvent): void
}

export const DESIGNER: InjectionKey<DesignerUi> = Symbol('scene designer')

export function useDesigner(): DesignerUi {
  const ui = inject(DESIGNER)
  if (!ui) throw new Error('useDesigner() outside the scene designer')
  return ui
}

/** Opening, creating and saving, with their questions and messages. */
export const useFiles = (): FileActions => useDesigner().files

const MESSAGE_MS = 4200

/** Whether the window is as a media query says, as it changes. */
export function useMedia(query: string): ShallowRef<boolean> {
  const media = matchMedia(query)
  const holds = shallowRef(media.matches)
  const follow = () => { holds.value = media.matches }
  media.addEventListener('change', follow)
  onBeforeUnmount(() => media.removeEventListener('change', follow))
  return holds
}

type ProgramWindow = NonNullable<Window['electron']> & {
  /** Whether a scene window is open: what the animal sees. */
  getSceneWindowState?(): Promise<{ open: boolean }>
}

/**
 * In the program light or dark is one setting for all windows, which the main process keeps, and what it comes to
 * says prefers-color-scheme. The workbench only shows it, and hands on what is chosen here. False in a browser.
 */
function shareTheme(bench: Workbench, isDark: ShallowRef<boolean>, { getTheme, setTheme }: ProgramWindow = {}): boolean {
  if (!getTheme || !setTheme) return false
  let known = bench.theme
  const read = async () => { known = bench.theme = await getTheme() }
  watch(() => bench.theme, (theme) => {
    if (theme === known) return
    known = theme
    void setTheme(theme)
  })
  // The control window may have changed it
  watch(isDark, read)
  addEventListener('focus', read)
  onBeforeUnmount(() => removeEventListener('focus', read))
  void read()
  return true
}

/** For the setup of DesignerApp.vue: it stops with the page. program: window.electron, which a browser does not have. */
export function createDesignerUi(model: DesignerModel, service: FileService, program?: ProgramWindow): DesignerUi {
  const bench = reactive(loadWorkbench(pageStorage())) as Workbench
  const file = shallowRef(model.doc.file)
  const worldId = shallowRef(model.doc.worldId)
  const selection = shallowRef(model.doc.selection)
  const result = shallowRef(model.result)
  const problems = shallowRef(model.problems)
  const sidecar = shallowRef(model.sidecar)
  const assetsVersion = shallowRef(0)
  const live = shallowRef(false)
  const viewport = shallowRef<Viewport | null>(null)
  const hint = shallowRef<Hint | null>(null)
  const pointer = shallowRef<PointerInfo | null>(null)
  const pitch = shallowRef(0)
  const messages = reactive<Message[]>([])
  const readStatus = (): Status => ({
    name: model.name, dirty: model.unsaved, undoLabel: model.doc.undoLabel, redoLabel: model.doc.redoLabel, checking: model.checking,
    origin: model.origin,
  })
  const status = reactive(readStatus()) as Status
  onBeforeUnmount(model.subscribe((event) => {
    switch (event.topic) {
      case 'file':
        file.value = model.doc.file
        worldId.value = model.doc.worldId
        result.value = model.result
        live.value = event.live
        break
      case 'world': worldId.value = model.doc.worldId; break
      case 'selection': selection.value = model.doc.selection; break
      case 'problems': problems.value = model.problems; break
      case 'sidecar': sidecar.value = { ...model.sidecar }; break
      case 'assets': assetsVersion.value++; break
    }
    Object.assign(status, readStatus())
  }))
  const scope = computed(() => scopeOf(file.value, worldId.value))

  const isDark = useMedia('(prefers-color-scheme: dark)')
  const isOfProgram = shareTheme(bench, isDark, program)
  giveWayTo(async () => (await program?.getSceneWindowState?.())?.open ?? false)
  const theme = computed(() => (isOfProgram || bench.theme === 'system' ? (isDark.value ? 'dark' : 'light') : bench.theme))
  // In a small window the two columns leave more of it to the drawing, in a very wide one long names have room
  const isSmall = useMedia('(max-width: 1400px)'), isWide = useMedia('(min-width: 1900px)')
  const widths = computed(() => ({
    tree: bench.sizes.tree || (isSmall.value ? 236 : isWide.value ? 296 : 256), inspector: bench.sizes.inspector || (isSmall.value ? 296 : 312),
  }))
  const keepBench = () => saveWorkbench(bench, pageStorage())
  watch(() => KEPT.map(key => bench[key]), keepBench, { deep: true })
  onBeforeUnmount(keepBench)

  let messageId = 0
  const dismiss = (id: number) => {
    const at = messages.findIndex(m => m.id === id)
    if (at >= 0) messages.splice(at, 1)
  }
  const notify: DesignerUi['notify'] = (text, options = {}) => {
    const id = ++messageId
    // The same words again replace themselves instead of piling up
    const same = messages.find(m => m.text === text)
    if (same) dismiss(same.id)
    messages.push({ id, text, tone: options.tone ?? 'plain', undo: options.undo ?? false, revision: model.doc.revision })
    if (messages.length > 3) messages.shift()
    setTimeout(() => dismiss(id), options.tone === 'bad' ? 2 * MESSAGE_MS : MESSAGE_MS)
  }

  const question: DesignerUi['question'] = shallowRef(null)
  const ask: DesignerUi['ask'] = asked => new Promise((resolve) => {
    question.value?.answer(null)
    question.value = {
      ...asked,
      answer(value) {
        question.value = null
        resolve(value)
      },
    }
  })

  const files = createFileActions(model, service, { bench, messages, notify, dismiss, ask }, !!program?.addDesign)
  const { open, save, addToList, addAsMazes, exportV0, exportDrawing, close } = files
  const context: CommandContext = {
    model, bench, notify, open, save, addToList, addAsMazes, exportV0, exportDrawing, close,
    view: {
      frame: refs => viewport.value?.frame(refs?.length ? refs : undefined),
      wayOf: arrow => viewport.value?.wayOf(arrow) ?? [0, 0, 0],
      turnPlan: () => viewport.value?.turnPlan(),
    },
    clipboard: { write: text => navigator.clipboard.writeText(text), read: () => navigator.clipboard.readText() },
  }

  // Commands read the plain model; these make a template that asks whether one applies follow along
  const touch = () => void [selection.value, file.value, worldId.value, status.undoLabel, status.redoLabel, status.dirty, sidecar.value, problems.value]

  return {
    model, files, bench, file, worldId, scope, selection, result, problems, sidecar, assetsVersion, live, status, viewport, hint, pointer, pitch,
    messages, notify, dismiss, question, ask, theme, widths,
    world: computed(() => scope.value.world),
    scene: computed(() => result.value.worlds[worldId.value] ?? model.scene),
    isHidden(ref) {
      void [sidecar.value, scope.value]
      return model.isHidden(ref)
    },
    isLocked(ref) {
      void [sidecar.value, scope.value]
      return model.isLocked(ref)
    },
    imageUrl(path) {
      void assetsVersion.value
      if (!path) return null
      const { assets } = model
      const url = assets.urlNow(path)
      // Asking loads it; the store tells when it is there, or why not (TM601)
      if (!url && !assets.failures.has(path)) assets.url(path).catch(() => {})
      return url
    },
    setMaterial(refs, material) {
      model.doc.edit(material === null ? 'Take the material off' : `Material ${material}`, d => setOnNodes(d, refs, 'material', material ?? undefined))
    },
    run: id => runCommand(id, context),
    can(id) {
      touch()
      const command = commandById(id)
      return !command.when || command.when(context)
    },
    isOn(id) {
      touch()
      return commandById(id).on?.(context) ?? false
    },
    command: commandById,
    find(query) {
      touch()
      return findCommands(query, context)
    },
    onKey(event) {
      // Walk mode has keys of its own (walk/WalkScreen.vue)
      if (event.defaultPrevented || event.isComposing || bench.screen === 'walk') return
      const { target } = event
      /** The keyboard belongs to a field: then only global shortcuts count. */
      const isTyping = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      // A tool in the middle of something comes first: Backspace takes back a corner, not the selection
      if (!isTyping && !bench.dialog && !bench.palette && !question.value && viewport.value?.key(event)) {
        event.preventDefault()
        return
      }
      const command = commandForKey(event, context, isTyping)
      if (!command) return
      event.preventDefault()
      // A key that is held comes thirty times a second: Ctrl+G would put the group into thirty more
      if (event.repeat && !command.repeats) return
      // While something is held with the mouse the experiment is being changed already
      if (model.doc.busy && ['Edit', 'Arrange', 'Worlds'].includes(command.group)) return
      // Leaving a field takes what was typed in it: Ctrl+S saves that, too
      if (isTyping) target.blur()
      void command.run(context)
    },
  }
}
