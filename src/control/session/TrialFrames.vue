<script setup lang="ts">
// The trials as small plans, each with its path, the end that was rewarded filled green, its seconds, a bar as long as they took, and the
// signs of what somebody did in it. While the session runs its last rows are in view, and the running trial has a frame in ink. After the
// end all of them lie on one sheet (`all`). Of a thousand trials only the rows in view are on the page.
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import type { MapPlan } from '../../console/map.ts'
import { frameOf, LABEL, laidIn, roomFor, runningFrameOf, sheetOf } from '../../console/trialFrames.ts'
import type { Stage, TrialFrame } from '../../console/trialFrames.ts'
import { plural } from '../../console/words.ts'
import type { Trial } from '../../console/watch.ts'
import LineList from '../../ui/parts/LineList.vue'
import { useDrawing } from './drawing.ts'
import { useOutcomes } from './outcomes.ts'
import { usePicking } from './picking.ts'
import { usePlans } from './plans.ts'
import PointTip from './PointTip.vue'
import { useShown } from './shown.ts'
import { useSize } from './size.ts'
import { isSparing } from './sparing.ts'
import TrialPlan from './TrialPlan.vue'

/** The page shows it only if the maze is known */
const props = defineProps<{ all?: boolean }>()
const { session, trackChanges, now, view } = useShown(), { trials, number, picked, toggle, point, along } = usePicking(), { plainOf, placesIn, hasWorlds } = usePlans(), { shapeOf } = useOutcomes()
/** The worlds that a trial has taken place in, and all of them as long as there is none; a maze of v0.3 has no name */
const worlds = computed(() => [...new Set([...trials.value, ...session.value?.trial ? [session.value.trial] : []].map(({ world }) => world))].sort().join(' '))
const plans = computed(() => (worlds.value ? worlds.value.split(' ') : [undefined]).flatMap(world => plainOf(world) ?? []))

/** Below the plan of a trial, with the gap to the next row, px: its bar and its seconds, or nothing on a sheet of very many */
const UNDER = 25, UNDER_BARE = 11
/** Over the first row, and at the right end, where the signs of the last frame have room */
const top = props.all ? 10 : 8, RIGHT = 14
const place = ref<HTMLElement | null>(null), size = useSize(place)
const runs = computed(() => !props.all && !!session.value?.trial && session.value.trial.endedAt === null), count = computed(() => trials.value.length + (runs.value ? 1 : 0))
/** How the frames lie. While the session runs that does not hang on how many there are. The session may be gone before this part is */
const sheet = computed(() => plans.value.length && size.value.width ? sheetOf(roomFor(plans.value), props.all ? count.value : 1, { width: size.value.width - RIGHT, height: size.value.height - (props.all ? 20 : 14) }, props.all) : null)
const highOf = (_: unknown, i: number) => Math.ceil(sheet.value!.laid.height) + (sheet.value!.isBare ? UNDER_BARE : UNDER) + (i ? 0 : top)

/** Each is worked out once: how a world lies in its frames, and a frame, for what stands in it is over and done with */
let made = new WeakMap<Trial, TrialFrame>(), stages = new Map<string, Omit<Stage, 'places'> & { plan: MapPlan }>(), madeFor: unknown = null
function stageFor(trial: Trial): Stage & { plan: MapPlan } {
  if (madeFor !== sheet.value) [made, stages, madeFor] = [new WeakMap(), new Map(), sheet.value]
  const { world } = trial, plan = plainOf(world) ?? plans.value[0]!, places = placesIn(trial)
  // The places are those of the settings of each trial
  if (world === undefined) return { plan, places, laid: sheet.value!.laid }
  if (!stages.has(world)) stages.set(world, { plan, laid: laidIn(sheet.value!, plan), world: hasWorlds.value ? world : undefined })
  return { ...stages.get(world)!, places }
}
function frameFor(trial: Trial): TrialFrame {
  const stage = stageFor(trial), frame = made.get(trial) ?? frameOf(session.value!, trial, stage, sheet.value!)
  made.set(trial, frame)
  return frame
}
const running = shallowRef<TrialFrame | null>(null)
let drawnAt = 0
function draw(): void {
  const its = session.value, at = view.closing?.since ?? Date.now()
  if (!its || !sheet.value) return
  const turn = Math.floor(at / (isSparing(its, at) ? 1000 : 250))
  if (runs.value && turn === drawnAt) return
  drawnAt = turn
  running.value = runs.value ? runningFrameOf(its, stageFor(its.trial!), sheet.value, at) : null
}
useDrawing(draw, trackChanges, sheet, now)

/** null in the place of the one that runs */
interface Row { first: number, trials: Array<Trial | null> }
const rows = computed((): Row[] => {
  const across = sheet.value?.across ?? 1, all: Array<Trial | null> = runs.value ? [...trials.value, null] : [...trials.value]
  return Array.from({ length: Math.ceil(all.length / across) }, (_, i) => ({ first: (all[i * across] ?? session.value!.trial)!.number, trials: all.slice(i * across, (i + 1) * across) }))
})
const keyOf = (row: Row) => String(row.first)

// ---- the last row stays in view, unless somebody has scrolled up ----
const list = ref<InstanceType<typeof LineList> | null>(null)
/** Where it was put last */
let end = 0
async function follow(): Promise<void> {
  const { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = list.value?.element ?? {}, follows = Math.abs(scrollTop - end) < 2 || scrollHeight - scrollTop - clientHeight < 24
  await nextTick()
  const box = list.value?.element
  if (props.all || !box || !follows) return
  box.scrollTop = box.scrollHeight
  end = box.scrollTop
}
watch([count, sheet], follow)
onMounted(() => {
  void follow()
  // The browser tells in the next picture that the list was moved. If the session has ended until then the list is gone, and its own listener
  // (LineList.vue) would look for it
  place.value!.addEventListener('scroll', (event) => {
    if (!list.value) event.stopPropagation()
    else if (tip.value) showNow()
  }, { capture: true })
})

// ---- hands ----
const tip = shallowRef<{ text: string, at: DOMRect } | null>(null)
const frameUnder = ({ target }: Event) => (target as Element).closest<HTMLElement>('[data-trial]'), numberOf = (frame: HTMLElement | null) => frame ? Number(frame.dataset.trial) : null
function show(frame: HTMLElement | null): void {
  const trial = trials.value.find(one => one.number === numberOf(frame))
  tip.value = frame && trial ? { text: frameFor(trial).words, at: frame.getBoundingClientRect() } : null
}
/** At the frame of the trial that is shown, with which the words go along when the list is moved */
function showNow(): void {
  const frame = place.value?.querySelector<HTMLElement>(`[data-trial="${number.value}"]`), { top: from = 0, bottom: to = 0 } = list.value?.element?.getBoundingClientRect() ?? {}
  const { top: y = to, bottom = 0 } = frame?.getBoundingClientRect() ?? {}
  show(frame && y < to && bottom > from ? frame : null)
}
function move(event: PointerEvent): void {
  const frame = frameUnder(event)
  point(numberOf(frame))
  show(frame)
}
function leave(): void {
  point(null)
  tip.value = null
}
function press(event: MouseEvent): void {
  const one = numberOf(frameUnder(event))
  if (one !== null) toggle(one)
}
async function onKey(event: KeyboardEvent): Promise<void> {
  if (!along(event, sheet.value?.across ?? 1)) return
  list.value?.show(rows.value.findIndex(one => one.trials.some(trial => trial && trial.number === picked.value)), 0)
  await nextTick()
  showNow()
}
</script>

<template>
  <div
    ref="place" class="frames" :class="{ 'is-sheet': all }" tabindex="0" role="application" :aria-label="`${plural(trials.length, 'trial')}, each with its path and its seconds. The arrow keys go from trial to trial`"
    @pointermove="move" @pointerleave="leave" @click="press" @keydown="onKey" @blur="tip = null"
  >
    <LineList v-if="sheet" ref="list" :items="rows" :key-of="keyOf" :height-of="highOf" :foot="0">
      <template #default="{ item, index }">
        <div class="row" :style="{ gridTemplateColumns: `${LABEL}px repeat(${sheet.across}, ${sheet.cell}px)`, paddingTop: index ? undefined : `${top}px` }">
          <span class="row__first">{{ item.first }}</span>
          <template v-for="(trial, i) in item.trials" :key="i">
            <TrialPlan v-if="trial" :frame="frameFor(trial)" :stage="stageFor(trial)" :sheet="sheet" :is-picked="trial.number === number" :shape="shapeOf?.(trial)" />
            <TrialPlan v-else-if="running && session?.trial" :frame="running" :stage="stageFor(session.trial)" :sheet="sheet" :is-picked="false" />
          </template>
        </div>
      </template>
    </LineList>
    <PointTip v-if="tip" v-bind="tip" />
  </div>
</template>

<style scoped>
.frames { display: flex; flex-direction: column; flex: 1; min-height: 0; margin-right: -14px; }
.frames.is-sheet { margin: 0 calc(var(--edge) - 14px) 0 var(--edge); }
.frames:focus-visible { outline-offset: 2px; }
/* What stands above the list has a rule of its own */
.frames :deep(.lines)::before { display: none; }
.row { display: grid; align-items: start; }
.row__first { font: var(--regular) var(--text-key)/12px var(--mono); color: var(--ink-3); }
</style>
