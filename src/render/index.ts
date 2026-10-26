// The render host (ADR-0003 Decision 1c; plan item REN-9). See README.md.
export { createRenderHost, DEFAULT_EYE_HEIGHT } from './RenderHost.ts'
export type {
  FrameInfo, FrameOutcome, FrameScheduler, HostMessage, HostPose, HostWarmupOptions, PostReadyRise, RenderHost,
  RenderHostInfo, RenderHostOptions, RenderReadyReport, RenderStateChange
} from './RenderHost.ts'
export {
  applyStimulusPolicy, BLANK_COLOR, CONTEXT_ATTRIBUTES, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS, describeRenderer
} from './renderer.ts'
export type { HostCanvas, RenderSettingValue, StimulusPolicyResult, StimulusSettings } from './renderer.ts'
export { AssetLoadError, assetHashes, disposeContent, failedAssets, sceneTextures } from './content.ts'
export type { RenderAsset, RenderContent } from './content.ts'
export {
  AssetTimeoutError, createAssetLoaders, DEFAULT_ASSET_TIMEOUT_MS, exrTexture, hostV0Loaders, IMAGE_BITMAP_OPTIONS, withTimeout
} from './loaders.ts'
export type { AssetKind, AssetLoad, AssetLoaderOptions, AssetLoaders, AssetStatus } from './loaders.ts'
export { DEFAULT_COMPILE_TIMEOUT_MS, rendererCounts, warmUpScenes } from './warmup.ts'
export type { RendererCounts, WarmupOptions, WarmupResult, WarmupTarget } from './warmup.ts'
export { loadV0Content } from './v0Content.ts'
export {
  analyzeClock, CLOCK_MAX_SPREAD_MS, CLOCK_MIN_TOLERANCE_HZ, CLOCK_RATE_TOLERANCE, CLOCK_WINDOW_MS, createClockCheck, PRIMARY_RATE_DIFFERENCE_HZ
} from './clockCheck.ts'
export type { ClockCheck, ClockCheckOptions, ClockDisplay, ClockReport } from './clockCheck.ts'
