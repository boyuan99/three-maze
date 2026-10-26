// The render host (ADR-0003 Decision 1c; plan item REN-9). See README.md.
export { createRenderHost, DEFAULT_EYE_HEIGHT } from './RenderHost.ts'
export type {
  FrameInfo, FrameOutcome, FrameScheduler, HostMessage, HostPose, RenderHost, RenderHostInfo, RenderHostOptions
} from './RenderHost.ts'
export { createFrameLog, FRAME_FLAGS, MAX_BATCH, sessionHeader } from './frameLog.ts'
export type { FrameLog, FrameLogInput, FrameLogOptions, FrameLogStats, RendererCounts, SessionHeader } from './frameLog.ts'
export { createLongTaskObserver, HANDLER_THRESHOLD_MS, OBSERVED_TYPES, toLongTaskEntry } from './longTasks.ts'
export type { LongTaskObserver, LongTaskObserverOptions, ObserverClass } from './longTasks.ts'
export { createHostLink } from './portLink.ts'
export type { HostLink, HostLinkOptions, ReportMessage } from './portLink.ts'
export { checkRenderStateChange, createPresentation } from './presentation.ts'
export type {
  DisplayMode, Presentation, PresentationOptions, PresentationSettings, PresentedFrame, RenderStateChange, ShownPose
} from './presentation.ts'
export {
  applyStimulusPolicy, BLANK_COLOR, CONTEXT_ATTRIBUTES, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS, describeRenderer
} from './renderer.ts'
export type { HostCanvas, RenderSettingValue, StimulusPolicyResult, StimulusSettings } from './renderer.ts'
export { checkCues, disposeContent, sceneTextures } from './content.ts'
export type { RenderAsset, RenderContent } from './content.ts'
export { createColorTextureLoader, createSkyLoader, hostV0Loaders, IMAGE_BITMAP_OPTIONS } from './loaders.ts'
export type { TextureLoad } from './loaders.ts'
export { loadV0Content } from './v0Content.ts'
