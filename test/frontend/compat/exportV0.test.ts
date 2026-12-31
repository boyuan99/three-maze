// An experiment file as a v0 maze (src/compat/v0/exportV0.ts, plan item TS-10): what v0.3 draws and
// collides of the exported maze, compared with the compiled experiment, and a note for everything a v0
// maze cannot say. v0.3 is the v0 loader here (buildV0Scene, v0Physics), whose equality with v0.3's
// own code is shown in test/frontend/v0Reference.test.ts; equivalence.test.ts goes there and back.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildV0Scene, exportV0, v0Physics } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { sceneOf } from '../../../src/compiler/ir.ts'
import { valueAt } from '../../../src/experiment/diagnostics.ts'
import type { ExperimentFile, Material, SceneNode, Vec2, Vec3, World } from '../../../src/experiment/types.ts'
import { createPrimitiveGeometry } from '../../../src/render/sceneContent.ts'
import { nodeLoaders } from '../v0Reference/harness.ts'
import { compareMembership, compiled, notesAt, placesOf, random, readText } from './helpers.ts'
import type { Placed } from './helpers.ts'

const CHESS = 'assets/Chess_Pattern.jpg'

const experiment = (objects: SceneNode[], world: Partial<World> = {}, file: Partial<ExperimentFile> = {}) => ({
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'room',
  worlds: { room: { fall: 'gravity', objects, spawns: { start: { position: [0, 0, 0] } }, ...world } },
  ...file
}) as ExperimentFile

/** An experiment as v0.3 gets it, and what v0.3 makes of it. */
async function exported(file: ExperimentFile) {
  const { ir, manifest } = compiled(file)
  const { config, notes } = exportV0(ir)
  // As the app stores and reads it: plain JSON, with the folder of the file
  const maze = { ...JSON.parse(JSON.stringify(config)), _basePath: 'mazes/Hallway04/' } as V0SceneConfig
  expect(maze).toEqual({ ...config, _basePath: 'mazes/Hallway04/' })
  const { scene, meshes, lights } = await buildV0Scene(maze, { aspect: 1, loaders: nodeLoaders })
  scene.updateMatrixWorld(true)
  return {
    ir, manifest, config, notes, lights,
    meshes: Object.fromEntries(meshes.map(({ name, mesh }) =>
      [name, mesh as THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>])),
    colliders: v0Physics(maze).solids.map(({ shape, position, colliderRotation }): Placed =>
      ({ shape, translation: position, rotation: colliderRotation }))
  }
}
type Exported = Awaited<ReturnType<typeof exported>>

/** The corners of a mesh in the world, sorted, as text to a millionth of a cm. */
function cornersOf(mesh: THREE.Mesh): string[] {
  const p = mesh.geometry.getAttribute('position')
  const corners = Array.from({ length: p.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray()
      .map(v => (Math.round(v * 1e6) / 1e6 + 0).toFixed(6)).join(' '))
  return [...new Set(corners)].sort()
}

/** That v0.3 draws a box where the experiment has it, whatever angles and sizes are written for it. */
function expectSamePlace({ ir, meshes }: Exported, id: string, message = id) {
  const { shape, position, rotation } = ir.world.primitives.find(primitive => primitive.id === id)!
  const mesh = new THREE.Mesh(createPrimitiveGeometry(shape, null))
  mesh.position.fromArray(position)
  mesh.quaternion.fromArray(rotation)
  mesh.updateMatrixWorld(true)
  expect(cornersOf(meshes[id]!), message).toEqual(cornersOf(mesh))
}

describe('where things stand', () => {
  const wall = (id: string, from: Vec2, to: Vec2): SceneNode => ({ type: 'wall', id, from, to, height: 10 })
  // A T-maze of walls, half of which stand across, as v0.3's colliders cannot
  const tMaze = experiment([
    { type: 'box', id: 'stem', size: [10, 1, 60], position: [0, -0.5, 0] },
    { type: 'box', id: 'arms', size: [80, 1, 10], position: [0, -0.5, -35] },
    wall('stemLeft', [-5.5, 30], [-5.5, -29.5]), wall('stemRight', [5.5, -29.5], [5.5, 30]),
    wall('stemEnd', [-5, 30.5], [5, 30.5]), wall('armsBack', [40, -40.5], [-40, -40.5]),
    wall('leftFront', [-40, -29.5], [-6, -29.5]), wall('rightFront', [6, -29.5], [40, -29.5]),
    wall('leftEnd', [-40.5, -40], [-40.5, -30]), wall('rightEnd', [40.5, -30], [40.5, -40]),
    { type: 'cylinder', id: 'pillar', radius: 1.5, height: 8, position: [0, 4, -36], yaw: 30 },
    { type: 'sphere', id: 'ball', radius: 2, position: [20, 2, -35], rotation: [10, 20, 30] },
    {
      type: 'group', id: 'gate', position: [0, 0, -20], yaw: 90,
      children: [{ type: 'box', id: 'post', size: [1, 6, 3], position: [0, 3, 4] }]
    }
  ])

  it('v0.3 collides with the space the experiment has, walls that stand across included', async () => {
    const { manifest, colliders, notes, config } = await exported(tMaze)
    const { different, compared } = compareMembership(manifest.colliders, [colliders], 100_000, 3)
    expect(different).toEqual([[]])
    expect(compared).toBeGreaterThan(90_000)
    expect(notes.filter(note => note.message.includes('ignores the rotation'))).toEqual([])
    // The walls along z and the post in the turned group; walls along x need nothing, from either end
    const swapped = notes.find(note => note.message.startsWith('Turned by a quarter turn'))!
    const names = placesOf(swapped).map(at => config.objects[Number(at.split('/')[2])]!.name)
    expect(names).toEqual(['stemLeft', 'stemRight', 'leftEnd', 'rightEnd', 'post'])
  })

  it('and draws every object where it stands', async () => {
    const built = await exported(tMaze)
    const { primitives } = built.ir.world
    expect(built.config.objects.map(object => object.name)).toEqual(primitives.map(primitive => primitive.id))
    for (const { id, shape, position } of primitives) {
      if (shape.kind === 'box') expectSamePlace(built, id)
      else expect(built.meshes[id]!.position.toArray()).toEqual(position)
    }
  })

  it('an object at an angle is drawn right and collided as if it were straight: a warning', async () => {
    const hint: SceneNode = { type: 'box', id: 'hint', size: [1, 5, 9], yaw: 30, collider: 'none' }
    const built = await exported(experiment([wall('diagonal', [0, 0], [30, 30]), hint]))
    expectSamePlace(built, 'diagonal')
    expectSamePlace(built, 'hint')
    expect(notesAt(built.notes, '/objects/0/rotation')).toEqual(["warning: v0.3's collider ignores the rotation: " +
      'the animal collides with the object as if it stood straight.'])
    expect(notesAt(built.notes, '/objects/1/rotation')).toEqual([]) // nothing collides with it
    const { different } = compareMembership(built.manifest.colliders, [built.colliders], 20_000, 4)
    expect(different[0]!.length).toBeGreaterThan(100)
  })

  it('any rotation comes out as the three angles by which v0.3 turns', async () => {
    const next = random(5)
    const angle = () => next() < 0.3 ? 90 * Math.floor(next() * 8 - 4) : next() * 720 - 360
    for (let n = 0; n < 300; n++) {
      const rotation: Vec3 = [angle(), angle(), angle()]
      const built = await exported(experiment([
        { type: 'box', id: 'thing', size: [1, 2, 3], position: [4, 5, 6], rotation, collider: 'none' }
      ]))
      expectSamePlace(built, 'thing', String(rotation))
    }
  })

  it('writes the angles one would write', async () => {
    const turns = [{ yaw: 45 }, { yaw: 200 }, { rotation: [60, 0, 0] as Vec3 }]
    const { config } = await exported(experiment(turns.map((turn, i) =>
      ({ type: 'box', id: `box${i}`, size: [1, 2, 3], collider: 'none', ...turn }))))
    expect(config.objects.map(object => object.rotation))
      .toEqual([{ x: 0, y: Math.PI / 4, z: 0 }, { x: 0, y: -160 / 180 * Math.PI, z: 0 }, { x: Math.PI / 3, y: 0, z: 0 }])
  })

  it('a flat panel becomes a thin box behind its surface that nobody collides with', async () => {
    const { config, colliders, notes, meshes } = await exported(experiment([
      { type: 'plane', id: 'cue', size: [6, 4], position: [-5, 3, 2], yaw: 90 },
      { type: 'plane', id: 'floorCue', size: [6, 4], position: [0, 0.02, 0], rotation: [-90, 0, 0] }
    ]))
    const edges = (id: string) => {
      const { min, max } = new THREE.Box3().setFromObject(meshes[id]!)
      return [...min.toArray(), ...max.toArray()].map(v => Math.round(v * 1e6) / 1e6)
    }
    expect(edges('cue')).toEqual([-5.01, 1, -1, -5, 5, 5])
    expect(edges('floorCue')).toEqual([-3, 0.01, -2, 3, 0.02, 2])
    expect(colliders).toEqual([])
    expect(config.objects.map(object => object.physics)).toEqual([{ enabled: false }, { enabled: false }])
    expect(notesAt(notes, '/objects/0/geometry').join()).toMatch(/^info: A flat panel is written as a box 0\.01 cm deep/)
  })

  it('lengths in mm and m arrive in cm', async () => {
    const node: SceneNode = { type: 'box', id: 'thing', size: [0.4, 0.1, 1.4], position: [0, 1.005, 0] }
    const { config, notes } = await exported(experiment([node], {}, { units: { length: 'm' } }))
    expect(config.objects[0]!.geometry).toEqual({ type: 'box', width: 40, height: 10, depth: 140 })
    expect(config.objects[0]!.position).toEqual({ x: 0, y: 100.5, z: 0 })
    expect(notesAt(notes, '')).toContain('info: Lengths are written in cm; the experiment is in m.')
  })
})

describe('what things look like', () => {
  const lit: Material = { shading: 'standard' }
  /** One box for each material, named after it. */
  const looks = (materials: Record<string, Material>, world: Partial<World> = {}) =>
    exported(experiment(Object.keys(materials).map(material =>
      ({ type: 'box', id: material, size: [40, 1, 140], material })), { materials, ...world }))

  it('standard materials keep their looks, also where v0.3 takes 0 for something else', async () => {
    const { meshes, config, notes } = await looks({
      red: { ...lit, color: '#ff0000', roughness: 0.4, metalness: 0.6 },
      black: { ...lit, color: '#000000' }, smooth: { ...lit, roughness: 0 }
    })
    const { color, roughness, metalness } = meshes.red!.material
    expect([color.getHexString(), roughness, metalness]).toEqual(['ff0000', 0.4, 0.6])
    // Colour 0 would have been drawn white, roughness 0 as 1
    expect(config.objects[1]!.material!.color).toBe(1)
    expect(meshes.black!.material.color.getHexString()).toBe('000001')
    expect(meshes.smooth!.material.roughness).toBe(0.01)
    expect(notesAt(notes, '/objects/1/material/color'))
      .toEqual(['info: Black is written as 1 (#000001), because v0.3 draws colour 0 white.'])
    expect(notesAt(notes, '/objects/2/material/roughness').join()).toMatch(/^info: Roughness 0 is written as 0\.01/)
  })

  it('unlit colours are shown as they are, by one ambient light of intensity pi', async () => {
    const { lights, meshes, notes } = await looks({ cue: { color: '#336699' }, other: { color: '#000000' } },
      { lights: [{ type: 'point', position: [0, 9, 0] }] })
    expect(lights.map(light => light.type)).toEqual(['AmbientLight'])
    const { color, roughness, metalness } = meshes.cue!.material
    // Ambient light on a matt surface in three.js r169 (BRDF_Lambert): light x colour / pi, but for metals
    const [light] = lights
    const shown = color.clone().multiply(light!.color).multiplyScalar(light!.intensity / Math.PI * (1 - metalness))
    expect(shown.getHexString()).toBe('336699')
    expect(roughness).toBe(1)
    expect(notesAt(notes, '/lights/0')).toEqual(['info: v0.3 draws every material lit, and nothing in the experiment ' +
      "is. Under this one light v0.3 shows every colour as it is: add no other. The experiment's own lights light " +
      'nothing and are left out.'])
  })

  it('unlit things among lit ones depend on the lights in v0.3: a warning on each', async () => {
    const { lights, notes } = await looks({ cue: {}, wall: lit, soft: { shading: 'lambert' } },
      { lights: [{ type: 'ambient', intensity: 0.5 }] })
    expect(lights.map(light => light.intensity)).toEqual([0.5])
    expect(notesAt(notes, '/objects/0/material').join()).toMatch(/^warning: Unlit in the experiment/)
    expect(notesAt(notes, '/objects/1/material')).toEqual([])
    expect(notesAt(notes, '/objects/2/material').join()).toMatch(/^info: Written as v0\.3's only kind of material/)
  })

  const tiled: Partial<World> = {
    materials: { m: { texture: 't' } }, textures: { t: { image: CHESS, period: [10, 20] } }
  }

  it.each([
    { name: 'a floor', node: { type: 'box', size: [40, 1, 140] }, faces: [40, 140] },
    { name: 'a wall along x', node: { type: 'wall', from: [0, 0], to: [70, 0], height: 10 }, faces: [70, 10] },
    { name: 'a wall along z', node: { type: 'wall', from: [0, 0], to: [0, 70], height: 10 }, faces: [70, 10] },
    { name: 'a panel', node: { type: 'plane', size: [20, 30] }, faces: [20, 30] }
  ])('$name: the image has the same size on its largest faces', async ({ node, faces: [across, up] }) => {
    const { meshes } = await exported(experiment([{ ...node, id: 'thing', material: 'm' } as SceneNode], tiled))
    const { geometry: { parameters: { width, height, depth } }, material: { map } } = meshes.thing!
    // The largest faces, across and up as three.js lays an image on them, are those of the experiment
    const faces = [[depth, height], [width, depth], [width, height]].sort((a, b) => b[0]! * b[1]! - a[0]! * a[1]!)
    expect(faces[0]).toEqual([across, up])
    expect(map!.repeat.toArray()).toEqual([across! / 10, up! / 20])
    expect([map!.wrapS, map!.wrapT]).toEqual([THREE.RepeatWrapping, THREE.RepeatWrapping])
  })

  it('a box with an image keeps its turn where the image would lie otherwise without it', async () => {
    const turned = async (yaw: number, size: Vec3) => {
      const box: SceneNode = { type: 'box', id: 'thing', size, yaw, material: 'm' }
      const { config, notes } = await exported(experiment([box], tiled))
      const warned = notesAt(notes, '/objects/0/rotation').length > 0
      return { yaw: config.objects[0]!.rotation?.y, warned, note: notesAt(notes, '/objects/0/geometry').join() }
    }
    // A floor across: drawn right, and v0.3 collides it wrong
    expect(await turned(90, [40, 1, 140])).toEqual({ yaw: Math.PI / 2, warned: true, note: '' })
    // Turned half around, or square, a box stands on itself, and v0.3 collides it right
    expect(await turned(180, [40, 1, 140])).toEqual({ yaw: Math.PI, warned: false, note: '' })
    expect(await turned(90, [40, 1, 40])).toEqual({ yaw: Math.PI / 2, warned: false, note: '' })
    expect(await turned(180, [40, 10, 1])).toEqual({ yaw: Math.PI, warned: false, note: '' })
    // A wall across carries the image on its sides as before
    const across = await turned(90, [40, 10, 1])
    expect(across).toMatchObject({ yaw: undefined, warned: false })
    expect(across.note).toMatch(/^info: Turned by a quarter turn .* On its top and bottom the image is not turned/)
  })

  it('an image that covers a face once is not repeated, and stretched faces give a warning', async () => {
    const { config, notes } = await exported(experiment([
      { type: 'box', id: 'once', size: [4, 5, 6], material: 'once' },
      { type: 'box', id: 'tiles', size: [40, 2, 140], position: [0, 20, 0], material: 'tiles' }
    ], {
      materials: { once: { texture: 'once' }, tiles: { texture: 'tiles' } },
      textures: { once: { image: CHESS }, tiles: { image: CHESS, period: [10, 10] } }
    }))
    expect(config.objects.map(object => object.material!.repeat)).toEqual([undefined, { x: 4, y: 14 }])
    expect(notesAt(notes, '/objects/0/material/repeat')).toEqual([])
    expect(notesAt(notes, '/objects/1/material/repeat')).toEqual(['warning: v0.3 stretches the image where a face ' +
      'has another size than the largest ones. One image covers 10 \u00d7 10 cm there, but 35 \u00d7 0.143 on +X and -X, ' +
      'and 10 \u00d7 0.143 on +Z and -Z.'])
  })

  it('shadows are drawn only if the experiment has them', async () => {
    const box: SceneNode = { type: 'box', id: 'thing', size: [1, 1, 1], material: 'm' }
    const casting = async (shadows: boolean) => {
      const { lights, meshes } = await exported(experiment([box], {
        materials: { m: lit }, lights: [{ type: 'directional', position: [1, 2, 3], castShadow: true }]
      }, { renderer: { shadows } }))
      return [lights[0]!.castShadow, meshes.thing!.castShadow, meshes.thing!.receiveShadow]
    }
    expect(await casting(false)).toEqual([false, false, false])
    expect(await casting(true)).toEqual([true, true, true])
  })
})

describe('what a v0 maze cannot say', () => {
  const full = experiment([
    { type: 'box', id: 'glass', size: [9, 9, 9], position: [0, 40, 0], material: 'glass' },
    { type: 'cylinder', id: 'can', radius: 2, height: 9, position: [0, 80, 0], material: 'image' }
  ], {
    fall: 'none', gravity: -100,
    environment: { background: '#102030', fog: { type: 'exp2', color: '#ffffff', density: 0.01 } },
    lights: [
      { type: 'point', position: [0, 9, 0], intensity: 100 },
      { type: 'directional', position: [10, 20, 30], target: [10, 0, 0] }
    ],
    materials: {
      glass: { shading: 'standard', opacity: 0.5, side: 'double', emissive: '#112233' },
      image: { shading: 'standard', texture: 'image' }
    },
    textures: { image: { image: CHESS, filter: 'nearest', period: [1, 1] } },
    spawns: {
      start: { position: [10, 2, -5], heading: 90 }, left: { position: [0, 0, 0] }, right: { position: [0, 0, 0] }
    },
    zones: { goal: { position: [0, 1, 0], size: [9, 9, 9] } }
  }, {
    renderer: { shadows: false, anisotropy: 4, antialias: false },
    task: {
      stateMachine: {
        initial: 'run', states: { run: { on: { 'enter:goal': [{ do: [{ reward: { durationMs: 70 } }] }] } } }
      }
    }
  })

  it('gives a note for each thing', async () => {
    const { notes } = await exported(full)
    expect(notesAt(notes, '')).toEqual([
      'warning: The task is left out: in v0.3 a Python experiment runs it.',
      'warning: Zones are left out (goal): in v0.3 the Python experiment compares positions itself.',
      'warning: Spawn points other than start are left out (left and right).',
      'warning: The animal falls off open edges in v0.3, where it cannot be told to stay.',
      "warning: The background #102030 is left out: v0.3's is black.",
      "info: Gravity is -500 cm/s\u00b2 in v0.3's experiment scene, whatever the maze says (here: -100)."
    ])
    expect(notesAt(notes, '/camera/position')).toEqual(["warning: v0.3's experiment scene starts at the origin " +
      'facing -Z, not at (10, 2, -5) with heading 90: its Python experiment has to put the animal there (START, START_HEADING).'])
    expect(notesAt(notes, '/fog')).toEqual(['warning: v0.3 draws fog in its gallery only, not in its experiment scene.'])
    expect(notesAt(notes, '/lights/0').join())
      .toMatch(/^warning: v0\.3's experiment scene gives every point light a range of 50 cm/)
    expect(notesAt(notes, '/renderer')).toEqual(['info: Anisotropic filtering is left out: v0.3 has none.'])
    expect(notesAt(notes, '/renderer/antialias')).toHaveLength(1)
    expect(notesAt(notes, '/objects/0/material')).toEqual([
      'warning: v0.3 draws an object from outside only (here: side double).',
      'warning: v0.3 draws the object opaque.', 'warning: The light the material gives off by itself is left out.'
    ])
    expect(notesAt(notes, '/objects/1/material/map')).toEqual([
      'warning: v0.3 does not decode image colours as sRGB: it draws every shade between black and white too light.',
      'warning: v0.3 smooths every image (here: filter nearest).'
    ])
    expect(notesAt(notes, '/objects/1/material/repeat').join()).toMatch(/flat ends of a cylinder/)
  })

  it('but none for a gravity that is that of v0.3', async () => {
    const floor: SceneNode = { type: 'box', id: 'floor', size: [9, 1, 9], position: [0, -0.5, 0] }
    const said = async (gravity: number) => notesAt((await exported(experiment([floor], { gravity }))).notes, '').filter(note => note.includes('Gravity'))
    expect([await said(-500), (await said(-400)).length]).toEqual([[], 1])
  })

  it('and writes what it can say', async () => {
    const { config, lights } = await exported(full)
    expect(lights[1]!.position.toArray()).toEqual([0, 20, 30]) // the same direction, toward the origin
    expect(config.camera).toEqual({ position: { x: 10, y: 5.7, z: -5 }, fov: 75, near: 0.1, far: 1000 })
    expect(config.fog).toEqual({ enabled: true, type: 'exponential', color: 0xffffff, density: 0.01 })
  })

  it('every note points into the maze it comes with', async () => {
    const { notes, config } = await exported(full)
    expect(notes.length).toBeGreaterThan(15)
    for (const note of notes) for (const at of placesOf(note)) expect(valueAt(config, at), at).not.toBeUndefined()
  })

  it('a sky that lights nothing in the experiment lights everything in v0.3', () => {
    const at = (lighting: boolean) => {
      const environment = { skybox: { image: 'assets/sky.exr', lighting } }
      return notesAt(exportV0(compiled(experiment([], { environment })).ir).notes, '/skybox')
    }
    expect(at(false).join()).toMatch(/^warning: In v0\.3 the sky also lights every object/)
    expect(at(true)).toEqual([])
  })

  it('a sky that is turned stands as its image has it', () => {
    const at = (yaw?: number) => {
      const environment = { skybox: { image: 'assets/sky.exr', lighting: true,
        ...(yaw === undefined ? {} : { yaw }) } }
      return notesAt(exportV0(compiled(experiment([], { environment })).ir).notes, '/skybox')
    }
    expect(at(30))
      .toEqual(['warning: The sky stands as its image has it: v0.3 cannot turn it (here: by 30 degrees).'])
    expect([at(0), at()]).toEqual([[], []])
  })

  it('a world without a title is called by its id, since v0.3 needs a name', () => {
    const headOf = (file: ExperimentFile) => {
      const { name, description, objects, lights } = exportV0(compiled(file).ir).config
      return { name, description, objects, lights }
    }
    const nothing = { objects: [], lights: [] }
    expect(headOf(experiment([]))).toEqual({ name: 'room', description: undefined, ...nothing })
    const meta = { title: 'My room', description: 'Small' }
    expect(headOf(experiment([], {}, { meta }))).toEqual({ name: 'My room', description: 'Small', ...nothing })
  })
})

describe('an experiment with several worlds', () => {
  const room = (size: number): World => ({
    fall: 'gravity', objects: [{ type: 'box', id: 'floor', size: [size, 1, size], position: [0, -0.5, 0] }],
    spawns: { start: { position: [0, 0, 0] } }
  })
  const file: ExperimentFile = {
    ...experiment([]), version: '1.1', meta: { title: 'Two rooms' }, initialWorld: 'small',
    worlds: { hall: room(90), small: room(10), wide: room(50) },
    task: {
      stateMachine: {
        initial: 's', states: {
          s: { on: { 'timer:t': [{ do: [{ switchWorld: 'hall' }, { switchWorld: 'wide' }] }] },
            entry: [{ timer: { start: 't', duration: 1 } }] }
        }
      },
      end: { maxDuration: 5 }
    }
  }
  const widthOf = ({ config }: ReturnType<typeof exportV0>) =>
    (config.objects[0]!.geometry as { width: number }).width

  it('gives one maze for each, by default the one it starts in, and says which are left out', () => {
    const { ir } = compiled(file)
    const each = Object.keys(ir.worlds).map(world => exportV0(ir, { world }))
    expect([exportV0(ir), ...each].map(widthOf)).toEqual([10, 90, 10, 50])
    expect(notesAt(exportV0(ir).notes, '')[0])
      .toBe('warning: Only the world small is written, since a v0 maze is one world. '
        + 'Left out: hall and wide, each of which can be written as a maze of its own.')
    expect(notesAt(exportV0(ir, { world: 'hall' }).notes, '')[0])
      .toMatch(/^warning: Only the world hall .* Left out: small and wide,/)
    // The gallery of v0.3 tells mazes apart by their names
    expect(Object.keys(ir.worlds).map(world => exportV0(ir, { world }).config.name))
      .toEqual(['Two rooms, hall', 'Two rooms, small', 'Two rooms, wide'])
  })

  it('is written from the world that the compiled form is seen from', () => {
    const { ir } = compiled(file)
    expect(widthOf(exportV0(sceneOf(ir, 'wide')))).toBe(50)
    expect(() => exportV0(ir, { world: 'cellar' })).toThrow('the experiment has no world "cellar"')
  })

  it('has nothing to say about worlds if there is only one', () => {
    const { notes } = exportV0(compiled(experiment([])).ir)
    expect(notes.filter(note => /world .* is written/.test(note.message))).toEqual([])
  })
})

describe('the texts for people', () => {
  // The files are read by the render host's program as well, whose scan for names of the page
  // (test/frontend/render/domScan.test.ts) passes over texts and comments
  it.each(['exportV0.ts', 'migrate.ts'])('of %s name nothing of a browser page', (name) => {
    expect(readText(`src/compat/v0/${name}`)).not.toMatch(/\b(?:Image|window|document)\b/)
  })
})
