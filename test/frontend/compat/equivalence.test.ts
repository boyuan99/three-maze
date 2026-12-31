// The six shipped mazes as experiment files (plan item TS-10): the committed files next to them are what
// the migrator writes now, they look like what v0.3 drew and collide like what v0.3 collided, and
// written back as v0 mazes they give v0.3's loader the scene it had. What changes on purpose is
// named in each test (docs/v0-migration.md, "What changes").
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildV0Scene, exportV0, v0Physics } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { formatExperiment, readExperiment } from '../../../src/experiment/index.ts'
import { buildScene } from '../../../src/render/sceneContent.ts'
import {
  fetchFromPublic, nodeLoaders, readMaze, recordPort, REPO_ROOT, textureLabel, viaJson
} from '../v0Reference/harness.ts'
import type { LoaderRecord } from '../v0Reference/harness.ts'
import {
  compareMembership, compiled, experimentPath, mazes, migrated, RAPIER_VERSION, readText, worldOf
} from './helpers.ts'
import type { Placed } from './helpers.ts'

beforeAll(() => { vi.stubGlobal('fetch', fetchFromPublic) })

afterAll(() => {
  vi.unstubAllGlobals()
})

const POINTS = 120_000

it('covers the six shipped mazes', () => {
  expect(mazes.map(maze => maze.name))
    .toEqual(['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog'])
})

/** Width and height of a box's three pairs of faces, as three.js's BoxGeometry lays an image on them. */
const facesOf = ([x, y, z]: readonly number[]) => [[z!, y!], [x!, z!], [x!, y!]] as const

/** The axis of a box's largest pair of faces. */
function largestFaces(size: readonly number[]): number {
  const areas = facesOf(size).map(([across, up]) => across * up)
  return areas.indexOf(Math.max(...areas))
}

/** The corners of a mesh in the world: where they are, which way they face, where they lie on the image. */
function cornersOf(mesh: THREE.Mesh, times = { x: 1, y: 1 }) {
  mesh.updateWorldMatrix(true, false)
  const turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)
  const [p, n, uv] = ['position', 'normal', 'uv'].map(name => mesh.geometry.getAttribute(name)!)
  return Array.from({ length: p!.count }, (_, i) => ({
    at: new THREE.Vector3().fromBufferAttribute(p!, i).applyMatrix4(mesh.matrixWorld).toArray(),
    normal: new THREE.Vector3().fromBufferAttribute(n!, i).applyMatrix3(turn).normalize().toArray(),
    image: [uv!.getX(i) * times.x, uv!.getY(i) * times.y]
  }))
}

describe.each(mazes)('$name', maze => {
  const config = readMaze(maze)
  const file = migrated(config)
  const { ir, manifest } = compiled(file)
  const v03 = () => buildV0Scene(structuredClone(config), { aspect: 1, loaders: nodeLoaders })

  it('the committed file is valid and is what the migrator writes now, and its images are there', () => {
    const text = readText(experimentPath(maze))
    expect(text).toBe(formatExperiment(file))
    const read = readExperiment(text)
    expect(read.file).toEqual(file)
    expect(read.diagnostics.filter(d => d.severity === 'error')).toEqual([])
    const { textures = {}, environment } = worldOf(file)
    const images = [...Object.values(textures).map(({ image }) => image), environment?.skybox?.image ?? []].flat()
    const folder = path.join(REPO_ROOT, path.dirname(experimentPath(maze)))
    for (const image of images) expect(existsSync(path.join(folder, image)), image).toBe(true)
  })

  it('the compiled experiment has the shapes, looks and lights that v0.3 drew', async () => {
    const { scene, meshes, lights } = await v03()
    const { primitives, materials, textures, environment } = ir.world
    expect(primitives.map(({ id }) => id)).toEqual(meshes.map(({ name }) => name))
    for (const [i, { mesh }] of meshes.entries()) {
      const { shape, position, rotation, material: materialId } = primitives[i]!
      const drawn = (mesh.geometry as THREE.BoxGeometry).parameters as unknown as Record<string, number>
      expect(shape).toEqual(mesh.geometry.type === 'SphereGeometry' ? { kind: 'sphere', radius: drawn.radius }
        : { kind: 'box', size: [drawn.width, drawn.height, drawn.depth] })
      expect(position).toEqual(mesh.position.toArray())
      expect(rotation).toEqual(mesh.quaternion.toArray())

      const { color, roughness, metalness, map } = mesh.material as THREE.MeshStandardMaterial
      const material = materials[materialId!]!
      expect(material).toMatchObject({
        shading: 'standard', color: `#${color.getHexString()}`, roughness, metalness, opacity: 1, side: 'front',
        emissive: '#000000'
      })
      const texture = material.texture === null ? null : textures[material.texture]!
      expect(texture && `/${maze.basePath}${texture.image}`).toBe(map && textureLabel(map))
      if (!texture || shape.kind !== 'box') continue
      // Images across and up the largest faces, from the world length of one
      const [across, up] = facesOf(shape.size)[largestFaces(shape.size)]!
      expect([across / texture.period![0], up / texture.period![1]]).toEqual(map!.repeat.toArray())
    }

    // Shadows are not compared: they are off now
    expect(ir.world.lights.map(light => ({ ...light, castShadow: undefined }))).toEqual(lights.map(light => ({
      type: light.type.replace('Light', '').toLowerCase(), color: `#${light.color.getHexString()}`,
      intensity: light.intensity, castShadow: undefined,
      ...(light instanceof THREE.AmbientLight ? {} : { position: light.position.toArray() }),
      ...(light instanceof THREE.DirectionalLight ? { target: light.target.position.toArray() } : {}),
      ...(light instanceof THREE.PointLight ? { distance: light.distance, decay: light.decay } : {})
    })))

    const sky = scene.background as THREE.Texture | null
    expect(environment.skybox).toEqual(sky && {
      image: textureLabel(sky)!.slice(maze.basePath.length + 1), yaw: 0, lighting: scene.environment === sky
    })
    expect(environment.background).toBe('#000000')
    // v0.3 did not draw Hallway_fog's fog in this scene; the experiment does, and a warning says so
    expect(scene.fog).toBeNull()
    expect(environment.fog).toEqual(maze.name !== 'Hallway_fog' ? null
      : { type: 'linear', color: '#ffffff', near: 5, far: 60 })
  })

  it("the new renderer's meshes are v0.3's, and the image lies on the largest faces as before", async () => {
    const { meshes } = await v03()
    const textures = new Map(Object.keys(ir.world.textures).map(id => [id, new THREE.Texture()]))
    const now = buildScene(ir, textures, null)
    expect(now.meshes.size).toBe(meshes.length)
    for (const { mesh: old, name } of meshes) {
      const mesh = now.meshes.get(name!)!
      const before = old.material as THREE.MeshStandardMaterial
      const material = mesh.material as THREE.MeshStandardMaterial
      expect(material).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect([material.color.getHex(), material.roughness, material.metalness, material.map !== null])
        .toEqual([before.color.getHex(), before.roughness, before.metalness, before.map !== null])
      if (old.geometry.type === 'SphereGeometry') continue // the same ball, cut into other triangles
      const corners = cornersOf(mesh), oldCorners = cornersOf(old, before.map?.repeat)
      expect(corners.map(({ at, normal }) => ({ at, normal })))
        .toEqual(oldCorners.map(({ at, normal }) => ({ at, normal })))
      if (!before.map) continue
      const { width, height, depth } = (old.geometry as THREE.BoxGeometry).parameters
      const axis = largestFaces([width, height, depth])
      const largest = corners.flatMap(({ normal, image }, i) =>
        normal[axis] ? [[image, oldCorners[i]!.image] as const] : [])
      expect(largest).toHaveLength(8)
      for (const [image, was] of largest) image.forEach((v, i) => expect(v).toBeCloseTo(was[i]!, 6))
    }
  })

  it(`collides with the same space as v0.3, at ${POINTS.toLocaleString('en-US')} random points`, () => {
    const v0 = v0Manifest(config, { rapierVersion: RAPIER_VERSION }).manifest
    // The colliders v0.3 itself made: not split or merged, and none turned
    const made = v0Physics(config).solids.map(({ shape, position, colliderRotation }): Placed =>
      ({ shape, translation: position, rotation: colliderRotation }))
    // The first of them 2 mm further along x, which the comparison must see
    const moved = made.map((solid, i): Placed => {
      const [x, y, z] = solid.translation
      return i ? solid : { ...solid, translation: [x + 0.2, y, z] }
    })
    const { compared, inside, different: [toManifest, toMade, toMoved] } =
      compareMembership(manifest.colliders, [v0.colliders, made, moved], POINTS, 1)
    expect([toManifest, toMade]).toEqual([[], []])
    expect(toMoved!.length).toBeGreaterThan(0)
    expect(compared).toBeGreaterThan(100_000)
    expect(inside).toBeGreaterThan(1000)
    expect(manifest.motion).toEqual(v0.motion)
    expect(manifest.zones).toEqual([])
  })

  it('written back as a v0 maze, v0.3 builds the same scene of it', async () => {
    const { config: exported } = exportV0(ir)
    expect([exported.name, exported.description]).toEqual([config.name, config.description])
    const back = { ...exported, _basePath: maze.basePath } as V0SceneConfig
    expect(comparable(await recordPort(back, maze.name))).toEqual(comparable(await recordPort(config, maze.name)))
    // Migrated again it is the same world, but for the shadows that no light casts any more
    const again = worldOf(migrated(exported)), first = worldOf(file)
    const withoutLights = (world: typeof again) => ({ ...world, lights: undefined })
    expect(withoutLights(again)).toEqual(withoutLights(first))
  })
})

/**
 * What v0.3 made of a maze, without what the experiment file leaves out on purpose: shadows (owner
 * decision D7 a), friction and restitution (the agent is not moved by forces) and moving bodies (plan
 * decision D11 v). The player, whose body is the last, moves as ever.
 */
function comparable(record: LoaderRecord) {
  const { scene, renderer, physics } = viaJson(record)
  return {
    renderer,
    scene: {
      ...scene, children: scene.children.map(node => ({ ...node, castShadow: undefined, receiveShadow: undefined }))
    },
    physics: {
      gravity: physics.gravity,
      bodies: physics.bodies.map((body, i) => ({ ...body, type: i < physics.bodies.length - 1 ? 'Fixed' : body.type })),
      colliders: physics.colliders.map(collider => ({ ...collider, friction: undefined, restitution: undefined }))
    }
  }
}
