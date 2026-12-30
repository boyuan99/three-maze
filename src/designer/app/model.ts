// The scene designer's model: one experiment being edited, with everything that follows from it. The
// document (src/designer/core/document.ts) holds the file, the world being edited, the selection and
// the history; the model compiles every new version of it, checks it, keeps its images and its
// sidecar, and opens, saves and backs it up. The interface (src/designer/ui) shows the model and
// calls it; the viewport draws what it compiled.
//
// Compiling happens at once with every change, also in the middle of a drag, because the viewport
// draws the compiled scene. The checks that take longer (./checks.ts, the walkable map) follow when
// nothing has changed for ANALYSIS_DELAY_MS. What was found out about a world is kept as long as the
// world is the same object (the document shares what an edit leaves alone), so an experiment with ten
// worlds costs no more per edit than one. No Vue and no DOM here: tests drive it in Node.
import { compileExperiment } from '../../compiler/compileExperiment.ts'
import { hashJson } from '../../compiler/hash.ts'
import type { CompileCache, CompiledWorld, CompileResult, WorldResult } from '../../compiler/ir.ts'
import { migrateV0 } from '../../compat/v0/index.ts'
import type { MigrationNote } from '../../compat/v0/index.ts'
import { formatExperiment, parseExperimentText, readExperiment, sortDiagnostics } from '../../experiment/index.ts'
import type { Diagnostic, ExperimentFile, Id, World } from '../../experiment/index.ts'
import { isRecord } from '../../experiment/mend.ts'
import { DEFAULT_RIG, planDrawing, planSvg, walkableMap } from '../analysis/index.ts'
import type { RigFacts, WalkableMap } from '../analysis/index.ts'
import { createDocument } from '../core/document.ts'
import type { DesignerDocument } from '../core/document.ts'
import { groupsOf, parseRef, ref, refAtPointer, refExists } from '../core/refs.ts'
import type { Ref } from '../core/refs.ts'
import { emptyNotes, emptySidecar, readSidecar, writeSidecar } from '../core/sidecar.ts'
import type { SavedView, Sidecar, WorldNotes } from '../core/sidecar.ts'
import { scopeOf } from '../core/tree.ts'
import { emptyExperiment } from '../core/worlds.ts'
import { assetPaths, createAssetStore, imageType, imageUsers, nowhere } from '../files/assets.ts'
import type { AssetData, AssetReader, AssetStore } from '../files/assets.ts'
import type {
  DraftRecord, FileService, NamesTaken, Opened, Origin, SaveContent, SaveOutcome,
} from '../files/service.ts'
import { createBackup, fromBase64, toBase64 } from './backup.ts'
import type { After } from './backup.ts'
import { createChecks } from './checks.ts'
import type { SavedVersion } from './savedVersion.ts'

export const ANALYSIS_DELAY_MS = 140

/** A diagnostic with the world and the thing it is about, if that is something one can select. */
export interface Problem extends Diagnostic {
  world: Id | null
  ref: Ref | null
}

export type Topic =
  /** The file, and with it `result`. `live`: in the middle of a gesture. */
  | 'file'
  /** Another world is being edited. */
  | 'world'
  | 'selection'
  | 'problems'
  /** Hidden and locked things, places of states. */
  | 'sidecar'
  /** Where it is saved, whether it is saved, its name. */
  | 'origin'
  /** An image arrived, failed or was added. */
  | 'assets'
  /** Another experiment was opened. */
  | 'opened'

export interface ModelEvent {
  topic: Topic
  live: boolean
}

/** What opening a text led to. */
export type OpenOutcome =
  | { kind: 'experiment' }
  /** A v0 maze: what the migrator made of it was opened, as a new experiment. */
  | { kind: 'migrated', notes: MigrationNote[] }
  /** Not an experiment (yet): the File workspace shows the text. `notes`: why the migrator could make nothing of a v0 maze. */
  | { kind: 'broken', notes?: MigrationNote[] }

export interface Generated {
  generator: string
  values: Record<string, unknown>
}

export interface DesignerModel {
  readonly doc: DesignerDocument
  /** The compiled form of the document's file now, all its worlds. */
  readonly result: CompileResult
  /** The compiled form of the world being edited; an empty one while the file cannot be compiled at all. */
  readonly scene: WorldResult
  readonly problems: readonly Problem[]
  /** True while the slower checks have not caught up with the file, or not all of its images have been looked at. */
  readonly checking: boolean
  /** Where the animal can walk in the world being edited, once asked for (wantWalkable); null while unknown. */
  readonly walkable: WalkableMap | null
  /** Asks for the walkable map to be kept up to date (an overlay is on), or not. */
  wantWalkable(wanted: boolean): void
  readonly assets: AssetStore
  readonly rig: RigFacts
  readonly origin: Origin
  /** Whether saving would write something new: the experiment or its text, or where its states stand in their drawing. */
  readonly changed: boolean
  /** Whether closing would lose work: `changed`, or something `typed` that no save can take yet. */
  readonly unsaved: boolean
  /** The version that was opened or saved last, to say what has changed since. */
  readonly since: SavedVersion
  /** The file's name, or its title while it has no file. */
  readonly name: string
  /** The text of a file that cannot be read as an experiment yet, or null; `doc` holds an empty one until it can. */
  readonly brokenText: string | null
  /** What was typed over the text of an experiment and cannot be read as one yet, or null: `doc` does not have it. */
  readonly typed: string | null
  /** Keeps what cannot be read (null: nothing); it takes the place of the text of a file that never could be. */
  keepTyped(text: string | null): void

  readonly sidecar: Readonly<Sidecar>
  /** What the sidecar holds about the world being edited. */
  readonly notes: Readonly<WorldNotes>
  isHidden(ref: Ref): boolean
  isLocked(ref: Ref): boolean
  setHidden(refs: readonly Ref[], hidden: boolean): void
  setLocked(refs: readonly Ref[], locked: boolean): void
  showAll(): void
  rememberView(view: SavedView): void
  /** Puts a state of the task at a place in its drawing (null: back to the automatic one). */
  placeState(state: Id, at: [number, number] | null): void
  /** Whether the world being edited still is what its generator made, so that its parameters can be changed. */
  readonly regenerable: Generated | null
  /**
   * Keeps under a new name what is remembered of a thing by its name, which it is about to lose: whether it is hidden or
   * locked in that world. Of a world it is all its notes; they stay under the old name as well, for whoever takes the new
   * one back.
   */
  carryNotes(world: Id, target: Ref, to: Id): void

  /** Opens what a file service read. */
  open(opened: Opened): OpenOutcome
  /** Starts a new experiment. */
  create(file: ExperimentFile, options?: { generated?: Generated, images?: Record<string, AssetData> }): void
  /** Says that a world was made by a generator just now, after it was added or made anew. */
  rememberGenerated(world: Id, generated: Generated): void
  /** The mended text of a file that could not be read so far: with it the experiment begins. */
  applyText(text: string): void
  /** The experiment as text, as it is saved. */
  text(): string
  save(options?: { force?: boolean }): Promise<SaveOutcome>
  saveAs(): Promise<SaveOutcome>
  /** Brings back a backup; `opened`: the file it belongs to, if that is still there. */
  recover(draft: DraftRecord, opened?: Opened): void
  /** Drops the backup of unsaved changes (they were discarded on purpose). */
  forgetDraft(): Promise<void>
  /** A small plan of the world a session starts in (SVG text). */
  thumbnail(): string | null

  subscribe(listener: (event: ModelEvent) => void): () => void
  dispose(): void
}

export interface ModelOptions {
  files: FileService
  /** RAPIER.version() of the pinned build; the compiler loads no Rapier (ADR-0001 R8). */
  rapierVersion: string
  file: ExperimentFile
  /** Timer; tests pass their own. */
  after?: After
  /** The name of a new backup; tests pass their own. */
  draftId?: () => string
  /** A backup of unsaved changes could not be written; told once, until one can be again. */
  onBackupFailed?: (reason: string) => void
}

const defaultAfter: After = (ms, work) => {
  const handle = setTimeout(work, ms)
  return () => clearTimeout(handle)
}

const NOTHING: WorldResult = { ir: null, manifest: null, sources: {}, notes: [] }

const fileOf = (origin: Origin) => origin.kind === 'file' ? origin : null

/** Unreadable and missing images, as diagnostics at the textures and skies that name them. */
const assetDiagnostics = (file: ExperimentFile, failures: ReadonlyMap<string, string>): Diagnostic[] =>
  [...imageUsers(file)].flatMap(({ user: { image }, pointer }) => failures.has(image)
    ? [{ severity: 'error', code: 'TM601', pointer, message: `The image ${image} cannot be read: ${failures.get(image)!.replace(/\.$/, '')}.` }] : [])

/**
 * A file that cannot be read as an experiment yet, but is one: it is mended as text. Nothing of the
 * experiment that was open before may be taken for it or get into it, by an undo or a save.
 */
interface Unread {
  text: string
  /** The text on the disk. */
  saved: string
  /** The text of its sidecar: it can be read when the experiment can. */
  sidecar: string | null
}

const looksLikeV0 = (value: unknown): boolean =>
  isRecord(value) && !('format' in value) && !('worlds' in value) && Array.isArray(value.objects)

export function createModel(options: ModelOptions): DesignerModel {
  const { files, rapierVersion, after = defaultAfter, draftId = () => crypto.randomUUID() } = options
  const listeners = new Set<(event: ModelEvent) => void>()
  const emit = (topic: Topic, live = false) => { for (const listener of [...listeners]) listener({ topic, live }) }

  const doc = createDocument(options.file)
  let compiled: CompileCache = new WeakMap()
  let result = compile()
  let checks = createChecks()
  let problems: readonly Problem[] = []
  /** The walkable map, with the world it was worked out from. */
  let walkable: { map: WalkableMap, world: CompiledWorld } | null = null
  let walkableWanted = false
  let checking = false
  /** Rounds through the images that are going on: another one begins when something is changed meanwhile. */
  let looking = 0
  let cancelAnalysis: (() => void) | null = null
  let origin: Origin = { kind: 'new' }
  let unread: Unread | null = null
  /** The file could not be read when it was opened: the experiment began when its text was mended. */
  let isMended = false
  let typed: string | null = null
  let sidecar = emptySidecar()
  /** The places of the states as they were opened or saved. */
  let savedPlaces = sidecar.states
  /** The images the experiment came with and was saved with: their names are taken. */
  let named: ReadonlySet<string> = new Set()
  /** Those of them that are not in the folder of its file: it lay elsewhere then, or somebody took them out. */
  let elsewhere: ReadonlySet<string> = new Set()
  let assets = newAssets(nowhere)
  let backup = newBackup()

  function compile(): CompileResult {
    const next = compileExperiment(doc.file, { rapierVersion, cache: compiled })
    // The undo history holds hundreds of old worlds; their compiled forms, which are larger, must not stay with them
    const now = Object.values(doc.file.worlds).filter(world => compiled.has(world))
    compiled = new WeakMap(now.map(world => [world, compiled.get(world)]))
    return next
  }

  function newAssets(read: AssetReader): AssetStore {
    const store = createAssetStore(read, () => named)
    store.subscribe(() => {
      collect()
      emit('assets')
    })
    return store
  }

  /** The list people see: what the compiler, the images and the lints say, worst first. */
  function collect(): void {
    const { file } = doc
    const all = sortDiagnostics([
      ...result.diagnostics, ...assetDiagnostics(file, assets.failures), ...checks.found(file, result.worlds),
    ])
    // What worlds share (the unit of length) is found once in each of them
    const said = new Set<string>()
    problems = all.filter((d) => {
      const key = `${d.code} ${d.pointer} ${d.message}`
      return !said.has(key) && said.add(key)
    }).map(d => ({ ...d, ...refAtPointer(file, d.pointer) }))
    emit('problems')
  }

  // ---- what takes longer ----

  /** The checks of one world, then those of the next in its own time: the page answers in between. */
  function analyse(): void {
    cancelAnalysis = null
    checking = checks.step(doc.file, result.worlds, doc.worldId)
    if (checking) cancelAnalysis = after(0, analyse)
    else void lookAtImages()
    measure()
    collect()
  }

  /** An image of a world that nobody has opened may be missing, too: each is read once, one after the other. */
  async function lookAtImages(): Promise<void> {
    const store = assets
    looking++
    for (const path of assetPaths(doc.file)) if (store === assets) await store.look(path)
    looking--
    emit('problems')
  }

  function measure(): void {
    const ir = walkableWanted ? result.worlds[doc.worldId]?.ir : null
    if (!ir) walkable = null
    else if (walkable?.world !== ir.world) walkable = { map: walkableMap(ir, DEFAULT_RIG), world: ir.world }
  }

  function scheduleAnalysis(): void {
    cancelAnalysis?.()
    checking = true
    cancelAnalysis = after(ANALYSIS_DELAY_MS, analyse)
  }

  // ---- backups ----

  /**
   * The images a copy of the experiment has to be given: those that do not lie beside its file. That is
   * all of them while it has none, as a ready-made design, whose images come over HTTP.
   */
  async function looseImages(): Promise<Record<string, Uint8Array>> {
    const store = assets
    const isBeside = (path: string) => origin.kind === 'file' && !store.pending.has(path) && !elsewhere.has(path)
    const found = await Promise.all(assetPaths(doc.file).filter(path => !isBeside(path)).map(async (path): Promise<Array<[string, Uint8Array]>> => {
      const data = await store.bytes(path).catch(() => null) // one that is missing is reported, not a reason to stop
      return data ? [[path, data.bytes]] : []
    }))
    return Object.fromEntries(found.flat())
  }

  /** `found`: the draft the work was brought back from. */
  function newBackup(found?: DraftRecord) {
    return createBackup({
      files, after, id: found?.id ?? draftId(), found, onFailed: reason => options.onBackupFailed?.(reason),
      record() {
        if (!api.unsaved) return null
        const at = fileOf(origin)
        // JSON as it comes: laying a large file out as a person reads it takes longer than a frame, and nobody reads this one
        const now = {
          savedAt: new Date().toISOString(), path: at?.path ?? null, known: at?.sha256 ?? null,
          title: api.name, text: unread?.text ?? JSON.stringify(doc.file), typed, sidecar: unread?.sidecar ?? writeSidecar(sidecar),
        }
        return looseImages().then(images => ({
          ...now, assets: Object.fromEntries(Object.entries(images).map(([path, bytes]) => [path, toBase64(bytes)])),
        }))
      },
    })
  }

  /** After a change: what is not saved is backed up in a moment; taken back to what is saved, there is nothing to rescue. */
  function keepBackup(): void {
    if (api.unsaved) backup.due()
    else void backup.forget()
  }

  doc.subscribe(({ file, selection, world, live }) => {
    if (file) {
      result = compile()
      prune()
      if (!live) {
        scheduleAnalysis()
        keepBackup()
      } else if (cancelAnalysis) {
        // Nothing may come between two moves of the mouse; the end of the gesture starts the checks again
        cancelAnalysis()
        cancelAnalysis = null
        checking = true
      }
      collect()
      emit('file', live)
    }
    if (world) {
      measure()
      emit('world', live)
    }
    if (selection) emit('selection', live)
    emit('origin', live)
  })

  // ---- hidden, locked, remembered ----

  const notesOf = (world: Id): WorldNotes => sidecar.worlds[world] ?? emptyNotes()
  const setNotes = (world: Id, change: Partial<WorldNotes>) => {
    sidecar = { ...sidecar, worlds: { ...sidecar.worlds, [world]: { ...notesOf(world), ...change } } }
  }

  /** Forgets hidden and locked things that no longer exist; notes of a removed world stay for its undo. */
  function prune(): void {
    const { hidden, locked } = notesOf(doc.worldId)
    const keep = (list: Ref[]) => list.filter(r => refExists(doc.scope, r))
    const next = { hidden: keep(hidden), locked: keep(locked) }
    if (next.hidden.length !== hidden.length || next.locked.length !== locked.length) setNotes(doc.worldId, next)
  }

  /** Whether a thing, or a group it is in, is on a list. */
  const onList = (list: readonly Ref[], target: Ref): boolean =>
    list.includes(target) || (list.length > 0 && groupsOf(doc.world, target).some(group => list.includes(ref('object', group.id))))

  function setList(key: 'hidden' | 'locked', refs: readonly Ref[], on: boolean): void {
    let list = notesOf(doc.worldId)[key].filter(r => !refs.includes(r))
    if (on) list.push(...refs)
    else {
      // Showing one thing of a hidden group shows only that: the group goes off the list and everything
      // else in it on, level by level down to the thing
      for (const target of refs) {
        const way = groupsOf(doc.world, target), outermost = way.findIndex(group => list.includes(ref('object', group.id)))
        if (outermost < 0) continue
        const beside = way.slice(outermost).flatMap(group => group.children).map((child): Ref => ref('object', child.id))
        const shown: Ref[] = [...refs, ...way.map(group => ref('object', group.id))]
        list = [...list, ...beside].filter(r => !shown.includes(r))
      }
    }
    setNotes(doc.worldId, { [key]: [...new Set(list)] })
    if (key === 'hidden' && on) {
      const visible = doc.selection.filter(r => !onList(list, r))
      if (visible.length !== doc.selection.length) doc.select(visible)
    }
    emit('sidecar')
  }

  // ---- opening and saving ----

  /** Puts another experiment in place of the one before. */
  function start(file: ExperimentFile, next: {
    origin: Origin, read: AssetReader, sidecar?: Sidecar, images?: Record<string, AssetData>, dirty: boolean, unread?: Unread,
    draft?: DraftRecord,
  }): void {
    void backup.forget()
    backup = newBackup(next.draft)
    assets.dispose()
    named = elsewhere = new Set()
    assets = newAssets(next.read)
    for (const [path, data] of Object.entries(next.images ?? {})) assets.add(path, data)
    if (next.read !== nowhere) named = new Set(assetPaths(file).filter(path => !assets.pending.has(path)))
    origin = next.origin
    sidecar = next.sidecar ?? emptySidecar()
    savedPlaces = sidecar.states
    unread = next.unread ?? null
    isMended = false
    checks = createChecks()
    walkable = null
    typed = next.draft?.typed ?? null
    doc.open(file, { dirty: next.dirty })
    typed = next.draft?.typed ?? null // whoever hears of the other file still holds what was typed in the one before
    emit('sidecar')
    emit('opened')
  }

  /** The save that is going on. */
  let saving: Promise<unknown> | null = null
  /** One save after the other: what the first has written would be another program's change to the second. */
  async function inTurn(save: () => Promise<SaveOutcome>): Promise<SaveOutcome> {
    while (saving) await saving.catch(() => {})
    const own = save()
    saving = own
    try {
      return await own
    } finally {
      saving = null
    }
  }

  /** Gives images other names, as one step: where the experiment is saved, others have theirs. */
  async function renameImages(names: NamesTaken['names']): Promise<Record<string, string>> {
    const given: Record<string, string> = {}
    for (const [from, to] of Object.entries(names)) given[from] = assets.add(to, await assets.bytes(from))
    // No step can be taken in the middle of a drag, and what is saved must be what the page shows
    if (doc.busy) throw new Error('images need other names in that folder. Let go of what you hold with the mouse, and save again')
    // What a generator made is still what it made
    const asMade = Object.entries(doc.file.worlds).filter(([id, world]) => sidecar.worlds[id]?.generated?.world === hashOf(world))
    doc.edit('Rename images', ({ file }) => {
      for (const { user } of imageUsers(file)) user.image = given[user.image] ?? user.image
    }, { whole: true })
    for (const [id] of asMade) api.rememberGenerated(id, notesOf(id).generated!)
    return given
  }

  /** After a save: the images that lie beside the file now, and those that do not. */
  function placeImages(file: ExperimentFile, written: Iterable<string>, saved: Extract<SaveOutcome, { status: 'saved' }>, hasMoved: boolean): void {
    assets.written(written, hasMoved ? saved.readAsset : undefined)
    const missing = new Set(saved.missing), beside = new Set(assetPaths(file).filter(path => !missing.has(path)))
    elsewhere = new Set([...hasMoved ? named : elsewhere, ...missing].filter(path => !beside.has(path)))
    named = new Set([...named, ...beside])
  }

  /** Writes the experiment as it is now; what is changed while that goes on is not saved. */
  async function writeWith(write: (content: SaveContent) => Promise<SaveOutcome | NamesTaken>): Promise<SaveOutcome> {
    const { file } = doc
    const { states } = sidecar
    const own = assets, before = fileOf(origin)
    const texts = { text: api.text(), sidecar: unread?.sidecar ?? writeSidecar(sidecar), isAll: typed === null }
    // Only images that the file still refers to; what cannot be read lies in the old folder, if anywhere
    const images = await looseImages(), others = assetPaths(file).filter(path => !images[path])
    const copy = Object.fromEntries(before ? others.map(path => [path, own.size(path)]) : [])
    const answer = await write({ ...texts, copy, write: images })
    if (answer.status === 'taken') {
      if (own !== assets) return { status: 'cancelled' }
      const renamed = await renameImages(answer.names)
      const next = await writeWith(answer.again)
      return next.status === 'saved' ? { ...next, renamed: { ...renamed, ...next.renamed } } : next
    }
    // Another experiment may have been opened in the meantime
    if (answer.status !== 'saved' || own !== assets) return answer
    // One that never had a folder has nowhere to copy them from
    const outcome = before ? answer : { ...answer, missing: others }
    origin = outcome.origin
    placeImages(file, Object.keys(images), outcome, fileOf(origin)?.folder !== before?.folder)
    // Images that somebody has taken out of the folder while the experiment was open, and that were read
    // before, are written again
    const found = outcome.missing.length ? Object.keys(await looseImages()) : []
    if (own !== assets) return outcome
    if (found.some(path => outcome.missing.includes(path))) return writeWith(content => files.save(origin, content))
    if (!outcome.notBeside) savedPlaces = states
    if (unread) unread = { ...unread, saved: texts.text }
    doc.markSaved(file)
    // What cannot be saved yet, or was changed meanwhile, is backed up anew: the last backup is older than the file
    if (api.unsaved) backup.renew()
    else void backup.forget()
    emit('origin')
    return outcome
  }

  const writeAs = () => writeWith((content) => {
    const name = fileOf(origin)?.name.replace(/(\.experiment)?\.json$/i, '') ?? (slug(api.name) || 'experiment')
    return files.saveAs(name, origin, content)
  })
  const slug = (text: string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  /**
   * The hash of a world as a maze, worked out once: a large one takes longer than a frame. What a task reads in the
   * world (`taskParams`), as the rules that switch worlds do, does not make it another maze.
   */
  const hashes = new WeakMap<World, string>()
  function hashOf(world: World): string {
    let hash = hashes.get(world)
    if (hash === undefined) {
      const { taskParams: _ofTask, ...maze } = world
      hashes.set(world, hash = hashJson(maze))
    }
    return hash
  }
  const madeNow = (world: World, { generator, values }: Generated) => ({ generator, values, world: hashOf(world) })

  const api: DesignerModel = {
    doc,
    get result() { return result },
    get scene() { return result.worlds[doc.worldId] ?? NOTHING },
    get problems() { return problems },
    get checking() { return checking || looking > 0 },
    get walkable() { return walkable?.map ?? null },
    wantWalkable(wanted) {
      if (walkableWanted === wanted) return
      walkableWanted = wanted
      measure()
      emit('problems')
    },
    get assets() { return assets },
    rig: DEFAULT_RIG,
    get origin() { return origin },
    get changed() {
      if (unread) return unread.text !== unread.saved
      const now = Object.entries(sidecar.states)
      return doc.dirty || now.length !== Object.keys(savedPlaces).length
        || now.some(([id, at]) => savedPlaces[id]?.[0] !== at[0] || savedPlaces[id]?.[1] !== at[1])
    },
    get unsaved() { return api.changed || typed !== null },
    get since(): SavedVersion {
      // Nobody has saved a ready-made design, nor what was made of a v0 maze
      if (doc.saved && origin.kind === 'file') return { file: doc.saved, how: 'saved' }
      return { file: doc.first, how: isMended ? 'mended' : 'opened' }
    },
    get name() {
      if (origin.kind === 'file') return origin.name
      return doc.file.meta?.title || (origin.kind === 'example' ? origin.name : 'Untitled experiment')
    },
    get brokenText() { return unread?.text ?? null },
    get typed() { return typed },
    keepTyped(text) {
      if (text === (unread ? unread.text : typed)) return
      if (!unread) typed = text
      else if (text !== null) unread = { ...unread, text }
      keepBackup()
      emit('origin')
    },

    get sidecar() { return sidecar },
    get notes() { return notesOf(doc.worldId) },
    isHidden: target => onList(notesOf(doc.worldId).hidden, target),
    isLocked: target => onList(notesOf(doc.worldId).locked, target),
    setHidden: (refs, hidden) => setList('hidden', refs, hidden),
    setLocked: (refs, locked) => setList('locked', refs, locked),
    showAll() {
      setNotes(doc.worldId, { hidden: [] })
      emit('sidecar')
    },
    rememberView(view) { setNotes(doc.worldId, { view }) }, // not worth an event: only the next save reads it
    placeState(state, at) {
      const { [state]: _gone, ...others } = sidecar.states
      sidecar = { ...sidecar, states: at ? { ...others, [state]: at } : others }
      keepBackup()
      emit('sidecar')
    },
    get regenerable() {
      const made = notesOf(doc.worldId).generated
      return made && hashOf(doc.world) === made.world ? { generator: made.generator, values: made.values } : null
    },
    carryNotes(world, target, to) {
      const { kind, id } = parseRef(target), renamed = ref(kind, to)
      if (kind === 'world') setNotes(to, notesOf(id))
      for (const key of ['hidden', 'locked'] as const) {
        const list = notesOf(world)[key]
        if (list.includes(target)) setNotes(world, { [key]: [...list.filter(r => r !== target), renamed] })
      }
    },

    open(opened) {
      const { text } = opened, { file } = readExperiment(text)
      const from = { origin: opened.origin, read: opened.readAsset, dirty: false }
      if (file) {
        start(file, { ...from, sidecar: readSidecar(opened.sidecar, file) })
        return { kind: 'experiment' }
      }
      const { value } = parseExperimentText(text)
      const migrated = looksLikeV0(value) ? migrateV0(value, { units: 'cm' }) : null
      if (migrated?.file) {
        // Not a file of its own yet, but its images are still read from the maze's folder. As long as nobody changes
        // anything there is nothing to lose: the maze is still in its file
        start(migrated.file, { ...from, origin: { kind: 'new' } })
        return { kind: 'migrated', notes: migrated.notes }
      }
      start(emptyExperiment(), { ...from, unread: { text, saved: text, sidecar: opened.sidecar } })
      return { kind: 'broken', notes: migrated?.notes }
    },
    create(file, { generated, images } = {}) {
      const next = emptySidecar()
      const { worldId, world } = scopeOf(file)
      if (generated) next.worlds[worldId] = { ...emptyNotes(), generated: madeNow(world, generated) }
      start(file, { origin: { kind: 'new' }, read: nowhere, sidecar: next, images, dirty: true })
    },
    rememberGenerated(world, generated) {
      setNotes(world, { generated: madeNow(doc.file.worlds[world]!, generated) })
    },
    applyText(text) {
      const { file } = readExperiment(text)
      if (!unread || !file) return
      // Now one sees what it came with. The experiment begins here: there is nothing to go back to
      named = new Set(assetPaths(file))
      sidecar = readSidecar(unread.sidecar, file)
      savedPlaces = sidecar.states
      unread = null
      isMended = true
      doc.open(file, { dirty: true })
      emit('sidecar')
    },
    text: () => unread?.text ?? formatExperiment(doc.file),
    save: saveOptions => inTurn(() =>
      origin.kind === 'file' ? writeWith(content => files.save(origin, content, saveOptions)) : writeAs()),
    saveAs: () => inTurn(writeAs),
    recover(draft, opened) {
      const { file } = readExperiment(draft.text)
      // The file may have been changed since the backup was made: saving asks then, as it would have before
      const at = opened && fileOf(opened.origin)
      const from = {
        origin: at ? { ...at, sha256: draft.known ?? at.sha256 } : { kind: 'new' as const }, read: opened?.readAsset ?? nowhere, draft,
      }
      if (!file) {
        start(emptyExperiment(), { ...from, dirty: false, unread: { text: draft.text, saved: opened?.text ?? '', sidecar: draft.sidecar } })
        return
      }
      const images = Object.fromEntries(Object.entries(draft.assets).map(([path, text]) =>
        [path, { bytes: fromBase64(text), type: imageType(path) ?? 'image/png' }]))
      start(file, { ...from, sidecar: readSidecar(draft.sidecar, file), images, dirty: true })
      const onDisk = opened && readExperiment(opened.text).file
      if (!onDisk) return
      // What differs from the file is what is not saved; if that is nothing, there is nothing to back up either
      savedPlaces = readSidecar(opened.sidecar, onDisk).states
      doc.markSaved(onDisk)
      keepBackup()
    },
    forgetDraft: () => backup.forget(),
    thumbnail() {
      const ir = unread ? null : result.worlds[scopeOf(doc.file).worldId]?.ir
      return ir ? planSvg(planDrawing(ir), { style: 'thumbnail' }) : null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      cancelAnalysis?.()
      backup.stop()
      assets.dispose()
      listeners.clear()
    },
  }
  collect()
  scheduleAnalysis()
  return api
}
