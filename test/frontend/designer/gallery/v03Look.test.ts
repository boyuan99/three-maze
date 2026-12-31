// What the designs of the family 'From v0.3' (tools/gallery/designs/_v03.ts) do to look as the experiments of v0.3: an
// image whose values, decoded as sRGB, give the light that v0.3 made of them, and the sides of an open floor with the
// image as v0.3 laid it on them. Whether the pictures are the same is drawn and compared by test/render/sameLook.mjs.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildV0Scene, migrateV0 } from '../../../../src/compat/v0/index.ts'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { encodePng } from '../../../../src/designer/generators/index.ts'
import { buildScene } from '../../../../src/render/index.ts'
import { loadDesign, RAPIER_VERSION } from '../../../../tools/gallery/check.ts'
import { readGreyJpeg } from '../../../../tools/gallery/jpeg.ts'
import { readPng } from '../../../../tools/gallery/light.ts'
import { REPO_ROOT } from '../../repositoryFiles.ts'

const inMazes = (file: string) => path.join(REPO_ROOT, 'public', 'mazes', file)
const PATTERN = readFileSync(inMazes('Hallway01/assets/Chess_Pattern.jpg'))
const DESIGNS = [['hallway01', 'Hallway01'], ['hallway02', 'Hallway02'], ['hallway04', 'Hallway04'], ['l-corridor', 'LCorridor']] as const

describe('the reader of grey JPEG files', () => {
  it('reads the pattern of the mazes as the browser does, value by value', () => {
    const { width, height, values } = readGreyJpeg(PATTERN)
    expect([width, height]).toEqual([1920, 1280])
    // Of the red that Electron 44.7 decodes with createImageBitmap, read back from a texture of the graphics card
    expect(createHash('sha256').update(values).digest('hex')).toBe('74c58d53f17ad2f0a33783a93ca7b77feb21f3f79384478da088f619cb82330c')
  })

  it('refuses what it cannot read', () => {
    const png = encodePng({ width: 1, height: 1, palette: [[0, 0, 0]], pixels: new Uint8Array(1) })
    expect(() => readGreyJpeg(png)).toThrow(/it is none/)
    const progressive = Uint8Array.from(PATTERN), frame = PATTERN.indexOf(Buffer.from([0xff, 0xc0]))
    progressive[frame + 1] = 0xc2
    expect(() => readGreyJpeg(progressive)).toThrow(/not a baseline file/)
  })
})

it.each(DESIGNS)('%s gives as much light as v0.3 made of the values of its image', async (id, maze) => {
  const { file, images } = (await loadDesign(id)).build(), [texture] = Object.values(Object.values(file.worlds)[0]!.textures!)
  expect(file.renderer).toMatchObject({ anisotropy: 1 })
  if (maze === 'LCorridor') { // of pure black and white, which is the same in both
    expect(images).toEqual({ [texture!.image]: new Uint8Array(readFileSync(inMazes('LCorridor/assets/checks.png'))) })
    return
  }
  const { width, height, values } = readGreyJpeg(PATTERN), picture = readPng(images[texture!.image]!)
  expect([picture.width, picture.height]).toEqual([width, height])
  let most = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = values[(height - 1 - y) * width + x]! / 255 // a picture begins at its lower left corner
      for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(picture.light[3 * (y * width + x) + c]! - light))
    }
  }
  // Half a step of 8 bits, which are farthest apart in light where it is white
  expect(most).toBeLessThan(0.0046)
})

describe('the world of a design', () => {
  it.each(DESIGNS)('%s has every object of its maze, unchanged', async (id, maze) => {
    const migrated = Object.values(migrateV0(JSON.parse(readFileSync(inMazes(`${maze}/${maze}.json`), 'utf8')), { units: 'cm' }).file!.worlds)[0]!
    const { lights, environment, objects } = Object.values((await loadDesign(id)).build().file.worlds)[0]!
    expect({ lights, environment }).toEqual({ lights: migrated.lights, environment: migrated.environment })
    const added = objects!.slice(migrated.objects!.length)
    expect(objects!.slice(0, migrated.objects!.length)).toEqual(migrated.objects)
    expect(added.map(object => [object.type, object.id])).toEqual(maze === 'Hallway02' ? [['plane', 'mainFloorLeftSide'], ['plane', 'mainFloorRightSide']] : [])
  })

  it('has the image on the sides of the open floor where v0.3 had it', async () => {
    const image = async () => new THREE.Texture()
    const config = JSON.parse(readFileSync(inMazes('Hallway02/Hallway02.json'), 'utf8'))
    const old = await buildV0Scene(config, { aspect: 1, loaders: { texture: image, skybox: image } })
    const { ir } = compileExperiment((await loadDesign('hallway02')).build().file, { rapierVersion: RAPIER_VERSION })
    const { meshes } = buildScene(ir!, new Map(), null), up = new THREE.Vector3(), at = new THREE.Vector3()

    /** Of the face that looks along x: height and z of its corners, and the place in the image, counted in images */
    const cornersOf = (mesh: THREE.Mesh, right: number, { x, y } = new THREE.Vector2(1, 1)) => {
      mesh.updateMatrixWorld()
      const { position, normal, uv } = mesh.geometry.attributes as Record<string, THREE.BufferAttribute>
      return Array.from({ length: uv!.count }, (_, i) => i)
        .filter(i => up.fromBufferAttribute(normal!, i).transformDirection(mesh.matrixWorld).x * right > 0.99)
        .map(i => (at.fromBufferAttribute(position!, i).applyMatrix4(mesh.matrixWorld), [at.y, at.z, uv!.getX(i) * x, uv!.getY(i) * y]))
        .sort(([a, b], [c, d]) => Math.round(a! - c!) || b! - d!)
    }
    const floor = old.meshes.find(({ name }) => name === 'mainFloor')!.mesh, { map } = floor.material as THREE.MeshStandardMaterial
    for (const [side, right] of [['mainFloorLeftSide', -1], ['mainFloorRightSide', 1]] as const) {
      const was = cornersOf(floor, right, map!.repeat), is = cornersOf(meshes.get(side)!, right)
      expect(is).toHaveLength(4)
      is.forEach((corner, i) => corner.forEach((value, k) => expect(value).toBeCloseTo(was[i]![k]!, 5)))
    }
  })
})
