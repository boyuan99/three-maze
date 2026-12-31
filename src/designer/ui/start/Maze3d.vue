<script setup lang="ts">
// The maze of the form in three dimensions, in the same view the designer builds in: from outside, to
// turn and to come closer, or from the start at the height of the animal's eye. It follows the form a
// moment after the last change, because patterns have to be painted first.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Vec3 } from '../../../experiment/types.ts'
import { DEFAULT_RIG } from '../../analysis/index.ts'
import { createModel } from '../../app/model.ts'
import type { DesignerModel } from '../../app/model.ts'
import { defaultWorkbench } from '../../app/workbench.ts'
import type { FileService } from '../../files/service.ts'
import { experimentOf, patternFile, patternName } from '../../generators/index.ts'
import type { GeneratedScene, PatternSpec } from '../../generators/index.ts'
import { createViewport } from '../../viewport/index.ts'
import type { Viewport, ViewportState } from '../../viewport/types.ts'
import { useDesigner } from '../context.ts'

const props = defineProps<{ scene: GeneratedScene | null, title: string, look: 'outside' | 'start' }>()

const ui = useDesigner()
const canvas = ref<HTMLCanvasElement | null>(null)
const labels = ref<HTMLElement | null>(null)
let model: DesignerModel | null = null
let viewport: Viewport | null = null
let timer: ReturnType<typeof setTimeout> | undefined
/** Somebody turned the view: it is left as it is from then on. */
let turned = false
const FOLLOW_MS = 90

/** A model of its own that keeps nothing: no backups, no checks. */
const nowhere = { writeDraft: async () => {}, removeDraft: async () => {} } as unknown as FileService
const painted = new Map<string, Uint8Array>()
function paint(patterns: GeneratedScene['patterns']): void {
  for (const pattern of Object.values(patterns) as PatternSpec[]) {
    const path = patternName(pattern)
    if (!painted.has(path)) painted.set(path, patternFile(pattern).bytes)
    model!.assets.add(path, { bytes: painted.get(path)!, type: 'image/png' })
  }
}
const stateNow = (): ViewportState => {
  const { snap } = defaultWorkbench()
  const outside = props.look === 'outside'
  return {
    tool: 'select', view: 'perspective', shading: 'stimulus', cutaway: false, smooth: false, snap, theme: ui.theme.value,
    overlays: {
      grid: false, zones: outside, spawns: outside, lights: false,
      labels: false, dimensions: false, colliders: false, walkable: false,
    },
  }
}
function look(): void {
  if (!viewport || !model) return
  viewport.setState(stateNow())
  if (props.look === 'outside') {
    viewport.frame(undefined, { animate: false })
    return
  }
  const { position: [x, y, z], heading = 0 } = model.doc.world.spawns.start!
  const angle = heading * Math.PI / 180, eye = y + DEFAULT_RIG.eyeHeight
  const target: Vec3 = [x - 20 * Math.sin(angle), eye, z - 20 * Math.cos(angle)]
  viewport.setCamera({ kind: 'perspective', position: [x, eye, z], target, zoom: 1 })
}
function follow(): void {
  if (!props.scene || !model) return
  paint(props.scene.patterns)
  model.doc.replace('Preview', experimentOf(props.scene, { title: props.title }))
  if (!turned) look()
}
watch(() => props.scene, () => {
  clearTimeout(timer)
  timer = setTimeout(follow, FOLLOW_MS)
})
watch(() => props.look, () => {
  turned = false
  look()
})

/** The left button turns the view here; there is nothing to select. */
function onDown(event: PointerEvent): void {
  turned = true
  if (event.button !== 0 || !event.isTrusted) return
  event.stopPropagation()
  event.preventDefault()
  const { clientX, clientY, pointerId, pointerType } = event
  const asRight = { bubbles: false, button: 2, buttons: 2, clientX, clientY, pointerId, pointerType }
  canvas.value!.dispatchEvent(new PointerEvent('pointerdown', asRight))
}

onMounted(() => {
  if (!props.scene) return
  const file = experimentOf(props.scene, { title: props.title })
  model = createModel({ files: nowhere, rapierVersion: 'none', file, after: () => () => {} })
  paint(props.scene.patterns)
  const quiet = () => {}
  viewport = createViewport({
    canvas: canvas.value!, labels: labels.value!, model, state: stateNow(),
    events: { onPointer: quiet, onView: quiet, onTool: quiet, onHint: quiet, onContextMenu: quiet, onNotify: quiet },
  })
  look()
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  viewport?.dispose()
  model?.dispose()
})
</script>

<template>
  <div class="maze3d" @pointerdown.capture="onDown" @wheel.capture="turned = true">
    <canvas ref="canvas" class="maze3d__canvas" :aria-label="`${title} in three dimensions`" />
    <div ref="labels" class="maze3d__labels" />
  </div>
</template>

<style scoped>
.maze3d { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
.maze3d__canvas { display: block; width: 100%; height: 100%; outline: none; cursor: grab; }
.maze3d__canvas:active { cursor: grabbing; }
/* Names and axes are for building; here one only looks */
.maze3d__labels { position: absolute; inset: 0; visibility: hidden; pointer-events: none; }
</style>
