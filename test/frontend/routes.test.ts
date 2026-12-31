// The app's routes (src/scenes/index.js): the page each path opens, and that the main process, which opens the windows of
// the scenes, finds these pages.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMemoryHistory, createRouter } from 'vue-router'
import { expect, it } from 'vitest'
import { generateRoutes } from '../../src/scenes/index.js'
import { SCENE_KINDS } from '../../src/scenes/kinds.js'
import { startMain } from './mainProcess.ts'

const newRouter = () => createRouter({ history: createMemoryHistory(), routes: generateRoutes() })

it.each([
  ['/', 'control', 'control/ControlWindow'], // where the program begins
  ['/look', 'look', 'control/look/LookWindow'],
  ['/results', 'results', 'control/results/ResultsWindow'],
  ['/scene/custom/serial_custom_3?rehearsal', 'custom-serial-scene', 'scenes/serial/PythonCustomScene'],
  ['/scene/scene1', 'scene1', 'scenes/gallery/DemoScene1'],
  ['/scene/scene2', 'scene2', 'scenes/gallery/DemoScene2'],
  ['/scene/hallway', 'hallway', 'scenes/gallery/HallwayScene'],
  ['/scene/physics-maze', 'physics-maze', 'scenes/physics/HallwayControlScene'],
  ['/scene/physics-maze-02', 'physics-maze-02', 'scenes/physics/HallwayControlScene02'],
  ['/v1/experiment', 'v1-experiment', 'scenes/v1/ExperimentScene']
])('%s opens %s, the page %s.vue', async (address, name, file) => {
  const router = newRouter()
  await router.push(address)
  const { matched: [record], name: opened } = router.currentRoute.value
  expect([opened, record?.components!.default]).toEqual([name, (await import(/* @vite-ignore */ `../../src/${file}.vue`)).default])
})

it('/designer opens the scene designer', () => {
  expect(newRouter().resolve('/designer').name).toBe('designer') // its page takes seconds to load here
})

it('the main process opens every scene by its address, that of an experiment and those in code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-routes-'))
  try {
    const main = await startMain(dir), router = newRouter()
    const inCode = Object.values(SCENE_KINDS).flatMap(({ scenes }) => scenes.map(({ id }) => id))
    expect(new Set(inCode).size).toBe(inCode.length)
    for (const id of [...inCode, 'serial_custom_7', 'serial_custom_experiment_a_experiment.py']) await main.page().openScene!(id, { config: { name: 'Room', objects: [] } })
    expect(main.scenes().map(({ url }) => router.resolve(new URL(url).hash.slice(1)).name)).toEqual([...inCode, 'custom-serial-scene', 'custom-serial-scene'])
    await main.settled()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
