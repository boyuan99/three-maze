<script setup lang="ts">
// The 3D view in the middle of the World workspace: the canvas, the names over it, the tools, the
// words for view and look, and the legend. It hands the setup to the view and the view's reports to
// the interface; the view itself knows nothing of Vue (src/designer/viewport).
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { reasonOf } from '../../core/words.ts'
import { createViewport } from '../../viewport/index.ts'
import type { ViewportState } from '../../viewport/types.ts'
import { useDesigner } from '../context.ts'
import { MATERIAL_DATA } from '../look/materialActions.ts'
import Menu from '../../../ui/parts/Menu.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import Legend from '../shell/Legend.vue'
import PlateHead from '../shell/PlateHead.vue'
import ToolColumn from '../shell/ToolColumn.vue'
import { emptyMenu, thingMenu } from './menus.ts'
import { meantBy } from './picking.ts'

const ui = useDesigner()
const { bench, model, viewport } = ui
const canvas = ref<HTMLCanvasElement | null>(null)
const labels = ref<HTMLElement | null>(null)
const cube = ref<HTMLElement | null>(null)
const menu = ref<{ at: { x: number, y: number }, items: MenuItem[] } | null>(null)
const failure = ref('')

const setup = (): ViewportState => ({
  tool: bench.tool, view: bench.view, shading: bench.shading, overlays: { ...bench.overlays }, cutaway: bench.cutaway,
  snap: { ...bench.snap }, theme: ui.theme.value, smooth: bench.smooth,
})

function openMenu(at: { clientX: number, clientY: number, ref: Ref | null }): void {
  if (at.ref && !model.doc.isSelected(at.ref)) model.doc.select([at.ref])
  if (!at.ref) model.doc.select([])
  menu.value = { at: { x: at.clientX, y: at.clientY }, items: at.ref ? thingMenu(ui) : emptyMenu(ui) }
}

onMounted(() => {
  try {
    viewport.value = createViewport({
      canvas: canvas.value!, labels: labels.value!, cube: cube.value!, model, state: setup(),
      events: {
        onPointer: (info) => { ui.pointer.value = info },
        onView: (view) => { bench.view = view },
        onTool: (tool) => { bench.tool = tool },
        onHint: (hint) => { ui.hint.value = hint },
        onContextMenu: openMenu,
        onNotify: text => ui.notify(text),
        onGrid: (pitch) => { ui.pitch.value = pitch },
      },
    })
  } catch (error) {
    failure.value = reasonOf(error)
  }
})
watch(setup, state => viewport.value?.setState(state), { flush: 'post' })
watch(() => bench.overlays.walkable, wanted => model.wantWalkable(wanted), { immediate: true })
onBeforeUnmount(() => {
  viewport.value?.dispose()
  viewport.value = null
  ui.pointer.value = null
  ui.pitch.value = 0
  ui.hint.value = null
  model.wantWalkable(false)
})

// ---- a material dragged from the tray or the list and dropped on something ----

function objectUnder({ clientX, clientY }: DragEvent): Ref | null {
  const under = viewport.value?.pick(clientX, clientY)
  return under?.startsWith('object:') ? under : null
}
function onDrag(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes(MATERIAL_DATA)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  viewport.value?.setHover(objectUnder(event))
}
function onDrop(event: DragEvent): void {
  const material = event.dataTransfer?.getData(MATERIAL_DATA)
  viewport.value?.setHover(null)
  if (!material) return
  event.preventDefault()
  const target = objectUnder(event)
  if (target) ui.setMaterial(meantBy(target, model.doc.selection), material)
}
</script>

<template>
  <!-- The middle button moves the view: Windows' own scrolling with it has no business here -->
  <div class="plate" @dragover="onDrag" @dragleave="viewport?.setHover(null)" @drop="onDrop" @mousedown.middle.prevent>
    <canvas ref="canvas" class="plate__canvas" tabindex="0" aria-label="The world in three dimensions" />
    <div ref="labels" class="plate__labels" aria-hidden="true" />
    <ToolColumn v-if="!failure" />
    <PlateHead v-if="!failure" />
    <!-- The view cube, after the words for the view and before the legend for the Tab key too -->
    <div ref="cube" class="plate__cube" />
    <Legend v-if="!failure" />
    <p v-else class="plate__failure">The 3D view cannot be shown: {{ failure }}</p>
    <Menu v-if="menu" :items="menu.items" :anchor="menu.at" label="What to do here" @close="menu = null" />
  </div>
</template>

<style scoped>
.plate { position: relative; flex: 1; min-height: 0; overflow: hidden; background: var(--plate); }
.plate__canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; outline: none; touch-action: none; }
.plate__labels, .plate__cube { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.plate__failure { position: absolute; inset: 0; display: grid; place-items: center; color: var(--red); }
</style>
