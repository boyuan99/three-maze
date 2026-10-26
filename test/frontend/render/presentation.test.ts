// Pose presentation and render-state application in the render host (src/render/presentation.ts,
// plan item REN-10): per frame the pose from MOT-13's pose history ('latest' or 'smooth'), and the
// render-state changes (blank, freeze, cue visibility) at the first frame that shows their sample.
// Frames run on a 60 Hz clock and records arrive a few milliseconds after their device time, with
// jitter, as from the motion worker. The acceptance case: across a teleport no frame shows a pose
// between the epochs.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { checkRenderStateChange, createPresentation, createRenderHost } from '../../../src/render/index.ts'
import type {
  DisplayMode, FrameInfo, HostPose, PresentationOptions, RenderContent, RenderHostOptions, RenderStateChange
} from '../../../src/render/index.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

const FRAME_MS = 1000 / 60

/** A run along -z at 50 units/s from z = 0, one record per sample: sample k at device time k * period */
function run(periodUs: number, samples: number, from = 1): HostPose[] {
  const out: HostPose[] = []
  for (let k = from; k < from + samples; k++) {
    const t = k * periodUs
    out.push({ seq: k, epoch: 0, t_dev_us: t, x: 0, feetY: 0, z: -50 * t / 1e6, yaw: 0.2 * t / 1e6 })
  }
  return out
}

/** A teleport after sample `after`: a record with that sample's stamp and the next epoch, far away */
function withTeleport(records: HostPose[], after: number, to = { x: 1000, z: 1000 }): HostPose[] {
  const i = records.findIndex(r => r.seq === after)
  const out = records.map(r => ({ ...r }))
  const at = out[i]!
  const teleport: HostPose = { ...at, epoch: at.epoch + 1, x: to.x, z: to.z, yaw: 0 }
  const shift = { x: to.x - at.x, z: to.z - at.z, yaw: -at.yaw }
  for (const r of out.slice(i + 1)) Object.assign(r, { epoch: r.epoch + 1, x: r.x + shift.x, z: r.z + shift.z, yaw: r.yaw + shift.yaw })
  out.splice(i + 1, 0, teleport)
  return out
}

/** Arrival times: 4 ms after the device time plus up to 6 ms of jitter (deterministic) */
function arrivals(records: HostPose[], seed = 1): number[] {
  let a = seed
  const next = () => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648)
  return records.map(r => r.t_dev_us / 1000 + 4 + 6 * next())
}

/**
 * Plays records (and render-state changes, each posted right after the record of its sample, before
 * the next frame) into a presentation's frame loop on a 60 Hz clock; returns a copy of each frame
 */
function play(options: PresentationOptions, records: HostPose[], changes: RenderStateChange[] = [], frameCount?: number) {
  const p = createPresentation(options)
  const times = arrivals(records)
  const frames: Array<{ t: number, pose: ReturnType<typeof p.frame>['pose'], epoch: number, display: string, frozen: boolean, applied: RenderStateChange[] }> = []
  const end = frameCount ?? Math.ceil((times[times.length - 1]! + 200) / FRAME_MS)
  const pendingChanges = [...changes]
  let next = 0
  for (let f = 0; f < end; f++) {
    const t = f * FRAME_MS
    while (next < records.length && times[next]! <= t) {
      const r = records[next]!
      p.push(r, times[next]!)
      next++
      // a change goes out after the pose of the sample it is stamped with, in the same task (the
      // motion worker's order, ./README.md), so it arrives before the next frame
      while (pendingChanges.length && pendingChanges[0]!.seq !== undefined && (pendingChanges[0]!.epoch! < r.epoch || (pendingChanges[0]!.epoch === r.epoch && pendingChanges[0]!.seq! <= r.seq))) {
        p.change(pendingChanges.shift()!)
      }
    }
    const shown = p.frame(t)
    frames.push({ t, pose: shown.pose && { ...shown.pose }, epoch: shown.epoch, display: shown.display, frozen: shown.frozen, applied: [...shown.applied] })
  }
  return { p, frames }
}

const smooth = (periodUs: number, delayUs?: number): PresentationOptions => ({ mode: 'smooth', samplePeriodUs: periodUs, delayUs })
const latest = (periodUs: number): PresentationOptions => ({ mode: 'latest', samplePeriodUs: periodUs })

describe('options', () => {
  it('has no default mode and records the mode, the sample period and D for the session', () => {
    expect(() => createPresentation({ samplePeriodUs: 50_000 } as PresentationOptions)).toThrow(/mode/)
    expect(() => createPresentation({ mode: 'auto' as DisplayMode, samplePeriodUs: 50_000 })).toThrow(/mode/)
    expect(createPresentation(smooth(50_000)).settings).toEqual({ mode: 'smooth', sample_period_us: 50_000, delay_us: 51_000 })
    expect(createPresentation(smooth(4000, 9000)).settings).toEqual({ mode: 'smooth', sample_period_us: 4000, delay_us: 9000 })
    expect(createPresentation(latest(1000)).settings).toEqual({ mode: 'latest', sample_period_us: 1000, delay_us: 2000 })
  })

  it('makes the render host name its mode: there is no default (D17)', () => {
    const { FakeWebGLRenderer } = fakeRendererClass()
    const options = { canvas: {} as OffscreenCanvas, width: 8, height: 8, pixelRatio: 1, WebGLRenderer: FakeWebGLRenderer }
    expect(() => createRenderHost(options as unknown as RenderHostOptions)).toThrow(/presentation .* is required/)
    const h = createRenderHost({ ...options, presentation: smooth(4000) })
    expect(h.info().presentation).toEqual({ mode: 'smooth', sample_period_us: 4000, delay_us: 5000, pending: 0, late: 0 })
  })
})

describe('render-state changes', () => {
  it('are checked and copied', () => {
    const change = { seq: 4, epoch: 1, display: 'blank' as const, cues: { cue_a: true } }
    const copy = checkRenderStateChange(change)
    expect(copy).toEqual(change)
    change.cues.cue_a = false
    expect(copy.cues).toEqual({ cue_a: true })
    expect(checkRenderStateChange({ freeze: false })).toEqual({ freeze: false })
    // made before the first sample: no seq, the epoch in force (applies at the next frame)
    expect(checkRenderStateChange({ epoch: 0, display: 'blank' })).toEqual({ epoch: 0, display: 'blank' })
    const bad: Array<[unknown, RegExp]> = [
      [{ seq: 1, display: 'blank' }, /carries its epoch too/],
      [{ seq: -1, epoch: 0, display: 'on' }, /seq must be/],
      [{ seq: 2 ** 32, epoch: 0, display: 'on' }, /seq must be/],
      [{ seq: 1, epoch: 0.5, display: 'on' }, /epoch must be/],
      [{ display: 'grey' }, /display must be/],
      [{ freeze: 1 }, /freeze must be/],
      [{ cues: [] }, /cues must be an object/],
      [{ cues: { 'a/b': true } }, /is not an id/],
      [{ cues: { a: 'yes' } }, /cue a must be/],
      [{ seq: 1, epoch: 0 }, /sets display, freeze or cues/],
      [{ cues: {} }, /sets display, freeze or cues/],
      [null, /must be an object/]
    ]
    for (const [value, error] of bad) expect(() => checkRenderStateChange(value as RenderStateChange)).toThrow(error)
  })

  for (const mode of ['latest', 'smooth'] as const) {
    it(`apply at the first frame that shows their sample (${mode}, 20 Hz)`, () => {
      const records = run(50_000, 60)
      const changes: RenderStateChange[] = [
        { seq: 12, epoch: 0, display: 'blank' },
        { seq: 12, epoch: 0, freeze: true },
        { seq: 30, epoch: 0, display: 'on' },
        { seq: 30, epoch: 0, freeze: false }
      ]
      const { frames } = play({ mode, samplePeriodUs: 50_000 }, records, changes)
      for (const [seq, display, frozen] of [[12, 'blank', true], [30, 'on', false]] as const) {
        const first = frames.findIndex(f => f.pose && f.pose.seq_shown >= seq)
        expect(first).toBeGreaterThan(0)
        // the frame before shows an earlier sample, with the state before the change
        expect(frames[first - 1]!.pose!.seq_shown).toBeLessThan(seq)
        expect(frames[first - 1]!.display).toBe(display === 'blank' ? 'on' : 'blank')
        expect([frames[first]!.display, frames[first]!.frozen]).toEqual([display, frozen])
        expect(frames[first]!.applied.map(c => c.seq)).toEqual([seq, seq])
      }
      // every frame between the two shows black and is frozen, and the presentation went on
      const blanked = frames.filter(f => f.display === 'blank')
      expect(blanked.every(f => f.frozen && f.pose!.seq_shown >= 12 && f.pose!.seq_shown < 30)).toBe(true)
      expect(blanked.length).toBeGreaterThanOrEqual(Math.floor((18 * 50) / FRAME_MS) - 1)
    })
  }

  it('apply in the order they arrived: an unstamped change waits behind a stamped one', () => {
    const p = createPresentation(latest(50_000))
    p.change({ epoch: 0, display: 'blank' })
    expect(p.frame(0).display).toBe('blank') // no pose yet: an unstamped change applies at once
    p.change({ seq: 3, epoch: 0, display: 'on' })
    p.change({ freeze: true })
    p.push(run(50_000, 1, 2)[0]!, 1)
    let f = p.frame(2)
    expect([f.display, f.frozen, f.applied.length, p.pending]).toEqual(['blank', false, 0, 2])
    p.push(run(50_000, 1, 3)[0]!, 3)
    f = p.frame(4)
    expect([f.display, f.frozen, f.applied.length, p.pending]).toEqual(['on', true, 2, 0])
    expect(p.frame(5).applied).toEqual([])
  })

  it('counts a change that arrives after its sample was shown, and applies it at the next frame', () => {
    const p = createPresentation(latest(50_000))
    for (const r of run(50_000, 5)) p.push(r, r.t_dev_us / 1000)
    p.frame(300)
    p.change({ seq: 4, epoch: 0, display: 'blank' })
    p.change({ seq: 9, epoch: 0, freeze: true })
    expect(p.late).toBe(1)
    const f = p.frame(310)
    expect([f.display, f.frozen, p.pending]).toEqual(['blank', false, 1])
  })
})

describe('epochs', () => {
  for (const [mode, periodUs] of [['smooth', 50_000], ['smooth', 10_000], ['smooth', 4000], ['latest', 50_000], ['latest', 4000]] as const) {
    it(`no frame shows a pose between epochs across a teleport (${mode}, ${1e6 / periodUs} Hz)`, () => {
      const records = withTeleport(run(periodUs, Math.round(4e6 / periodUs)), Math.round(2e6 / periodUs))
      const { frames } = play({ mode, samplePeriodUs: periodUs }, records)
      const byStamp = new Map(records.map(r => [`${r.epoch}:${r.seq}`, r]))
      let sawNewEpoch = false
      for (const { pose } of frames) {
        if (!pose) continue
        if (pose.epoch === 1) sawNewEpoch = true
        // drawn from records of its own epoch only
        const before = byStamp.get(`${pose.epoch}:${pose.seq_before}`)!
        expect(before).toBeDefined()
        if (pose.seq_after !== null) expect(byStamp.get(`${pose.epoch}:${pose.seq_after}`)).toBeDefined()
        // the old epoch ran from z = 0 towards -100, the new one starts at (1000, 1000): nothing between
        if (pose.epoch === 0) expect(pose.x).toBe(0)
        else expect(pose.x).toBe(1000)
        expect(pose.z <= 0 || pose.z >= 900).toBe(true)
      }
      expect(sawNewEpoch).toBe(true)
      // the epoch never goes back
      const epochs = frames.filter(f => f.pose).map(f => f.epoch)
      expect(epochs).toEqual([...epochs].sort((a, b) => a - b))
    })
  }

  it('blanks the frame that would first show the teleport (ADR-0005 blank ITI: blank, freeze, teleport)', () => {
    for (const mode of ['latest', 'smooth'] as const) {
      const records = withTeleport(run(50_000, 80), 30)
      const changes: RenderStateChange[] = [
        { seq: 30, epoch: 0, display: 'blank' }, { seq: 30, epoch: 0, freeze: true },
        { seq: 50, epoch: 1, display: 'on' }, { seq: 50, epoch: 1, freeze: false }
      ]
      const { frames } = play({ mode, samplePeriodUs: 50_000 }, records, changes)
      const shownTeleported = frames.filter(f => f.pose?.epoch === 1 && f.display === 'on')
      expect(shownTeleported.length).toBeGreaterThan(0)
      // the new epoch is drawn only from sample 50 on: the teleport itself is never seen
      expect(shownTeleported.every(f => f.pose!.seq_shown >= 50)).toBe(true)
      const firstNew = frames.findIndex(f => f.pose?.epoch === 1)
      expect(frames[firstNew]!.display).toBe('blank')
    }
  })
})

describe('smooth mode', () => {
  for (const hz of [20, 100, 250]) {
    it(`never steps backwards at ${hz} Hz on a 60 Hz frame clock`, () => {
      const periodUs = 1e6 / hz
      const { frames } = play(smooth(periodUs), run(periodUs, hz * 3))
      const shown = frames.filter(f => f.pose).map(f => f.pose!)
      expect(shown.length).toBeGreaterThan(150)
      for (let i = 1; i < shown.length; i++) {
        expect(shown[i]!.t_dev_us).toBeGreaterThanOrEqual(shown[i - 1]!.t_dev_us)
        expect(shown[i]!.z).toBeLessThanOrEqual(shown[i - 1]!.z) // the run goes along -z
      }
      // interpolated frames: most of them at 20 Hz, where a sample lasts three frames
      if (hz === 20) expect(shown.filter(s => s.seq_after !== null && s.alpha > 0).length / shown.length).toBeGreaterThan(0.5)
    })
  }
})

describe('render host', () => {
  /** A host with content, warmed up: it draws from then on (REN-8) */
  async function hostWith(presentation: PresentationOptions, cues?: Map<string, THREE.Object3D>) {
    const { FakeWebGLRenderer, instances } = fakeRendererClass()
    const h = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 800, height: 600, pixelRatio: 1,
      WebGLRenderer: FakeWebGLRenderer, presentation
    })
    const scene = new THREE.Scene()
    for (const object of cues?.values() ?? []) scene.add(object)
    const content: RenderContent = {
      scene, projection: { fov: 75, near: 0.1, far: 1000 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 }, assets: [],
      diagnostics: [], source: 'test', cues
    }
    h.setContent(content)
    await h.warmUp()
    return { h, fake: instances[0]! }
  }

  it('records the device time shown and the bracketing seqs of every frame it draws', async () => {
    const { h } = await hostWith(smooth(50_000))
    const records = run(50_000, 40)
    const times = arrivals(records)
    const frames: FrameInfo[] = []
    let next = 0
    for (let f = 0; f < 150; f++) {
      const t = f * FRAME_MS
      while (next < records.length && times[next]! <= t) h.setPose(records[next]!, times[next++])
      frames.push({ ...h.renderFrame(t) })
    }
    const bySeq = new Map(records.map(r => [r.seq, r]))
    const drawn = frames.filter(f => f.outcome === 'scene')
    expect(drawn.length).toBeGreaterThan(100)
    let interpolated = 0
    for (const f of drawn) {
      const before = bySeq.get(f.seq!)!
      expect(f.tDevUs!).toBeGreaterThanOrEqual(before.t_dev_us)
      if (f.seqNext !== null) {
        interpolated++
        expect(f.seqNext).toBe(f.seq! + 1)
        expect(f.tDevUs!).toBeLessThan(bySeq.get(f.seqNext)!.t_dev_us)
      } else {
        expect(f.tDevUs).toBe(before.t_dev_us)
      }
      expect(f.epoch).toBe(0)
    }
    expect(interpolated).toBeGreaterThan(drawn.length / 2)
    // the last frame's camera is on the run at its device time (z = -50 units per s)
    const last = drawn[drawn.length - 1]!
    expect(h.camera.position.z).toBeCloseTo(-50 * last.tDevUs! / 1e6, 9)
  })

  it('presents each frame at its rAF timestamp, and names a later seq only when it interpolated', async () => {
    const { h } = await hostWith(smooth(50_000))
    // every record arrives 5 ms after its device time: local minus device time is 5 ms, D 51 ms
    for (const r of run(50_000, 40)) h.setPose(r, r.t_dev_us / 1000 + 5)
    // at rAF time 1,000 ms the device time shown is 1,000 - 5 - 51 ms: between samples 18 and 19
    let f = h.renderFrame(1000)
    expect([f.seq, f.seqNext, f.tDevUs]).toEqual([18, 19, 944_000])
    // at sample 20's own device time the frame shows that record alone
    f = h.renderFrame(1056)
    expect([f.seq, f.seqNext, f.tDevUs]).toEqual([20, null, 1_000_000])
  })

  it('blanks and freezes at the frame of the stamped sample, keeps counting frames and names their samples', async () => {
    const { h, fake } = await hostWith(latest(50_000))
    const frames: FrameInfo[] = []
    for (const r of run(50_000, 10)) {
      // the motion worker's order: the pose of a sample, then the changes stamped with it
      h.setPose(r, r.t_dev_us / 1000)
      if (r.seq === 4) h.setRenderState({ seq: 4, epoch: 0, display: 'blank' })
      if (r.seq === 4) h.setRenderState({ seq: 4, epoch: 0, freeze: true })
      if (r.seq === 7) h.setRenderState({ seq: 7, epoch: 0, display: 'on' })
      const before = fake.calls.length
      frames.push({ ...h.renderFrame(r.t_dev_us / 1000 + 1) })
      expect(fake.calls.slice(before).map(c => c[0])).toEqual(frames[frames.length - 1]!.blank ? ['setClearColor', 'clear'] : ['render'])
    }
    expect(frames.map(f => [f.frame, f.outcome, f.seq, f.epoch, f.blank, f.frozen, f.changes])).toEqual([
      [0, 'scene', 1, 0, false, false, 0],
      [1, 'scene', 2, 0, false, false, 0],
      [2, 'scene', 3, 0, false, false, 0],
      // a blanked frame keeps the stamp of the pose it would show: the blank began at sample 4
      [3, 'blank', 4, 0, true, true, 2],
      [4, 'blank', 5, 0, true, true, 0],
      [5, 'blank', 6, 0, true, true, 0],
      [6, 'scene', 7, 0, false, true, 1],
      [7, 'scene', 8, 0, false, true, 0],
      [8, 'scene', 9, 0, false, true, 0],
      [9, 'scene', 10, 0, false, true, 0]
    ])
  })

  it('shows and hides cues at the frame of their sample, and refuses cues it does not have', async () => {
    const cue = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const { h } = await hostWith(latest(50_000), new Map([['cue_left', cue]]))
    expect(cue.visible).toBe(true)
    h.setRenderState({ seq: 2, epoch: 0, cues: { cue_left: false } })
    expect(() => h.setRenderState({ cues: { cue_right: true } })).toThrow(/no cue cue_right/)
    const [r1, r2] = run(50_000, 2)
    h.setPose(r1!, 1)
    h.renderFrame(2)
    expect(cue.visible).toBe(true)
    h.setPose(r2!, 3)
    expect(h.renderFrame(4).changes).toBe(1)
    expect(cue.visible).toBe(false)
    expect(h.info().cueMisses).toBe(0)
  })

  it('refuses content whose cue holds a light or is not in its scene graph', async () => {
    const { h } = await hostWith(latest(50_000))
    const scene = new THREE.Scene()
    const lamp = new THREE.Group()
    lamp.add(new THREE.PointLight())
    scene.add(lamp)
    const content = (cues: Map<string, THREE.Object3D>): RenderContent => ({
      scene, projection: { fov: 75, near: 0.1, far: 1000 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 }, assets: [],
      diagnostics: [], source: 'test', cues
    })
    expect(() => h.setContent(content(new Map([['lamp', lamp]])))).toThrow(/holds a light/)
    expect(() => h.setContent(content(new Map([['stray', new THREE.Mesh()]])))).toThrow(/not in the content's scene graph/)
  })

  it('takes poses in batches, all with the batch\'s arrival time', async () => {
    const { h } = await hostWith(latest(4000))
    h.handleMessage({ type: 'poses', poses: run(4000, 25) })
    const f = h.renderFrame(1000)
    expect([f.outcome, f.seq, f.tDevUs]).toEqual(['scene', 25, 100_000])
    expect(() => h.handleMessage({ type: 'poses', poses: [run(4000, 1)[0]!] })).toThrow(/before the last one/)
  })
})
