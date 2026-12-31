// The colour that a transition between two worlds lays over the picture (./worldChanges.ts): one triangle
// over the whole canvas, drawn after the scene. The canvas holds sRGB display values, and the GPU mixes
// what is drawn into it as they are, so the colour goes in as the display value that the experiment file
// has, past three's colour management: half of it over a pixel is the mean of the two display values, as
// the scene designer and every picture editor show it.
//
// It is a scene of its own, so it needs one shader program, whatever the lights and the fog of the worlds
// are, and nothing of theirs is touched. The host warms it up with them.
import * as THREE from 'three'

export interface Cover {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  /** Lays '#rrggbb' over what the renderer has just drawn; share: how much of it, 0 to 1 */
  draw(renderer: THREE.WebGLRenderer, color: string, share: number): void
  dispose(): void
}

export function createCover(): Cover {
  const uniforms = { color: { value: new THREE.Color() }, share: { value: 0 } }
  const material = new THREE.ShaderMaterial({
    name: 'WorldTransition',
    uniforms,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform vec3 color; uniform float share; void main() { gl_FragColor = vec4(color, share); }',
    transparent: true,
    depthTest: false,
    depthWrite: false
  })
  // Twice as wide and high as the canvas, which its square corner fills
  const corners = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0])
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(corners, 3))
  const triangle = new THREE.Mesh(geometry, material)
  triangle.frustumCulled = false
  const scene = new THREE.Scene().add(triangle)
  scene.name = 'transition colour' // no name that a world can have
  const camera = new THREE.Camera()

  return {
    scene,
    camera,
    draw(renderer, color, share) {
      // As the file has it: called linear, so that three converts nothing
      uniforms.color.value.setHex(parseInt(color.slice(1), 16), THREE.LinearSRGBColorSpace)
      uniforms.share.value = share
      const { autoClear, info } = renderer, { autoReset } = info
      renderer.autoClear = false
      info.autoReset = false // the draw calls of the scene stay counted (RenderHostInfo.calls)
      renderer.render(scene, camera)
      info.autoReset = autoReset
      renderer.autoClear = autoClear
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}
