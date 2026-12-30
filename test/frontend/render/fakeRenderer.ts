// A WebGLRenderer stand-in for the render host's tests: Node has no WebGL. It keeps the state the
// host sets (with three's semantics for size, pixel ratio, viewport, scissor and clear colour) and
// records what the host asks of it, in order. What a GPU would draw is not modelled; test/render/
// (Electron) is. The GPU's resources are counted as three counts them (renderer.info): one program
// per material, compiled by compileAsync for every mesh of the scene (hidden ones too) or on first
// draw, and one texture per image source and way of sampling it, uploaded by initTexture or on first
// draw of a material using it; both go when the last material or texture using them is disposed of. And
// the programs of the skies, which three chooses by what else is in the scene, but not in every frame.
import * as THREE from 'three'

export type FakeCall =
  | ['construct', Record<string, unknown>]
  | ['setPixelRatio', number]
  | ['setSize', number, number, boolean | undefined]
  | ['setClearColor', number, number]
  | ['clear', boolean, boolean, boolean]
  | ['render', THREE.Object3D, THREE.Camera]
  | ['initTexture', THREE.Texture]
  | ['compileAsync', THREE.Object3D, THREE.Camera]
  | ['setViewport', number, number, number, number]
  | ['setScissor', number, number, number, number]
  | ['setScissorTest', boolean]
  | ['dispose']

export interface FakeRendererOptions {
  /** What capabilities.getMaxAnisotropy() reports */
  maxAnisotropy?: number
  /** What the context reports from getContextAttributes() */
  contextAttributes?: Record<string, unknown>
  /** compileAsync settles when this does: a GPU that is still compiling (default: done at once) */
  compiling?: Promise<unknown>
}

/** A renderer class for RenderHostOptions.WebGLRenderer; its instances are listed in `instances` */
export function fakeRendererClass(options: FakeRendererOptions = {}) {
  const instances: FakeRenderer[] = []
  class Bound extends FakeRenderer {
    constructor(parameters: THREE.WebGLRendererParameters) {
      super(parameters, options)
      instances.push(this)
    }
  }
  return { FakeWebGLRenderer: Bound as unknown as new (parameters: THREE.WebGLRendererParameters) => THREE.WebGLRenderer, instances }
}

export class FakeRenderer {
  readonly calls: FakeCall[] = []
  readonly parameters: Record<string, unknown>
  readonly canvas: { width: number, height: number }
  /** Properties written by the host, in order: [name, value] */
  readonly writes: Array<[string, unknown]> = []
  readonly shadowMap: { enabled: boolean, type: THREE.ShadowMapType }
  readonly capabilities: { getMaxAnisotropy(): number }
  readonly info = { programs: [] as unknown[], memory: { textures: 0, geometries: 0 }, render: { calls: 0, triangles: 0 } }
  private width: number
  private height: number
  private pixelRatio = 1
  private clearColor = new THREE.Color(0x000000)
  private clearAlpha = 1
  private toneMappingValue: THREE.ToneMapping = THREE.NoToneMapping
  private exposureValue = 1
  private outputColorSpaceValue: string = THREE.SRGBColorSpace
  private readonly contextAttributes: Record<string, unknown>
  /** What the next compileAsync waits for (FakeRendererOptions.compiling) */
  compiling: Promise<unknown>
  private readonly programs = new Set<THREE.Material>()
  /** The sky of the last scene that had one, and the programs that skies have been drawn with */
  private sky: THREE.Texture | null = null
  private readonly skyPrograms = new Set<string>()
  /** Which GPU texture each texture uses: its image source and how it is sampled */
  private readonly uploaded = new Map<THREE.Texture, string>()
  private readonly viewport = new THREE.Vector4()
  private readonly scissor = new THREE.Vector4()
  private scissorTest = false
  /** Called at each render with the scene and camera, before it is recorded */
  onRender: ((scene: THREE.Object3D, camera: THREE.Camera) => void) | null = null

  constructor(parameters: THREE.WebGLRendererParameters, options: FakeRendererOptions) {
    this.parameters = { ...parameters }
    this.calls.push(['construct', this.parameters])
    this.canvas = (parameters.canvas as unknown as { width: number, height: number }) ?? { width: 300, height: 150 }
    this.width = this.canvas.width
    this.height = this.canvas.height
    const writes = this.writes
    const shadowMap = { enabled: false, type: THREE.PCFShadowMap as THREE.ShadowMapType }
    this.shadowMap = new Proxy(shadowMap, {
      set(target, key, value) {
        writes.push([`shadowMap.${String(key)}`, value])
        return Reflect.set(target, key, value)
      }
    })
    this.compiling = options.compiling ?? Promise.resolve()
    this.viewport.set(0, 0, this.width, this.height)
    this.scissor.set(0, 0, this.width, this.height)
    const maxAnisotropy = options.maxAnisotropy ?? 16
    this.capabilities = { getMaxAnisotropy: () => maxAnisotropy }
    this.contextAttributes = {
      alpha: parameters.alpha, antialias: parameters.antialias, depth: parameters.depth, stencil: parameters.stencil,
      premultipliedAlpha: parameters.premultipliedAlpha, preserveDrawingBuffer: parameters.preserveDrawingBuffer,
      failIfMajorPerformanceCaveat: parameters.failIfMajorPerformanceCaveat, powerPreference: parameters.powerPreference,
      desynchronized: false, ...options.contextAttributes
    }
  }

  get toneMapping() { return this.toneMappingValue }
  set toneMapping(value: THREE.ToneMapping) { this.writes.push(['toneMapping', value]); this.toneMappingValue = value }
  get toneMappingExposure() { return this.exposureValue }
  set toneMappingExposure(value: number) { this.writes.push(['toneMappingExposure', value]); this.exposureValue = value }
  get outputColorSpace() { return this.outputColorSpaceValue }
  set outputColorSpace(value: string) { this.writes.push(['outputColorSpace', value]); this.outputColorSpaceValue = value }

  setPixelRatio(value: number) {
    this.calls.push(['setPixelRatio', value])
    this.pixelRatio = value
    this.resizeCanvas()
  }

  getPixelRatio() { return this.pixelRatio }

  setSize(width: number, height: number, updateStyle?: boolean) {
    this.calls.push(['setSize', width, height, updateStyle])
    this.width = width
    this.height = height
    this.resizeCanvas()
    this.viewport.set(0, 0, width, height) // as three's setSize does
  }

  getViewport(target: THREE.Vector4) { return target.copy(this.viewport) }
  getScissor(target: THREE.Vector4) { return target.copy(this.scissor) }
  getScissorTest() { return this.scissorTest }

  setViewport(x: number | THREE.Vector4, y?: number, width?: number, height?: number) {
    if (typeof x === 'number') this.viewport.set(x, y!, width!, height!)
    else this.viewport.copy(x)
    this.calls.push(['setViewport', this.viewport.x, this.viewport.y, this.viewport.z, this.viewport.w])
  }

  setScissor(x: number | THREE.Vector4, y?: number, width?: number, height?: number) {
    if (typeof x === 'number') this.scissor.set(x, y!, width!, height!)
    else this.scissor.copy(x)
    this.calls.push(['setScissor', this.scissor.x, this.scissor.y, this.scissor.z, this.scissor.w])
  }

  setScissorTest(on: boolean) {
    this.scissorTest = on
    this.calls.push(['setScissorTest', on])
  }

  initTexture(texture: THREE.Texture) {
    this.calls.push(['initTexture', texture])
    this.upload(texture)
  }

  compileAsync(scene: THREE.Object3D, camera: THREE.Camera): Promise<THREE.Object3D> {
    this.calls.push(['compileAsync', scene, camera])
    // Like three's compile(): every material of the scene, hidden meshes included
    scene.traverse(object => this.prepare(object))
    return this.compiling.then(() => scene)
  }

  getDrawingBufferSize(target: THREE.Vector2) {
    return target.set(this.width * this.pixelRatio, this.height * this.pixelRatio).floor()
  }

  setClearColor(color: THREE.ColorRepresentation, alpha = 1) {
    this.clearColor.set(color)
    this.clearAlpha = alpha
    this.calls.push(['setClearColor', this.clearColor.getHex(), alpha])
  }

  getClearColor(target: THREE.Color) { return target.copy(this.clearColor) }
  getClearAlpha() { return this.clearAlpha }

  clear(color = true, depth = true, stencil = true) {
    this.calls.push(['clear', color, depth, stencil])
  }

  render(scene: THREE.Object3D, camera: THREE.Camera) {
    // Like three: world matrices are brought up to date before drawing
    scene.updateMatrixWorld()
    if (camera.parent === null) camera.updateMatrixWorld()
    this.onRender?.(scene, camera)
    // What is drawn for the first time is compiled and uploaded now (frustum culling not modelled)
    this.prepareSky(scene as THREE.Scene)
    scene.traverseVisible(object => this.prepare(object))
    this.calls.push(['render', scene, camera])
    this.info.render.calls = 1
  }

  // What three.js asks of a renderer while it draws into the six sides of a cube (CubeCamera.update)
  readonly xr = { enabled: false }
  readonly coordinateSystem = THREE.WebGLCoordinateSystem
  getRenderTarget() { return null }
  getActiveCubeFace() { return 0 }
  getActiveMipmapLevel() { return 0 }
  setRenderTarget() {}

  /** What the context's isContextLost() reports (WEBGL_lose_context in a browser) */
  contextLost = false

  getContext() {
    return { getContextAttributes: () => ({ ...this.contextAttributes }), isContextLost: () => this.contextLost }
  }

  dispose() {
    this.calls.push(['dispose'])
    this.skyPrograms.clear()
    this.count()
  }

  forceContextLoss() {
    this.contextLost = true
  }

  /** The calls of one kind */
  callsOf<K extends FakeCall[0]>(kind: K) {
    return this.calls.filter((call): call is Extract<FakeCall, [K, ...unknown[]]> => call[0] === kind)
  }

  /**
   * three has one material for all skies. Its program goes by the lights and the fog of the scene, although it
   * uses neither, and is looked for only when the sky is another one than in the frame before (WebGLBackground.js)
   */
  private prepareSky(scene: THREE.Scene) {
    const { background, fog } = scene
    if (!(background as THREE.Texture | null)?.isTexture || background === this.sky) return
    this.sky = background as THREE.Texture
    const lights: string[] = []
    scene.traverseVisible(({ type, castShadow }) => {
      if (/Light$/.test(type) && type !== 'AmbientLight') lights.push(`${type} ${castShadow}`)
    })
    this.skyPrograms.add([...lights.sort(), fog && fog.constructor.name].join())
    this.count()
  }

  /** A mesh's material program and its textures, as three prepares them before drawing */
  private prepare(object: THREE.Object3D) {
    const material = (object as THREE.Mesh).material
    if (!material) return
    for (const m of Array.isArray(material) ? material : [material]) {
      if (!this.programs.has(m)) {
        m.addEventListener('dispose', () => { this.programs.delete(m); this.count() })
        this.programs.add(m)
        this.count()
      }
      for (const value of Object.values(m)) if ((value as THREE.Texture | null)?.isTexture) this.upload(value as THREE.Texture)
    }
  }

  /** As three's initTexture does (WebGLTextures.js, getTextureCacheKey): repeat and offset play no part */
  private upload(t: THREE.Texture) {
    const key = [t.source.id, t.wrapS, t.wrapT, t.magFilter, t.minFilter, t.anisotropy, t.internalFormat, t.format, t.type,
      t.generateMipmaps, t.premultiplyAlpha, t.flipY, t.unpackAlignment, t.colorSpace].join()
    if (this.uploaded.get(t) === key) return
    if (!this.uploaded.has(t)) t.addEventListener('dispose', () => { this.uploaded.delete(t); this.count() })
    this.uploaded.set(t, key)
    this.count()
  }

  private count() {
    this.info.programs = [...this.programs, ...this.skyPrograms]
    this.info.memory.textures = new Set(this.uploaded.values()).size
  }

  private resizeCanvas() {
    this.canvas.width = Math.floor(this.width * this.pixelRatio)
    this.canvas.height = Math.floor(this.height * this.pixelRatio)
  }
}
