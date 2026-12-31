// A press on Look (src/control/look/openLook.ts), with the real stores: what its window is given of what is chosen in the list.
import { afterEach, expect, it } from 'vitest'
import { openLook } from '../../../src/control/look/openLook.ts'
import type { LookedAt } from '../../../src/electron.d.ts'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'
import { rigSaid } from './restSamples.ts'

let rig: RestRig
afterEach(() => rig.end())

/** The window on a PC with an experiment of v0.3, a maze that somebody has imported and an experiment of v1 that lies elsewhere */
async function open(): Promise<LookedAt[]> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S' } }
    pc.ship('S')
    pc.scenes = { serial_custom_9: { id: 'serial_custom_9', config: { name: 'Mine', objects: [], _basePath: 'maze://mine/' }, path: 'D:\\mazes\\Mine.json' } }
    pc.disk = { 'D:\\lab\\rooms.experiment.json': { name: 'Three rooms', worlds: ['grey', 'red'], content: '{"v": 7}' } }
    pc.added = Object.keys(pc.disk)
  })
  rig.screens[1]!.bounds = { x: -1600, y: 0, width: 1600, height: 1000 } // that of the animal
  rig.rigFile = { ...rigSaid(), picture: { eyeHeight: 4.2, displayMode: 'latest', displayDelayUs: null } }
  const given: LookedAt[] = []
  window.electron!.openLook = async (what) => { given.push(structuredClone(what)); return { isOpen: true, why: '' } }
  await rig.open()
  return given
}
async function look(kind: 'experiment' | 'maze', id: string): Promise<void> {
  rig.view.chosen = { kind, id }
  await rig.settle()
  await openLook(rig.control)
}

it('shows the maze of an experiment, one without an experiment, and an experiment of v1 in the world of the picture, in the shape of the screen of the animal', async () => {
  const given = await open(), rooms = 'design:D:\\lab\\rooms.experiment.json'
  await look('experiment', `${OWN}a_experiment.py`)
  await look('maze', 'serial_custom_9')
  await look('experiment', rooms)
  rig.view.world = { entry: rooms, name: 'red' }
  await openLook(rig.control)
  const design = { name: 'Three rooms', aspect: 1.6, design: { content: '{"v": 7}', basePath: 'maze://Three rooms/' }, worlds: ['grey', 'red'], eyeHeight: 4.2 }
  expect(given).toEqual([
    { name: 'S', aspect: 1.6, maze: expect.objectContaining({ name: 'S', _basePath: 'maze://s/' }) },
    { name: 'Mine', aspect: 1.6, maze: { name: 'Mine', objects: [], _basePath: 'maze://mine/' } },
    { ...design, world: 'grey' }, { ...design, world: 'red' }
  ])
  expect(rig.library.count('openScene')).toBe(0)
})

it('says why there is no window', async () => {
  await open()
  window.electron!.openLook = async () => ({ isOpen: false, why: 'The stimulus comes first.' })
  await look('experiment', `${OWN}a_experiment.py`)
  expect(rig.control.message.value).toBe('The stimulus comes first.')
})
