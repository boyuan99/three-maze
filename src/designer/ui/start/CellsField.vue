<script setup lang="ts">
// The cells of a grid maze, drawn with the mouse: press and pull to open or close cells, pick up the
// start and the goal and put them elsewhere. A maze can also be made up at random and then changed.
// With the keyboard the arrow keys go from cell to cell, Space opens or closes, S and G put the start
// and the goal.
import { computed, ref } from 'vue'
import { gridSize, isOpen, randomMaze, resizeGrid, shortestWay } from '../../generators/index.ts'
import type { CellsParameter, GridCells } from '../../generators/index.ts'
import { useDrag } from '../../../ui/drag.ts'
import Button from '../../../ui/parts/Button.vue'
import NumberInput from '../../../ui/parts/NumberInput.vue'
import { paint, strokeAt } from './cells.ts'
import type { Cell, Stroke } from './cells.ts'

const props = defineProps<{ spec: CellsParameter, value: GridCells }>()
const emit = defineEmits<{ change: [value: GridCells] }>()

const size = computed(() => gridSize(props.value))
const box = ref<HTMLElement | null>(null)
const loops = ref(0)
let seed = 1

const way = computed(() => new Set(shortestWay(props.value).map(cell => cell.join())))
const cells = computed(() => props.value.rows.flatMap((row, r) => [...row].map((_, c) => {
  const place = `${c},${r}`
  return { place, open: isOpen(props.value, c, r), onWay: way.value.has(place) }
})))
const percent = (cell: Cell) => ({ left: `${100 * cell[0] / size.value.columns}%`, top: `${100 * cell[1] / size.value.rows}%` })

let stroke: { kind: Stroke, last: Cell } | null = null
/** The maze when a cell, or a number, was taken hold of. */
let before = props.value
/** The frame round a cell is for the keyboard; the mouse shows its place itself. */
const at = ref<Cell | null>(null)
const cellAt = (event: PointerEvent): Cell => {
  const { left, top, width, height } = box.value!.getBoundingClientRect()
  const inside = (value: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor(value * n)))
  return [inside((event.clientX - left) / width, size.value.columns), inside((event.clientY - top) / height, size.value.rows)]
}
function letGo(): void {
  stroke = null
  at.value = null
}
const { hold } = useDrag({
  move(event) {
    const cell = cellAt(event)
    if (stroke && cell.join() !== stroke.last.join()) apply(cell)
  },
  end: letGo,
  cancel() {
    letGo()
    emit('change', before)
  },
})
function down(event: PointerEvent): void {
  if (!hold(event)) return
  const cell = cellAt(event)
  before = props.value
  stroke = { kind: strokeAt(props.value, cell), last: cell }
  at.value = null
  apply(cell)
}
function apply(cell: Cell): void {
  if (!stroke) return
  const next = paint(props.value, stroke.kind, stroke.last, cell)
  stroke.last = cell
  if (next !== props.value) emit('change', next)
}

function key(event: KeyboardEvent): void {
  const here = at.value ?? props.value.start
  const paintHere = (kind: Stroke) => emit('change', paint(props.value, kind, here, here))
  const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, Cell>)[event.key]
  if (step) {
    const inside = (value: number, n: number) => Math.max(0, Math.min(n - 1, value))
    at.value = [inside(here[0] + step[0], size.value.columns), inside(here[1] + step[1], size.value.rows)]
  } else if (event.key === ' ' || event.key === 'Enter') paintHere(isOpen(props.value, ...here) ? 'close' : 'open')
  else if (event.key.toLowerCase() === 's') paintHere('start')
  else if (event.key.toLowerCase() === 'g') paintHere('goal')
  else return
  event.preventDefault()
  event.stopPropagation()
}
const resize = (cells: GridCells, [columns, rows]: Cell) => emit('change', resizeGrid(cells, columns, rows))
/** Of the columns or the rows. What a drag cuts off on its way comes back: it goes on from the maze it began with. */
const resizing = (to: (value: number) => Cell) => ({
  change: (value: number) => resize(props.value, to(value)), move: (value: number) => resize(before, to(value)),
  start: () => { before = props.value }, cancel: () => emit('change', before),
})
const setLoops = (value: number) => { loops.value = value }
let loopsBefore = 0
const loopsField = {
  change: setLoops, move: setLoops, start: () => { loopsBefore = loops.value }, cancel: () => setLoops(loopsBefore),
}
const MADE_UP = 'Another maze with every press; without loops there is one way between any two places'
function makeUp(): void {
  // Corridors run along every second row and column, so a random maze has odd numbers of them
  emit('change', randomMaze(seed++, { columns: size.value.columns, rows: size.value.rows, loops: loops.value }))
}
</script>

<template>
  <div class="cells">
    <div
      ref="box" class="grid" role="grid" tabindex="0" :aria-label="`${size.columns} by ${size.rows} cells`"
      :class="{ 'is-fine': size.columns > 24 || size.rows > 24 }" :style="{ '--columns': size.columns, '--rows': size.rows }"
      @pointerdown="down" @keydown="key" @blur="at = null"
    >
      <i v-for="cell in cells" :key="cell.place" class="cell" :class="{ 'is-open': cell.open, 'is-way': cell.onWay }" />
      <b class="mark is-start" :style="percent(value.start)"><span>S</span></b>
      <b class="mark is-goal" :style="percent(value.goal)"><span>G</span></b>
      <b v-if="at" class="cursor" :style="percent(at)" />
    </div>
    <p class="cells__help">Press or drag over cells to open or close them. Drag S or G to move the start or the goal.</p>
    <div class="cells__line">
      <NumberInput
        :value="size.columns" label="Columns" unit="columns" :min="2" :max="spec.maxColumns" whole class="cells__number"
        v-on="resizing(columns => [columns, size.rows])"
      />
      <NumberInput
        :value="size.rows" label="Rows" unit="rows" :min="2" :max="spec.maxRows" whole class="cells__number"
        v-on="resizing(rows => [size.columns, rows])"
      />
    </div>
    <div class="cells__line">
      <Button icon="dice-five" :tip="MADE_UP" class="cells__make" @click="makeUp">Random maze</Button>
      <NumberInput
        :value="loops" label="Loops in a made-up maze" unit="loops" :min="0" :max="40" whole class="cells__number"
        v-on="loopsField"
      />
    </div>
  </div>
</template>

<style scoped>
.cells { width: 100%; padding-top: 6px; }
.grid {
  position: relative; display: grid; grid-template-columns: repeat(var(--columns), 1fr); gap: 1px;
  aspect-ratio: var(--columns) / var(--rows); width: 100%; max-height: 380px; margin: 0 auto; padding: 0;
  touch-action: none; cursor: crosshair;
  background: var(--rule); border: 1px solid var(--rule-firm);
}
.grid.is-fine { gap: 0; }
.cell { background: var(--press); }
.cell.is-open { background: var(--plate); }
.cell.is-way { background: var(--blue-wash); }
.mark {
  position: absolute; display: grid; place-items: center; width: calc(100% / var(--columns)); aspect-ratio: 1;
  pointer-events: none; font: var(--medium) var(--text-key)/1 var(--mono);
}
.mark.is-start { background: var(--yellow-wash); color: var(--yellow); }
.mark.is-goal { background: var(--zone-field); color: var(--green); }
.is-fine .mark span { display: none; }
.is-fine .mark.is-start { background: var(--yellow); }
.is-fine .mark.is-goal { background: var(--green); }
.cursor {
  position: absolute; width: calc(100% / var(--columns)); aspect-ratio: 1; box-shadow: inset 0 0 0 2px var(--blue);
  pointer-events: none;
}
.cells__help { padding: 6px 0 2px; font-size: var(--text-label); line-height: 17px; color: var(--ink-3); }
.cells__line {
  display: flex; align-items: center; justify-content: space-between; min-height: 28px; border-bottom: 1px solid var(--rule);
}
.cells__make { margin-left: -9px; }
.cells__number { flex: 0 0 auto; }
.cells__number:first-child { margin-left: -5px; }
.cells__number :deep(.number__field) { min-width: 28px; }
</style>
