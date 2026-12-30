<script setup lang="ts">
// The state machine as a picture to work on (laid out by src/designer/task/drawing.ts): states as
// blocks, every transition as a line with its words. Press a state or a line to pick it, drag a state
// to put it elsewhere, drag from one of its grips to another state to draw a transition, press twice on
// the paper to add a state. The wheel zooms, the middle button or Space with the left one moves the
// paper.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import { marksOf } from '../../app/marks.ts'
import { ref as refTo } from '../../core/refs.ts'
import { fit, freePlace, MAP_ZOOM, showing, snapBlock, toDrawing, zoomAt } from '../../task/camera.ts'
import type { Camera, Plate, Snapped } from '../../task/camera.ts'
import { BLOCK, RASTER, SMALL_WORDS, smallWords } from '../../task/drawing.ts'
import type { FlowDrawing, StateDrawing } from '../../task/drawing.ts'
import { namesOf } from '../../task/edit.ts'
import { flowAt, placeKey, placeOfKey } from '../../task/parts.ts'
import type { TransitionAt } from '../../task/parts.ts'
import { crossingPath, headPath, linePath } from '../../task/paths.ts'
import { meet } from '../../task/rects.ts'
import type { Point, Rect } from '../../task/rects.ts'
import { useDesigner } from '../context.ts'
import { vTip } from '../../../ui/tip.ts'
import Menu from '../../../ui/parts/Menu.vue'
import type { MenuItem } from '../../../ui/parts/menu.ts'
import { useTaskActions } from './actions.ts'
import DrawnWords from './DrawnWords.vue'
import { measure } from './measure.ts'
import StateBlock from './StateBlock.vue'
import { useTask } from './store.ts'
import type { Pick } from './store.ts'

const ui = useDesigner()
const store = useTask()
const actions = useTaskActions()
const { drawing } = store
const boxOf = (id: Id | undefined): StateDrawing | undefined => drawing.value?.states.find(state => state.id === id)
const flowOf = (key: string | null): FlowDrawing | undefined => drawing.value?.flows.find(flow => flow.key === key)
/** The transition that a key of placeKey() stands for. */
const pickOf = (key: string) => ({ kind: 'transition' as const, at: placeOfKey(key) as TransitionAt })

// ---- how the paper lies ----

const plate = ref<HTMLElement | null>(null)
/** Of the plate, px. Nothing is drawn before it is known: at another size the page would make every state twice. */
const size = shallowRef({ width: 0, height: 0 })
/** The words over the plate stand in its top margin. */
const MARGIN = { top: 52, right: 36, bottom: 20, left: 36 }
const plateNow = (): Plate => ({ ...size.value, margin: MARGIN })
/** Where a person has laid it; null as long as all of the drawing is in view, whatever becomes of it. */
const laid = shallowRef<Camera | null>(null)
const camera = computed((): Camera =>
  laid.value ?? (drawing.value && size.value.width ? fit(drawing.value.bounds, plateNow()) : { x: 0, y: 0, zoom: 1 }))
/** It goes to its place softly, so that the eye can follow; not where the hand leads it. */
const isSoft = ref(false)
function lay(next: Camera | null, softly = true): void {
  laid.value = next
  isSoft.value = softly
}
const fitAll = () => lay(null)
// What is seen for the first time does not glide
watch([drawing, size], (_now, [before, was]) => { if (!laid.value) isSoft.value = !!before && !!was?.width })
const zoomBy = (factor: number) => lay(zoomAt(camera.value, size.value.width / 2, size.value.height / 2, factor))
function tidyUp(): void {
  fitAll()
  store.tidyUp()
}
watch(store.reveal, (wanted) => {
  store.reveal.value = null
  if (wanted?.kind !== 'state' && wanted?.kind !== 'transition') return
  // A transition without a line of its own is written in its state
  const part = wanted.kind === 'state' ? boxOf(wanted.id) : flowOf(placeKey(wanted.at))?.label ?? boxOf(wanted.at.state)
  if (!part) return
  const next = showing(camera.value, part, plateNow())
  if (Math.abs(next.x - camera.value.x) > 1 || Math.abs(next.y - camera.value.y) > 1) lay(next)
}, { flush: 'post' })

function measureSize(): void {
  const { clientWidth: width, clientHeight: height } = plate.value!
  size.value = { width, height }
  if (width && height) store.page.value = { x: width - MARGIN.left - MARGIN.right, y: height - MARGIN.top - MARGIN.bottom }
}
const observer = new ResizeObserver(measureSize)
onMounted(() => {
  measureSize()
  observer.observe(plate.value!)
  document.addEventListener('keyup', onKeyUp)
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.removeEventListener('keyup', onKeyUp)
})

const zoom = computed(() => camera.value.zoom)
/** So small that a state shows only its name, and a line only what it waits for. */
const map = computed(() => zoom.value < MAP_ZOOM)
const headSize = computed(() => map.value ? 0.75 / zoom.value : 1)
const paper = computed(() => ({
  'transform': `translate(${camera.value.x}px, ${camera.value.y}px) scale(${zoom.value})`, '--zoom': zoom.value,
  '--small': `${SMALL_WORDS.size / zoom.value}px`, '--small-line': `${SMALL_WORDS.line / zoom.value}px`,
}))
/** A point of the window on the plate. */
function onPlate({ clientX, clientY }: MouseEvent): Point {
  const { left, top } = plate.value!.getBoundingClientRect()
  return [clientX - left, clientY - top]
}
const onPaper = (event: MouseEvent): Point => toDrawing(camera.value, ...onPlate(event))
function onWheel(event: WheelEvent): void {
  const lines = event.deltaMode === 1 ? 16 : 1
  lay(event.shiftKey ? { ...camera.value, x: camera.value.x - (event.deltaX || event.deltaY) * lines }
    : zoomAt(camera.value, ...onPlate(event), Math.exp(-event.deltaY * lines * 0.0016)), false)
}

// ---- what is on it ----

const marks = computed(() => marksOf(ui.problems.value, ui.worldId.value))
const isSelected = (id: Id) => store.states.value.includes(id)
const picked = computed(() => store.pick.value?.kind === 'transition' ? placeKey(store.pick.value.at) : null)
/** How strong a line is drawn: that of what is picked before all others. */
function strength({ key, at, flow }: FlowDrawing): string {
  const { value: marked } = store.marked
  if (key === picked.value) return 'is-picked'
  if (marked.flows.has(key)) return 'is-marked'
  if (store.states.value.length) return isSelected(at.state) || isSelected(flow.transition.goto!) ? 'is-strong' : 'is-faint'
  return picked.value || marked.flows.size ? 'is-faint' : ''
}
/** The transition under the pointer. */
const hovered = ref<string | null>(null)
/** The picked line last, so that it lies on top of the others. */
const flows = computed(() => [...drawing.value?.flows ?? []].sort(
  (a, b) => Number(a.key === picked.value) - Number(b.key === picked.value)
))
/** The words beside the lines; far away they are fewer and larger. */
const words = computed(() => {
  if (!drawing.value) return []
  return map.value ? smallWords(store.file.value, drawing.value, zoom.value, measure.value)
    : drawing.value.flows.map(flow => ({ flow, lines: flow.lines, label: flow.label }))
})

// ---- the mouse ----

/** What is done with the button held down. */
type Press =
  | { does: 'pan', x: number, y: number }
  /**
   * `boxes`: the states that are put elsewhere, as they stood; none until the pointer has gone far enough. `click`: what
   * is picked if it never does.
   */
  | { does: 'move', id: Id, x: number, y: number, boxes: readonly StateDrawing[], dx: number, dy: number, click: Pick | null }
  | { does: 'frame', from: Point, to: Point, moved: boolean, keep: readonly Id[] }
  /** Drawing a transition, or taking the end of one that is there. */
  | { does: 'connect', from: Id, start: Point, to: Point, over: Id | null, moved: boolean, flow: TransitionAt | null }
const press = shallowRef<Press | null>(null)
const guides = shallowRef<Snapped['guides']>([])
const space = ref(false)

/** The states in the hand, where they are by now, and those that lie on the paper. */
const inHand = ({ boxes, dx, dy }: Extract<Press, { does: 'move' }>) =>
  boxes.map(box => ({ ...box, x: box.x + dx, y: box.y + dy }))
const allBut = (held: readonly StateDrawing[]) => drawing.value!.states.filter(({ id }) => !held.some(box => box.id === id))
const rectOf = ([ax, ay]: Point, [bx, by]: Point): Rect =>
  ({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by) })

/** The part of the drawing an event is about, by what is written on its element. */
const dataOf = ({ target }: Event, name: 'state' | 'flow' | 'of' | 'end') =>
  (target as HTMLElement).closest<HTMLElement>(`[data-${name}]`)?.dataset[name]
/** What lies at a point: while the plate holds the pointer, the events name the plate and nothing else. */
const under = (event: MouseEvent, what: string): HTMLElement | null => {
  for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
    const found = element.closest<HTMLElement>(what)
    if (found && plate.value?.contains(found)) return found
  }
  return null
}
const stateUnder = (event: MouseEvent): Id | null => under(event, '[data-state]')?.dataset.state ?? null

function onDown(event: PointerEvent): void {
  const { clientX: x, clientY: y } = event
  if (event.button === 1 || (event.button === 0 && space.value)) {
    event.preventDefault()
    press.value = { does: 'pan', x, y }
  } else if (event.button === 0) {
    const at = onPaper(event)
    const end = dataOf(event, 'end'), grip = dataOf(event, 'of'), state = dataOf(event, 'state'), flow = dataOf(event, 'flow')
    if (end !== undefined) {
      const { at: place } = pickOf(end)
      press.value = {
        does: 'connect', from: place.state, start: flowOf(end)!.points[0]!, to: at, over: null, moved: false, flow: place,
      }
    } else if (grip !== undefined) {
      press.value = { does: 'connect', from: grip, start: at, to: at, over: null, moved: false, flow: null }
    } else if (state !== undefined) {
      const pick: Pick = { kind: 'state', id: state }
      const adds = event.shiftKey || event.ctrlKey || event.metaKey
      if (adds) store.choose(pick, 'toggle')
      else if (!isSelected(state)) store.choose(pick)
      // Of several selected states a press picks one, or the transition that is written in it
      const click = adds ? null : flow === undefined ? pick : pickOf(flow)
      press.value = { does: 'move', id: state, x, y, boxes: [], dx: 0, dy: 0, click }
    } else if (flow !== undefined) store.choose(pickOf(flow))
    else press.value = { does: 'frame', from: at, to: at, moved: false, keep: event.shiftKey ? store.states.value : [] }
  }
  if (press.value) plate.value!.setPointerCapture(event.pointerId)
}

function onMove(event: PointerEvent): void {
  const { value: now } = press
  if (!now) return
  const { clientX, clientY } = event
  switch (now.does) {
    case 'pan':
      lay({ ...camera.value, x: camera.value.x + clientX - now.x, y: camera.value.y + clientY - now.y }, false)
      press.value = { ...now, x: clientX, y: clientY }
      return
    case 'move': {
      const [mx, my] = [clientX - now.x, clientY - now.y]
      if (!now.boxes.length && Math.hypot(mx, my) < 4) return
      const boxes = now.boxes.length ? now.boxes
        : (isSelected(now.id) ? store.states.value : [now.id]).flatMap(id => boxOf(id) ?? [])
      const block = boxes.find(box => box.id === now.id)
      if (!block) return
      const wanted = { ...block, x: block.x + mx / zoom.value, y: block.y + my / zoom.value }
      const snapped = event.altKey ? { x: Math.round(wanted.x), y: Math.round(wanted.y), guides: [] }
        : snapBlock(wanted, allBut(boxes), RASTER, 7 / zoom.value)
      guides.value = snapped.guides
      // The paper stays where it is while the drawing grows
      laid.value ??= camera.value
      const next = press.value = { ...now, boxes, dx: snapped.x - block.x, dy: snapped.y - block.y }
      store.drag(new Map(inHand(next).map(box => [box.id, [box.x, box.y]])))
      return
    }
    case 'frame': {
      const to = onPaper(event)
      if (!now.moved && Math.hypot(to[0] - now.from[0], to[1] - now.from[1]) * zoom.value < 4) return
      press.value = { ...now, to, moved: true }
      return
    }
    case 'connect': {
      const over = stateUnder(event)
      press.value = { ...now, to: onPaper(event), over, moved: now.moved || over !== now.from }
    }
  }
}

function onUp(event: PointerEvent): void {
  const { value: now } = press
  press.value = null
  guides.value = []
  switch (now?.does) {
    case 'move':
      if (now.boxes.length) {
        // One alone goes to a free place, several stay as they stand to one another
        const [one, ...more] = inHand(now) as [StateDrawing, ...StateDrawing[]], others = allBut(now.boxes)
        store.drop(new Map(more.length ? [one, ...more].map(box => [box.id, [box.x, box.y]])
          : [[one.id, freePlace(one, others, RASTER, 24)]]))
      } else if (now.click) store.choose(now.click)
      return
    case 'frame':
      if (now.moved) {
        const inside = drawing.value!.states.filter(state => meet(state, rectOf(now.from, now.to))).map(state => state.id)
        ui.model.doc.select([...now.keep, ...inside].map(id => refTo('state', id)))
      } else if (!now.keep.length) store.choose(null)
      return
    case 'connect': if (now.moved) finishLine(now, event)
  }
}
function onLost(): void {
  if (press.value?.does === 'move' && press.value.boxes.length) store.drop(null)
  press.value = null
  guides.value = []
}

/** A line was let go on a state or on the paper: a menu asks when the task goes that way. */
function finishLine({ from, over, flow }: Extract<Press, { does: 'connect' }>, event: PointerEvent): void {
  if (flow) {
    if (over !== null && over !== flowAt(store.task.value!, flow)?.transition.goto) actions.setTarget(flow, over)
    return
  }
  const [x, y] = onPaper(event)
  const place = freePlace(
    { x: x - BLOCK.width / 2, y: y - 20, width: BLOCK.width, height: BLOCK.least }, drawing.value!.states, RASTER, 24
  )
  menu.value = {
    at: { x: event.clientX, y: event.clientY },
    label: over === null ? `When it goes from ${from} to a new state` : over === from ? `When ${from} begins again`
      : `When it goes from ${from} to ${over}`,
    items: actions.eventMenu(from, chosen => actions.connect(from, chosen, over, over === null ? place : undefined)),
  }
}

function onDouble(event: MouseEvent): void {
  if ((event.target as HTMLElement).closest('input') || under(event, '[data-flow], [data-grip]')) return
  const state = stateUnder(event)
  if (state !== null) naming.value = state
  else addStateAt(onPaper(event))
}
function addStateAt([x, y]: Point): void {
  laid.value ??= camera.value
  const id = actions.addState(freePlace(
    { x: Math.round(x / RASTER) * RASTER, y: Math.round(y / RASTER) * RASTER, width: BLOCK.width, height: BLOCK.least },
    drawing.value?.states ?? [], RASTER, 24
  ))
  naming.value = id
  store.reveal.value = { kind: 'state', id }
}

// ---- names, menus, keys ----

const naming = ref<Id | null>(null)
/** The field is gone: the keyboard goes back to the state, unless something else has it by now. */
function named(): void {
  naming.value = null
  void nextTick(() => {
    const id = store.states.value.at(-1)
    if (id !== undefined && document.activeElement === document.body) focusOn(id)
  })
}
const menu = shallowRef<{ at: { x: number, y: number }, label: string, items: MenuItem[] } | null>(null)

function stateMenu(id: Id): MenuItem[] {
  const ids = isSelected(id) ? store.states.value : [id]
  const all = namesOf(ui.file.value, 'state')
  return [
    { title: ids.length > 1 ? `${ids.length} states` : id },
    ...ids.length > 1 ? [] : [
      { label: 'Rename', icon: 'cursor-text', keys: 'F2', run: () => { naming.value = id } },
      {
        label: 'Start sessions here', icon: 'flag', on: id === store.task.value?.stateMachine.initial,
        run: () => actions.setInitial(id),
      },
      {
        label: 'Go to', icon: 'arrow-right', items: [
          ...all.map((to): MenuItem => ({
            label: to === id ? `${to}, again` : to, items: actions.eventMenu(id, event => actions.connect(id, event, to)),
          })),
          'rule',
          { label: 'A new state', icon: 'plus', items: actions.eventMenu(id, event => actions.connect(id, event, null)) },
        ],
      } satisfies MenuItem,
    ],
    { label: 'Duplicate', icon: 'copy-simple', keys: 'Ctrl+D', run: () => actions.duplicateStates(ids) },
    ...ids.some(one => ui.sidecar.value.states[one]) ? [
      {
        label: ids.length > 1 ? 'Put back in their rows' : 'Put back in its row', icon: 'arrow-u-up-left',
        run: () => store.putBack(ids),
      }
    ] : [],
    'rule', {
      label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, disabled: ids.length >= all.length,
      run: () => actions.removeStates(ids),
    },
  ]
}
function flowMenu(at: TransitionAt): MenuItem[] {
  const goto = flowAt(store.task.value!, at)?.transition.goto
  return [
    { title: goto === undefined ? `In ${at.state}` : `${at.state} to ${goto}` },
    {
      label: 'Wait for', icon: 'lightning',
      items: actions.eventMenu(at.state, event => actions.changeEvent(at, event), at.event),
    },
    {
      label: 'Go to', icon: 'arrow-right', items: [
        ...namesOf(ui.file.value, 'state').map((id): MenuItem => ({
          label: id, on: id === goto, run: () => actions.setTarget(at, id),
        })),
        'rule', { label: 'Nowhere: stay in the state', on: goto === undefined, run: () => actions.setTarget(at, undefined) },
      ],
    },
    { label: 'Duplicate', icon: 'copy-simple', keys: 'Ctrl+D', run: () => actions.duplicateTransition(at) },
    'rule', { label: 'Delete', icon: 'trash', keys: 'Delete', danger: true, run: () => actions.removeTransition(at) },
  ]
}
function onMenu(event: MouseEvent): void {
  const state = dataOf(event, 'state'), flow = dataOf(event, 'flow')
  const at = { x: event.clientX, y: event.clientY }
  if (state !== undefined) {
    if (!isSelected(state)) store.choose({ kind: 'state', id: state })
    menu.value = { at, label: 'What to do with the state', items: stateMenu(state) }
  } else if (flow !== undefined) {
    const pick = pickOf(flow)
    store.choose(pick)
    menu.value = { at, label: 'What to do with the transition', items: flowMenu(pick.at) }
  } else {
    const here = onPaper(event)
    menu.value = { at, label: 'What to do here', items: [
      { label: 'Add a state', icon: 'plus', run: () => addStateAt(here) }, 'rule',
      { label: 'Show everything', icon: 'arrows-out', keys: 'Home', run: fitAll },
      { label: 'Tidy up', icon: 'magic-wand', run: tidyUp },
      { label: 'Select all states', icon: 'selection-all', keys: 'Ctrl+A', run: store.selectAll },
    ] }
  }
}

/** Picks the nearest state in a direction. */
function step(dx: number, dy: number): boolean {
  const from = boxOf(store.states.value.at(-1))
  const states = drawing.value?.states ?? []
  if (!from) {
    const first = states.find(state => state.first)
    if (first) store.choose({ kind: 'state', id: first.id })
    return !!first
  }
  const middle = (s: StateDrawing) => [s.x + s.width / 2, s.y + s.height / 2] as const
  const [x, y] = middle(from)
  const [next] = states.filter(s => s.id !== from.id).map((s) => {
    const [ox, oy] = [middle(s)[0] - x, middle(s)[1] - y]
    const along = ox * dx + oy * dy
    return { id: s.id, along, cost: along + 2 * Math.abs(ox * dy + oy * dx) }
  }).filter(s => s.along > 8).sort((a, b) => a.cost - b.cost)
  if (!next) return false
  const pick: Pick = { kind: 'state', id: next.id }
  store.choose(pick)
  store.reveal.value = pick
  if (document.activeElement?.closest('[data-state]')) focusOn(next.id)
  return true
}
const focusOn = (id: Id) =>
  plate.value?.querySelector<HTMLElement>(`[data-state="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
/**
 * The one state at which the Tab key stops: that which is picked, or the picked transition starts from, else the first. The
 * arrow keys go on from there. So one gets past the drawing, to the sheet of what was picked in the list, without picking
 * anything else on the way.
 */
const tabStop = computed((): Id | undefined => {
  const { value: pick } = store.pick
  const id = store.states.value.at(-1) ?? (pick?.kind === 'transition' ? pick.at.state : undefined)
  const states = drawing.value?.states ?? []
  return (boxOf(id) ?? states.find(state => state.first) ?? states[0])?.id
})

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
/** A key that means something to the drawing only (the others: TaskPlate.vue); true if it did. */
function onKey(event: KeyboardEvent): boolean {
  const { value: ids } = store.states
  if (event.ctrlKey || event.metaKey) return false
  if (event.key === ' ') return space.value = true
  if (event.key === 'Escape' && press.value) {
    onLost()
    return true
  }
  if (event.key === 'Enter' || event.key === 'F2') {
    const id = (event.target as HTMLElement).dataset.state ?? ids[0]
    if (id === undefined || ids.length > 1) return false
    // The first press picks the state the keys are on, the next one is about its name
    if (ids.length) naming.value = ids[0]!
    else store.choose({ kind: 'state', id })
    return true
  }
  const arrow = ARROWS[event.key]
  return arrow ? step(...arrow) : false
}
function onKeyUp(event: KeyboardEvent): void {
  if (event.key === ' ') space.value = false
}

// ---- grips, and what is being drawn ----

/** The state under the pointer: its grips show. */
const hoverState = ref<Id | null>(null)
let leaving: ReturnType<typeof setTimeout> | undefined
function onOver(event: PointerEvent): void {
  const id = dataOf(event, 'state') ?? dataOf(event, 'of') ?? null
  hovered.value = dataOf(event, 'flow') ?? null
  clearTimeout(leaving)
  // The grips stand on the edge: they stay a moment while the pointer goes to them
  if (id === null && hoverState.value !== null) leaving = setTimeout(() => { hoverState.value = null }, 160)
  else hoverState.value = id
}
function onLeave(): void {
  hovered.value = null
  hoverState.value = null
}
const grips = computed(() => {
  const { value: ids } = store.states
  const box = press.value || map.value ? undefined : boxOf(hoverState.value ?? (ids.length === 1 ? ids[0] : undefined))
  if (!box) return []
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  return [
    { side: 'top', x, y: box.y }, { side: 'right', x: box.x + box.width, y }, { side: 'bottom', x, y: box.y + box.height },
    { side: 'left', x: box.x, y },
  ].map(grip => ({ ...grip, of: box.id }))
})
/** Where the end of the picked line can be taken. */
const pickedEnd = computed(() => press.value || map.value ? undefined : flowOf(picked.value)?.points.at(-1))
const newLine = computed(() => press.value?.does === 'connect' && press.value.moved ? press.value : null)
const frame = computed(() => press.value?.does === 'frame' && press.value.moved ? rectOf(press.value.from, press.value.to) : null)

defineExpose({ fitAll, zoomBy, tidyUp, zoom, onKey })
</script>

<template>
  <div
    ref="plate" class="graph"
    :class="{
      'is-panning': press?.does === 'pan', 'can-pan': space, 'is-drawing': press?.does === 'connect',
      'is-moving': press?.does === 'move' && press.boxes.length,
    }"
    data-view tabindex="-1" aria-label="The states of the task and the transitions between them" @pointerdown="onDown"
    @pointermove="onMove" @pointerup="onUp" @lostpointercapture="onLost" @pointerover="onOver" @pointerleave="onLeave"
    @wheel.prevent="onWheel" @dblclick="onDouble" @contextmenu.prevent="onMenu"
  >
    <div v-if="drawing && size.width" class="paper" :class="{ 'is-soft': isSoft, 'is-map': map }" :style="paper">
      <svg class="lines" aria-hidden="true">
        <g v-if="drawing.start" class="line">
          <circle class="line__mark" :cx="drawing.start.mark[0]" :cy="drawing.start.mark[1]" r="4.5" />
          <path class="line__path" :d="linePath(drawing.start.points)" />
          <path class="line__head" :d="headPath(drawing.start.points, headSize)" />
        </g>
        <g
          v-for="flow in flows" :key="flow.key" class="line" :class="[strength(flow), { 'is-hovered': hovered === flow.key }]"
          :data-flow="flow.key"
        >
          <path class="line__path" :d="linePath(flow.points)" /><path class="line__head" :d="headPath(flow.points, headSize)" />
          <path v-tip="{ text: store.sentence(flow.flow), atPointer: true }" class="line__hit" :d="linePath(flow.points)" />
          <path v-if="flow.crossing" class="line__crossing" :d="crossingPath(flow.points)" />
        </g>
        <template v-for="(guide, i) in guides" :key="i">
          <line v-if="'x' in guide" class="guide" :x1="guide.x" :x2="guide.x" y1="-4000" y2="8000" />
          <line v-else class="guide" x1="-4000" x2="8000" :y1="guide.y" :y2="guide.y" />
        </template>
      </svg>
      <StateBlock
        v-for="state in drawing.states" :key="state.id" :state="state" :mark="marks.get(`state:${state.id}`)" :map="map"
        :target="newLine?.over === state.id" :tab-stop="tabStop === state.id" :naming="naming === state.id" @named="named"
      />
      <button
        v-for="{ flow, lines, label } in words" :key="flow.key" v-tip="store.sentence(flow.flow)" type="button" class="flow"
        :class="[strength(flow), { 'is-small': map, 'is-right': label.align === 'right', 'is-hovered': hovered === flow.key }]"
        :data-flow="flow.key" tabindex="-1" :aria-label="store.sentence(flow.flow)"
        :style="{ transform: `translate(${label.x}px, ${label.y}px)`, width: `${label.width}px`, height: `${label.height}px` }"
      >
        <DrawnWords :lines="lines" />
      </button>
      <span
        v-for="grip in grips" :key="grip.side" v-tip="'Drag to another state to draw a transition'" class="grip" :data-grip="grip.side"
        :data-of="grip.of" :style="{ transform: `translate(${grip.x}px, ${grip.y}px)` }"
      />
      <span
        v-if="pickedEnd" v-tip="'Drag to another state'" class="grip is-end" :data-end="picked"
        :style="{ transform: `translate(${pickedEnd[0]}px, ${pickedEnd[1]}px)` }"
      />
      <svg v-if="newLine" class="lines is-new" aria-hidden="true">
        <path class="line__path" :d="linePath([newLine.start, newLine.to])" />
        <path class="line__head" :d="headPath([newLine.start, newLine.to])" />
      </svg>
      <div
        v-if="frame" class="frame"
        :style="{ transform: `translate(${frame.x}px, ${frame.y}px)`, width: `${frame.width}px`, height: `${frame.height}px` }"
      />
    </div>
    <Menu v-if="menu" :items="menu.items" :anchor="menu.at" :label="menu.label" @close="menu = null" />
  </div>
</template>

<style scoped>
.graph { position: absolute; inset: 0; overflow: hidden; background: var(--plate); outline: none; touch-action: none; }
.graph.can-pan { cursor: grab; }
.graph.is-panning { cursor: grabbing; }
.graph.is-drawing { cursor: crosshair; }
.graph.is-moving { cursor: grabbing; }
.graph.can-pan :deep(.state), .graph.is-panning :deep(.state), .graph.can-pan .flow { pointer-events: none; }
.paper { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
.paper.is-soft { transition: transform var(--slow) var(--ease); }

.lines { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: visible; }
.line__path { fill: none; stroke: var(--ink-2); stroke-width: 1.25; }
.line__head, .line__mark { fill: var(--ink-2); }
.line__hit { fill: none; stroke: transparent; stroke-width: 16; pointer-events: stroke; }
.line.is-faint .line__path { stroke: var(--tick); stroke-width: 1; }
.line.is-faint .line__head { fill: var(--tick); }
.line.is-strong .line__path { stroke: var(--ink); stroke-width: 1.75; }
.line.is-strong .line__head { fill: var(--ink); }
.line.is-marked .line__path, .line.is-hovered .line__path { stroke: var(--blue); stroke-width: 1.5; }
.line.is-marked .line__head, .line.is-hovered .line__head { fill: var(--blue); }
.line.is-picked .line__path { stroke: var(--blue); stroke-width: 2; }
.line.is-picked .line__head { fill: var(--blue); }
.line__crossing { fill: none; stroke: var(--ink); stroke-width: 1.5; }
.line.is-faint .line__crossing { stroke: var(--tick); }
.line.is-picked .line__crossing, .line.is-hovered .line__crossing { stroke: var(--blue); }
.lines.is-new .line__path { stroke: var(--blue); stroke-width: 1.5; stroke-dasharray: 5 4; }
.lines.is-new .line__head { fill: var(--blue); }
.is-map .line__path { stroke-width: calc(1.25px / var(--zoom)); }
.guide { stroke: var(--blue); stroke-width: 1; opacity: 0.6; }

.flow {
  position: absolute; left: 0; top: 0; text-align: left; border-radius: var(--radius-s); cursor: default; outline-offset: 2px;
}
.flow.is-right { text-align: right; }
.flow.is-small { --word: var(--small); --word-line: var(--small-line); }
.flow:hover, .flow.is-hovered { background: var(--wash); box-shadow: 0 0 0 4px var(--wash); }
.flow.is-picked { background: var(--blue-wash); box-shadow: 0 0 0 4px var(--blue-wash); }
.flow.is-picked :deep(.is-when) { color: var(--blue); }

.grip { position: absolute; left: -10px; top: -10px; width: 20px; height: 20px; cursor: crosshair; }
.grip::after {
  content: ''; position: absolute; left: 6px; top: 6px; width: 8px; height: 8px; border: 1.5px solid var(--blue);
  border-radius: 2px; background: var(--plate); transition: transform var(--quick) var(--ease);
}
.grip:hover::after { transform: scale(1.35); background: var(--blue-wash); }
.grip.is-end::after { border-radius: 50%; }
.frame {
  position: absolute; left: 0; top: 0; border: 1px solid var(--blue); background: var(--blue-wash); opacity: 0.5;
  pointer-events: none;
}
</style>
