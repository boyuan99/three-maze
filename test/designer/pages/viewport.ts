// The scene designer's 3D view without the interface around it, for its own scenarios:
//
//   /test/designer/pages/viewport.html?maze=tMaze               a maze generator, with its defaults
//   /test/designer/pages/viewport.html?file=/mazes/Hallway02/Hallway02.experiment.json
//   ...&theme=dark&view=top&shading=stimulus&tool=wall&select=object:stemLeft,zone:goalLeft
//
// window.lab holds { model, viewport, bench, set(change), run(command), notes }: set() changes the setup
// (tool, view, overlays, ...), run() runs a command of src/designer/app/commands.ts, notes collects
// what the view reported. Keys work as in the app: the view first, then the commands.
import '../../../src/designer/ui/base.css'
import { commandForKey, runCommand } from '../../../src/designer/app/commands.ts'
import type { CommandContext } from '../../../src/designer/app/commands.ts'
import { createModel } from '../../../src/designer/app/model.ts'
import { defaultWorkbench } from '../../../src/designer/app/workbench.ts'
import type { Workbench } from '../../../src/designer/app/workbench.ts'
import type { Ref } from '../../../src/designer/core/refs.ts'
import type { FileService } from '../../../src/designer/files/service.ts'
import { openExample } from '../../../src/designer/files/service.ts'
import { generateExperiment, generatedAssets, generatorById } from '../../../src/designer/generators/index.ts'
import { createViewport } from '../../../src/designer/viewport/index.ts'
import type { ViewportState } from '../../../src/designer/viewport/types.ts'

const query = new URLSearchParams(location.search)
const notes: Array<[string, unknown]> = []

const noFiles = { writeDraft: async () => {}, removeDraft: async () => {}, recent: async () => [], drafts: async () => [] } as unknown as FileService
const maze = query.get('maze') ?? 'tMaze'
const model = createModel({ files: noFiles, rapierVersion: '0.14.0', file: generateExperiment(maze) })
if (query.has('file')) model.open(await openExample(query.get('file')!))
else for (const { path, bytes } of generatedAssets(generatorById(maze).build({}))) model.assets.add(path, { bytes, type: 'image/png' })

const bench: Workbench = { ...defaultWorkbench(), screen: 'edit' }
for (const key of ['view', 'shading', 'tool'] as const) if (query.has(key)) Object.assign(bench, { [key]: query.get(key) })
// As the system asks, so that --theme shows these pictures, too
bench.theme = (query.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) as 'light' | 'dark'
document.documentElement.dataset.theme = bench.theme
await Promise.all(['400 12px Geist', '500 12px Geist', '400 12px "Geist Mono"', '500 12px "Geist Mono"'].map(font => document.fonts.load(font)))

const stateOf = (): ViewportState => ({
  tool: bench.tool, view: bench.view, shading: bench.shading, overlays: { ...bench.overlays }, cutaway: bench.cutaway, snap: { ...bench.snap },
  theme: bench.theme as 'light' | 'dark', smooth: bench.smooth,
})
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const hint = document.querySelector<HTMLElement>('#hint')!
const set = (change: Partial<Workbench>) => {
  Object.assign(bench, change)
  document.documentElement.dataset.theme = bench.theme
  model.wantWalkable(bench.overlays.walkable)
  viewport.setState(stateOf())
}
if (query.has('select')) model.doc.select(query.get('select')!.split(',') as Ref[])
const viewport = createViewport({
  canvas, labels: document.querySelector<HTMLElement>('#labels')!, model, state: stateOf(),
  cube: document.querySelector<HTMLElement>('#cube'),
  events: {
    onPointer: info => { notes.push(['pointer', info]); if (notes.length > 500) notes.shift() },
    onView: view => { notes.push(['view', view]); set({ view }) },
    onTool: tool => { notes.push(['tool', tool]); set({ tool }) },
    onHint: (h) => { hint.textContent = h ? [h.text, ...h.keys.map(k => `${k.key} ${k.does}`)].join('   ') : '' },
    onContextMenu: at => { notes.push(['menu', at]) },
    onNotify: message => { notes.push(['notify', message]) },
  },
})

const context = {
  model, bench: new Proxy(bench, { set(target, key, value) { Object.assign(target, { [key]: value }); set({}); return true } }),
  view: {
    frame: (refs?: readonly Ref[]) => viewport.frame(refs),
    wayOf: arrow => viewport.wayOf(arrow),
    turnPlan: () => viewport.turnPlan(),
  },
  clipboard: { write: async (text: string) => { sessionStorage.clip = text }, read: async () => String(sessionStorage.clip ?? '') },
  notify: (message: string) => { notes.push(['notify', message]) },
  open: async () => {}, save: async () => false, addToList: null, addAsMazes: async () => {}, exportV0: async () => {}, exportDrawing: async () => {}, close: async () => {},
} as CommandContext
addEventListener('keydown', (event) => {
  if (viewport.key(event)) return event.preventDefault()
  const command = commandForKey(event, context, false)
  if (!command) return
  event.preventDefault()
  void command.run(context)
})
Object.assign(window, { lab: { model, viewport, bench, set, run: (id: string) => runCommand(id, context), notes } })
document.body.dataset.ready = '1'
