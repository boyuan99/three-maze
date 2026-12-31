// What a person does with the list of the experiments, for whoever draws it: imports mazes, pairs one with an experiment, adds experiments of the
// scene designer, takes something off, takes the last step back, puts the new version of a maze in the place of the old; the menus of what is chosen;
// the folders and the scene designer.
//
//   const { itemsFor, importMaze, ... } = useShelf()     in the setup of a component
//
// What came of it is chosen in the list, and what there is to say of it stands over the list (ListNews.vue).
import { nextTick } from 'vue'
import type { Entry, Maze } from '../../console/entries.ts'
import { listed } from '../../console/words.ts'
import { IS_DESIGN } from '../../console/designStart.ts'
import { useLibraryStore } from '../../stores/library.ts'
import type { Done, Imported } from '../../stores/library.ts'
import type { MenuAction, MenuItem } from '../../ui/parts/menu.ts'
import { useControl } from '../control.ts'
import { isOutdated } from './list.ts'
import type { What } from './rest.ts'

type Renews = { renew(maze: string): Promise<Done & { id: string }> }

const WAIT = { disabled: true, hint: 'the stimulus comes first' }, RUNS = { disabled: true, hint: 'it runs now' }

/** What is under way in this window. Until it is done another press on anything that changes the list is one too many, and so is one for a second dialog */
const isUnderWay = { step: false, dialog: false }

export function useShelf() {
  const control = useControl(), library = useLibraryStore(), { view, rest, isOn, isBusy, tell } = control, { news } = rest

  /** Does what a press asks for. If what had the keyboard goes with it, the keyboard is at the name of what is chosen then, and not lost */
  async function keepKeyboard(work: () => unknown): Promise<void> {
    const isLost = () => document.activeElement === document.body, wasLost = isLost()
    await work()
    await nextTick()
    if (!wasLost && isLost()) void control.focus('name')
  }
  async function once(what: keyof typeof isUnderWay, work: () => Promise<void>): Promise<void> {
    if (isUnderWay[what]) return
    isUnderWay[what] = true
    try {
      await keepKeyboard(work)
    } finally {
      isUnderWay[what] = false
    }
  }

  // ---- choosing ----
  /** A maze, or the experiment that uses it by now */
  function chooseMaze(id: string): void {
    if (library.mazes.some(maze => maze.id === id)) {
      control.choose({ kind: 'maze', id })
      if (!view.open.includes('maze')) view.open.push('maze')
    } else {
      const user = library.entries.find(({ maze }) => maze?.id === id)
      if (user) control.choose({ kind: 'experiment', id: user.id })
    }
  }

  /** The other version of an experiment. A search that hides it is over */
  const chooseVersion = (id: string): Promise<void> => keepKeyboard(() => {
    view.query = ''
    control.choose({ kind: 'experiment', id })
  })

  // ---- changing the list ----
  /** Does one step, and says what came of it. `then` chooses what to show of it */
  const step = <T extends Done>(change: () => Promise<T>, then: (done: T) => void): Promise<void> => once('step', async () => {
    const before = { ...view.chosen }, done = await change()
    if (done.isDone) Object.assign(news, { words: '', change: library.lastChange, before })
    else news.words = done.why
    then(done)
  })
  /** `insteadOf`: the pair whose place it takes */
  function pair(maze: string, file: string, insteadOf = ''): Promise<void> {
    return step(() => library.pair(maze, file, insteadOf), ({ id }) => { if (id) control.choose({ kind: 'experiment', id }) })
  }
  function remove(one: Exclude<What, { kind: 'example' | 'tool' }>): Promise<void> {
    if (one.kind === 'maze') return step(() => library.remove(one.maze.id), ({ isDone }) => { if (isDone) control.choose({ kind: 'experiment', id: '' }) })
    const { id, file, maze } = one.entry
    return step(() => library.remove(id), ({ isDone }) => {
      if (!isDone) return
      const own = library.entries.find(entry => entry.file === file && !entry.isPair && !entry.design)
      if (own) control.choose({ kind: 'experiment', id: own.id })
      else if (maze) chooseMaze(maze.id)
      else control.choose({ kind: 'experiment', id: '' })
    })
  }
  function renew(maze: string): Promise<void> {
    const file = rest.entry.value?.file
    return step(() => (library as unknown as Renews).renew(maze), ({ isDone, id }) => {
      if (!isDone) return
      const its = library.entries.find(entry => entry.file === file && entry.maze?.id === id)
      if (its) control.choose({ kind: 'experiment', id: its.id })
      else chooseMaze(id)
    })
  }
  const undo = (): Promise<void> => once('step', async () => {
    const { isDone, why } = await library.undo(), { before } = news
    Object.assign(news, { words: why, change: '', before: null })
    if (isDone && before) control.choose(before)
  })

  // ---- importing ----
  /** `file`: an experiment whose maze is missing, which is to run in it */
  async function take(all: readonly Imported[], file = ''): Promise<void> {
    if (!all.length) return
    const good = all.filter(({ mazes }) => mazes.length), bad = all.filter(({ mazes }) => !mazes.length)
    view.trouble = bad.length ? { file: listed(bad.map(one => one.file)), why: bad.length > 1 ? bad.map(one => `${one.file}: ${one.why}`).join(' ') : bad[0]!.why } : null
    const said = good.flatMap(({ words, notes }) => [words, ...notes]).filter(Boolean)
    // Two files can have the same maze
    const names = [...new Set(good.flatMap(({ mazes }) => mazes))].map(id => rest.mazeBy(id)?.name ?? '').filter(Boolean)
    // One maze is seen, because it is chosen. Of several only the first is, and without an experiment there is no list
    if (names.length > 1 || rest.isEmpty.value) said.unshift(`${listed(names)} ${names.length > 1 ? 'are' : 'is'} imported.`)
    Object.assign(news, { words: '', isManyLost: bad.length > 1 })
    if (bad.length) control.openList('experiments') // which says why; the files may have been dropped on another one
    const [first] = good.flatMap(({ mazes }) => mazes)
    if (first === undefined) return
    if (file) await pair(first, file)
    else chooseMaze(first)
    news.words = [...said, news.words].filter(Boolean).join(' ') // and why it could not be paired
  }
  const importMaze = (file = ''): Promise<void> => once('dialog', async () => take(await library.importMaze(), file))

  // ---- experiments of the scene designer ----
  /** By the paths of their files. The first is chosen; what is not taken says why */
  async function addDesigns(paths: readonly string[]): Promise<void> {
    if (!paths.length) return
    news.saved = ''
    const before = { ...view.chosen }, { ids, refused, isChange } = await library.addDesigns(paths)
    view.trouble = refused.length ? { file: listed(refused.map(({ file }) => file)), why: refused.map(({ file, why }) => refused.length > 1 ? `${file}: ${why}` : why).join(' '), isDesign: true } : null
    Object.assign(news, { words: '', isManyLost: refused.length > 1, ...isChange && { change: library.lastChange, before } })
    if (ids[0]) control.choose({ kind: 'experiment', id: ids[0] })
    else control.openList('experiments')
  }
  const chooseDesigns = (): Promise<void> => once('dialog', async () => addDesigns(await window.electron?.chooseDesigns?.() ?? []))
  /** An experiment comes on the list as it is, by the path of its file; a maze is imported */
  async function importFiles(files: Iterable<File>): Promise<void> {
    const all = [...files], pathOf = window.electron?.designer?.pathOfDropped, paths = all.map(file => IS_DESIGN.test(file.name) ? pathOf?.(file) ?? '' : '')
    const mazes = all.filter((_, i) => !paths[i])
    if (mazes.length) await take(await library.importFiles(mazes))
    const { trouble } = view
    await addDesigns(paths.filter(Boolean))
    view.trouble ??= trouble
  }

  // ---- the folders and the designer ----
  async function openFolder(which: 'experiments' | 'mazes', name?: string): Promise<void> {
    if (!await window.electron?.openFolder?.(which, name)) tell('The folder could not be opened.')
  }
  /** Shows a file in its folder: the data of a session, or a maze where it was imported from */
  async function showFile(file: string): Promise<void> {
    if (!await window.electron?.showSessionFile?.(file)) tell('The file is not there any more.')
  }
  /** The folder of the data, with its last file selected, if nobody has moved that away since */
  async function showData(folder: string, last: string): Promise<void> {
    const show = window.electron?.showSessionFile
    if (!await show?.(last) && !await show?.(folder)) tell('The folder is not there.')
  }
  const showMaze = ({ name, path, isImported }: Maze): Promise<void> => isImported ? showFile(path) : openFolder('mazes', name)
  /** Somebody walks through an experiment of v1 in the scene designer: at any speed, from any place, trial by trial, and nothing is recorded */
  function walk(file: string): void { if (!isBusy.value) void window.electron?.openDesigner?.({ file, walk: true }) }
  /** One that was imported by an older version may not say from where */
  const hasFile = (maze: Maze | null): maze is Maze => maze !== null && (!maze.isImported || maze.path !== '')
  function edit({ name, path, isImported }: Maze): void {
    if (isImported) control.openDesigner(path)
    else if (!isBusy.value) void window.electron?.openDesigner?.({ maze: name })
  }

  // ---- the menus ----
  /** The pair that a session has now stays as it is */
  const ifItRuns = (entry: Entry | null): Partial<MenuAction> => isOn.value && entry?.id === control.entry.value ? RUNS : {}
  /** The experiments with which a maze can be paired; of a pair, which `now` is, those that can take its place */
  function pairItems(maze: Maze, now: Entry | null = null): MenuItem[] {
    const nameIn = ({ config, name }: Maze) => config?.name ?? name
    const older = now ? [] : library.entries.filter(entry => entry.isPair && nameIn(entry.maze!) === nameIn(maze))
    return [
      { title: `Run in ${maze.name}` },
      ...library.experiments.map(({ file, name, maze: named }): MenuItem => ({
        label: name, hint: named === null ? 'names no maze' : `written for ${named}`, ...now && { on: file === now.file }, run: () => { void pair(maze.id, file, now?.id) }
      })),
      // A maze that was edited and imported once more by hand
      ...older.length ? [{ title: 'In the place of an older one' }] : [],
      ...older.map((entry): MenuItem => ({ label: entry.name, hint: `in ${entry.maze!.name}`, run: () => { void pair(maze.id, entry.file, entry.id) }, ...ifItRuns(entry) }))
    ]
  }
  /** What one can do with a line of the list, besides what stands beside its name */
  function itemsFor(one: What | null): MenuItem[] {
    if (!one || one.kind === 'example' || one.kind === 'tool') return []
    const entry = one.kind === 'experiment' ? one.entry : null, maze = one.kind === 'maze' ? one.maze : one.entry.maze
    const canPair = !entry || entry.isPair, canGo = entry ? entry.isPair : maze!.isImported
    const waits: MenuItem[] = isOn.value ? [{ label: 'Look', icon: 'cube', ...WAIT }, { label: 'Rehearse', icon: 'person-simple-walk', ...WAIT }, 'rule'] : []
    if (entry?.design) {
      const { path, isShipped } = entry.design
      return [
        ...waits,
        { label: 'Edit in the designer', icon: 'arrow-square-out', ...isShipped && { hint: 'saves a copy of your own' }, run: () => control.openDesigner(path), ...isBusy.value && WAIT },
        { label: 'Walk through it in the designer', icon: 'person-simple-walk', disabled: entry.design.content === null || !!entry.problem, run: () => walk(path), ...isBusy.value && WAIT },
        { label: 'Show the experiment\u2019s file', icon: 'folder-open', run: () => { void showFile(path) } },
        ...isShipped ? [] : ['rule' as const, { label: 'Remove from the list', icon: 'trash', danger: true, run: () => { void remove(one) }, ...ifItRuns(entry) }]
      ]
    }
    return [
      ...waits,
      ...isOutdated(maze) ? [{ label: 'Take the new version of its maze', icon: 'arrow-clockwise', run: () => { void renew(maze!.id) }, ...isOn.value && WAIT }] : [],
      // An imported maze is a copy: what is saved in the designer does not run by itself
      { label: 'Edit in the designer', icon: 'arrow-square-out', disabled: !hasFile(maze), ...maze?.path && { hint: 'then import it again' }, run: () => edit(maze!), ...isBusy.value && WAIT },
      ...entry ? [{ label: 'Show the experiment\u2019s file', icon: 'file', run: () => { void openFolder('experiments', entry.file) } }] : [],
      { label: 'Show the maze\u2019s file', icon: 'folder-open', disabled: !hasFile(maze), run: () => { void showMaze(maze!) } },
      ...canPair ? ['rule' as const, { label: entry ? 'Pair with another experiment' : 'Pair with an experiment', icon: 'link', items: pairItems(maze!, entry), ...ifItRuns(entry) }] : [],
      ...canGo ? [{ label: 'Remove from the list', icon: 'trash', danger: true, run: () => { void remove(one) }, ...ifItRuns(entry) }] : []
    ]
  }
  const addItems = (): MenuItem[] => [
    { label: 'New experiment in the designer', icon: 'arrow-square-out', run: () => control.openDesigner(), ...isBusy.value && WAIT },
    { label: 'Add experiments of the designer', icon: 'file-plus', run: () => { void chooseDesigns() }, ...isBusy.value && WAIT },
    'rule',
    { label: 'Import a maze', icon: 'arrow-square-in', run: () => { void importMaze() }, ...isBusy.value && WAIT },
    { label: 'Open the folder of the experiments', icon: 'folder-open', run: () => { void openFolder('experiments') } },
    { label: 'Open the folder of the mazes', icon: 'folder-open', run: () => { void openFolder('mazes') } }
  ]
  return { chooseVersion, pair, remove, renew, undo, importMaze, addDesigns, chooseDesigns, importFiles, openFolder, showFile, showData, showMaze, edit, hasFile, pairItems, itemsFor, addItems, keepKeyboard }
}
