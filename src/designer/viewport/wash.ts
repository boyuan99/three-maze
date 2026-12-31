// The walkable map (src/designer/analysis/walkable.ts) as a flat wash over the floors the animal gets to,
// with a thin line around it. The map is a raster; it is handed to the shader as a picture of yes and no
// for every height at which there are reachable cells, and the line runs where the picture passes from
// one to the other, so that the border is a line at any zoom and not a row of steps.
//
// Where a floor ends with nothing beside it the border is marked: with the teeth of a cliff on a map if
// the animal falls there, as a firm line if it stops.
import * as THREE from 'three'
import type { WalkableMap } from '../analysis/index.ts'
import { CELL_STATES } from '../analysis/index.ts'
import { createLines } from './lines.ts'
import type { PlateUniforms } from './lines.ts'
import type { Palette } from './theme.ts'

const EDGE = CELL_STATES.indexOf('edge'), REACHABLE = CELL_STATES.indexOf('reachable')
/** Heights closer than this are one floor, cm. */
const LEVEL = 0.05
/** More heights than this (a ball, a long stair) are put together. */
const MOST = 24

const VERTEX = /* glsl */`
varying vec2 vMap;
void main () { vMap = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

const FRAGMENT = /* glsl */`
uniform sampler2D uMask; uniform vec4 uFill, uLine; uniform float uFilled, uRatio;
varying vec2 vMap;
void main () {
  float m = texture2D(uMask, vMap).r;
  float w = max(fwidth(m), 1e-4);
  float inside = clamp((m - 0.5) / w + 0.5, 0.0, 1.0);
  float line = clamp(0.5 + 0.55 * uRatio - abs(m - 0.5) / w, 0.0, 1.0) * uLine.a;
  float fill = inside * uFill.a * uFilled;
  float a = line + fill * (1.0 - line);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uFill.rgb, uLine.rgb, line / a), a);
}`

export interface Wash {
  readonly root: THREE.Group
  /** Draws a map (null: none). `fill`: not its border alone; `falls`: the animal falls at open edges. */
  show(map: WalkableMap | null, options: { fill: boolean, falls: boolean }): void
  /** The camera moved; `pixel`: cm per CSS pixel. The teeth keep their distance on the plate. */
  turn(pixel: number): void
  setPalette(palette: Palette): void
  dispose(): void
}

export function createWash(plate: PlateUniforms): Wash {
  const root = new THREE.Group(), floors = new THREE.Group()
  const marks = createLines(plate, { styles: 3, renderOrder: 9, lift: 3 })
  root.add(floors, marks.mesh)
  let falling = true
  /** cm between two teeth, a power of two. */
  let pitch = 1
  const shared = {
    uFill: { value: new THREE.Vector4() }, uLine: { value: new THREE.Vector4() }, uFilled: { value: 1 },
    uRatio: plate.uRatio,
  }
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0.5)
  let shown: WalkableMap | null = null

  function clear(): void {
    for (const mesh of floors.children as Array<THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>>) {
      (mesh.material.uniforms.uMask!.value as THREE.Texture).dispose()
      mesh.material.dispose()
    }
    floors.clear()
  }

  function markEdges(): void {
    marks.begin()
    for (const { from: [ax, az], to: [bx, bz], out: [ox, oz], height } of shown?.edges ?? []) {
      const style = falling ? 1 : 2, length = Math.hypot(bx - ax, bz - az)
      marks.add([ax, height, az], [bx, height, bz], style)
      if (!falling || length < 1e-6) continue
      const teeth = Math.max(1, Math.round(length / pitch)), long = 0.62 * pitch
      for (let i = 0; i < teeth; i++) {
        const t = (i + 0.5) / teeth, x = ax + (bx - ax) * t, z = az + (bz - az) * t
        marks.add([x, height, z], [x + ox * long, height, z + oz * long], 0)
      }
    }
    marks.end()
  }

  function build(map: WalkableMap): void {
    const { states, feet, columns, rows, cell, x0, z0 } = map
    const heights: number[] = []
    const levelOf = (h: number) => heights.findIndex(at => Math.abs(at - h) < LEVEL)
    for (let c = 0; c < states.length; c++) {
      if (states[c] !== EDGE && states[c] !== REACHABLE) continue
      if (levelOf(feet[c]!) < 0 && heights.length < MOST) heights.push(feet[c]!)
    }
    // A border of one empty cell, so that the picture ends before the plane does
    const [w, h] = [columns + 2, rows + 2]
    const masks = heights.map(() => new Uint8Array(w * h))
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const c = j * columns + i
        if (states[c] !== EDGE && states[c] !== REACHABLE) continue
        let level = levelOf(feet[c]!)
        if (level < 0) {
          level = heights.reduce(
            (best, at, k) => (Math.abs(at - feet[c]!) < Math.abs(heights[best]! - feet[c]!) ? k : best), 0,
          )
        }
        masks[level]![(j + 1) * w + i + 1] = 255
      }
    }
    heights.forEach((height, k) => {
      const mask = new THREE.DataTexture(masks[k]!, w, h, THREE.RedFormat, THREE.UnsignedByteType)
      mask.minFilter = THREE.LinearFilter
      mask.magFilter = THREE.LinearFilter
      mask.unpackAlignment = 1
      mask.needsUpdate = true
      const material = new THREE.ShaderMaterial({
        vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { ...shared, uMask: { value: mask } },
        transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true,
        polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      })
      const mesh = new THREE.Mesh(geometry, material)
      // Texture rows run with v; the plane's uv has v = 1 at -z
      mesh.position.set(x0 - cell, height, z0 - cell + h * cell)
      mesh.scale.set(w * cell, 1, -h * cell)
      mesh.renderOrder = 3
      floors.add(mesh)
    })
  }

  return {
    root,
    show(map, { fill, falls }) {
      shared.uFilled.value = fill ? 1 : 0
      const isOther = map !== shown
      shown = map
      if (isOther || falls !== falling) {
        falling = falls
        markEdges()
      }
      if (!isOther) return
      clear()
      if (map) build(map)
    },
    turn(pixel) {
      const wanted = 2 ** Math.ceil(Math.log2(9 * pixel))
      if (wanted === pitch) return
      pitch = wanted
      if (shown) markEdges()
    },
    setPalette({ walkable, yellow, blue }) {
      marks.setPens([{ ink: yellow, width: 1.25 }, { ink: yellow, width: 1.75 }, { ink: blue, width: 1.75 }])
      shared.uFill.value.set(...walkable)
      shared.uLine.value.set(blue[0], blue[1], blue[2], 0.55)
    },
    dispose() {
      clear()
      geometry.dispose()
      marks.dispose()
    },
  }
}
