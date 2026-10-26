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
